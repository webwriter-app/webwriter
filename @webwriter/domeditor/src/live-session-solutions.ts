import {isDataBlockType} from "../../widget/widget-data-block.js"
import {defaultTreeAdapter, parse, parseFragment, type DefaultTreeAdapterTypes} from "parse5"
import {distributionInstruction, distributionTarget, distributionTextInstruction, encodeDistributionConfig, type DistributionConfig} from "./distribution.js"

const htmlNamespace = "http://www.w3.org/1999/xhtml"

function isSolutionBlock(name: string, namespace: string | null, type: string | null, slot: string | null) {
  return namespace === htmlNamespace && name === "script" && slot === "solution" && isDataBlockType(type ?? "")
}

function isLiveSolutionBlock(element: Element) {
  return isSolutionBlock(element.localName, element.namespaceURI, element.getAttribute("type"), element.getAttribute("slot"))
}

/** Remove host-only blocks before learner markup becomes part of a payload. */
export function stripLiveSolutionBlocks(root: ParentNode): boolean {
  let changed = false
  for(const element of Array.from(root.querySelectorAll("script, template"))) {
    if(isLiveSolutionBlock(element)) {
      element.remove()
      changed = true
    }
    else if(element.localName === "template" && "content" in element) {
      changed = stripLiveSolutionBlocks((element as HTMLTemplateElement).content) || changed
    }
  }
  return changed
}

export function filterLiveSolutionItems(config: DistributionConfig): DistributionConfig {
  let changed = false
  const items = config.items.flatMap(item => {
    const html = stripLiveSolutionHTML(item.html, true)
    if(html === item.html) return [item]
    changed = true
    return html.trim() ? [{...item, html}] : []
  })
  return changed ? {...config, items} : config
}

/** Guard serialized transport inputs without normalizing unrelated HTML. */
export function stripLiveSolutionHTML(source: string, fragment = false): string {
  if(!/solution|ww-distribute/i.test(source) && !source.includes("&#")) return source
  const options = {sourceCodeLocationInfo: true, scriptingEnabled: false}
  const tree = fragment ? parseFragment(source, options) : parse(source, options)
  const edits: {start: number; end: number; replacement: string}[] = []
  const visit = (node: DefaultTreeAdapterTypes.Node, parent?: DefaultTreeAdapterTypes.Element) => {
    const location = "sourceCodeLocation" in node ? node.sourceCodeLocation : undefined
    if(defaultTreeAdapter.isElementNode(node)) {
      const attr = (name: string) => node.attrs.find(attribute => attribute.name === name && !attribute.namespace)?.value ?? null
      if(location && isSolutionBlock(node.tagName, node.namespaceURI, attr("type"), attr("slot"))) {
        // An unclosed raw-text script consumes the rest of the input.
        edits.push({start: location.startOffset, end: node.sourceCodeLocation?.endTag ? location.endOffset : source.length, replacement: ""})
        return
      }
      const container = node.tagName === "template" && "content" in node ? node.content : node
      container.childNodes.forEach(child => visit(child, node))
    }
    else if(location && defaultTreeAdapter.isCommentNode(node)) {
      const config = distributionInstruction(node.data)
      if(!config) return
      const filtered = filterLiveSolutionItems(config)
      if(filtered === config) return
      const instruction = `?${distributionTarget} ${encodeDistributionConfig(filtered)}?`
      const replacement = source.startsWith("<!--", location.startOffset) ? `<!--${instruction}-->` : `<${instruction}>`
      edits.push({start: location.startOffset, end: location.endOffset, replacement})
    }
    else if(location && parent && defaultTreeAdapter.isTextNode(node) && node === parent.childNodes.at(-1)) {
      const text = source.slice(location.startOffset, location.endOffset)
      const policy = distributionTextInstruction(parent.tagName, parent.namespaceURI, text)
      if(!policy) return
      const filtered = filterLiveSolutionItems(policy.config)
      if(filtered === policy.config) return
      edits.push({start: location.startOffset + policy.text.length, end: location.endOffset,
        replacement: `<?${distributionTarget} ${encodeDistributionConfig(filtered)}?>`})
    }
    else if("childNodes" in node) node.childNodes.forEach(child => visit(child))
  }
  visit(tree)
  let offset = 0
  const parts = edits.sort((a, b) => a.start - b.start).map(({start, end, replacement}) => {
    const unchanged = source.slice(offset, start)
    offset = end
    return unchanged + replacement
  })
  return parts.join("") + source.slice(offset)
}
