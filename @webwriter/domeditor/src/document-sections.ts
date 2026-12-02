import {documentLayoutMode, layoutAllowsPrimitive, layoutContainer, layoutContainerOf, layoutPrimitive, type LayoutContainer} from "./document-layout"
import {hasViewportDocumentRole} from "./document-template"
import {ownsDistributionInstruction} from "./distribution-dom"
import {attributionSelector} from "./attribution.js"

const htmlNamespace = "http://www.w3.org/1999/xhtml"
export const documentSectionNames = ["div", "section", "article", "aside", "header", "footer", "main", "nav", "search", "address"] as const
const sectionNames = new Set<string>(documentSectionNames)

export const isDocumentSectionName = (name: string) => sectionNames.has(name)

function isPopupContainer(element: Element) {
  return element.hasAttribute("popover") || element.matches("div.ww-popup")
    && Array.from(element.querySelectorAll("button[popovertarget]")).some(toggle => toggle.closest(".ww-popup") === element)
}

export function retainsDocumentSection(element: Element) {
  return isPopupContainer(element) || ownsDistributionInstruction(element) || element.matches(attributionSelector)
}

/** Unwrap generic sections without rewriting the surviving nodes. Widget
 * internals stay opaque. Template contents have no document layout context.
 * Sections with their own reader policy or attribution still scope their subtree. */
export function flattenDocumentSections(root: Element | DocumentFragment, context: Element | null = root.nodeType === 1 ? root as Element : null) {
  let changed = false
  const visit = (container: ParentNode, parent: LayoutContainer | "document" | null) => {
    for(const element of Array.from(container.children)) {
      if(element.localName.includes("-") || element.hasAttribute("is")) continue
      if(element.namespaceURI !== htmlNamespace) {
        visit(element, null)
        continue
      }
      if(element.localName === "template") {
        visit((element as HTMLTemplateElement).content, null)
        continue
      }
      const primitive = layoutPrimitive(element)
      const role = primitive && parent !== "document" && layoutAllowsPrimitive(parent, primitive) ? primitive : undefined
      const viewport = parent === "document" && hasViewportDocumentRole(element)
      if(!role && !viewport && isDocumentSectionName(element.localName) && !retainsDocumentSection(element)) {
        visit(element, parent)
        const host = element.parentElement as (Element & {moveBefore?: (node: Node, before: Node | null) => void}) | null
        while(element.firstChild) {
          const child = element.firstChild
          if(host?.isConnected && host.moveBefore && child.nodeType === 1) host.moveBefore(child, element)
          else container.insertBefore(child, element)
        }
        element.remove()
        changed = true
      }
      else visit(element, layoutContainer(role))
    }
  }
  visit(root, context && context === context.ownerDocument.body ? documentLayoutMode(context as HTMLElement) : layoutContainerOf(context))
  return changed
}
