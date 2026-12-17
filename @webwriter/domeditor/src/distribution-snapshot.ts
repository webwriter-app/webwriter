import type {DistributionNode} from "./distribution-validation.js"
import {validateDistributionChange} from "./distribution-validation.js"
import {localDistributionInstruction, readDistributionConfigs} from "./distribution-dom"
import {authoredClassValue, authoredDetailsOpen, editorWidgetLookup, isEditorOnlyNode, isEditorOwnedAttribute, isHTMLDetailsElement, registerFrameArtifacts} from "./editor-artifacts"

/** Stable, artifact-free validation projection; never stored as an editor model. */
export function distributionSnapshot(node: Node, isWidget = editorWidgetLookup(node)): DistributionNode | null {
  if(node.nodeType === 3) return {name: "#text", value: node.nodeValue ?? ""}
  if(node.nodeType === 8) return {name: "#comment", value: node.nodeValue ?? ""}
  if(node.nodeType === 7) {
    const instruction = node as ProcessingInstruction
    return {name: "#comment", value: `?${instruction.target}${instruction.data ? ` ${instruction.data}` : ""}?`}
  }
  if(node.nodeType !== 1) return null
  const element = node as Element
  if(isEditorOnlyNode(element)) return null
  const attrs: Record<string, string> = {}
  const details = isHTMLDetailsElement(element)
  for(const attribute of Array.from(element.attributes).sort((a, b) => a.name.localeCompare(b.name))) {
    if(attribute.namespaceURI === null && isEditorOwnedAttribute(element, attribute.name, isWidget)) continue
    if(details && attribute.name === "open" && attribute.namespaceURI === null) continue
    const value = attribute.name === "class" ? authoredClassValue(attribute.value) : attribute.value
    if(attribute.name !== "class" || value) attrs[attribute.name] = value
  }
  if(details && authoredDetailsOpen(element)) attrs.open = ""
  const container = element.localName === "template" && "content" in element ? (element as HTMLTemplateElement).content : element
  const policy = localDistributionInstruction(element)
  return {name: element.localName, namespace: element.namespaceURI ?? undefined, attrs,
    ...(policy ? {policy: policy.config} : {}),
    children: Array.from(container.childNodes).flatMap(child => {
      if(child === policy?.node) return policy.text ? [{name: "#text", value: policy.text}] : []
      const value = distributionSnapshot(child, isWidget)
      return value ? [value] : []
    })}
}

export function distributionFragment(html: string, root: Document): DistributionNode[] {
  const template = root.createElement("template")
  template.innerHTML = html
  return Array.from(template.content.childNodes).flatMap(node => { const value = distributionSnapshot(node); return value ? [value] : [] })
}

export function authoredFigureIds(root: Document) {
  return new Set(Array.from(root.querySelectorAll("figure[id]"), figure => figure.id))
}

/** Validate learner snapshots against policies taken only from the host's document. */
export function createBrowserDistributionValidator(baseHTML: string) {
  const parser = new DOMParser()
  const base = parser.parseFromString(baseHTML, "text/html")
  const configs = readDistributionConfigs(base)
  const figures = authoredFigureIds(base)
  const snapshot = (html: string) => {
    const parsed = parser.parseFromString(html, "text/html")
    registerFrameArtifacts(parsed)
    return distributionSnapshot(parsed.documentElement)!
  }
  return {
    configured: configs.size > 0,
    validate(beforeHTML: string | undefined, afterHTML: string) {
      if(typeof afterHTML !== "string" || afterHTML.length > 8 * 1024 * 1024) return false
      try {
        return validateDistributionChange(snapshot(beforeHTML ?? baseHTML), snapshot(afterHTML),
          html => distributionFragment(html, base), figures)
      }
      catch { return false }
    },
  }
}
