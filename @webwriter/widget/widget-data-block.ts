/** MIME type essences browsers execute as classic scripts. */
const javaScriptMimeTypes = new Set([
  "application/ecmascript", "application/javascript", "application/x-ecmascript", "application/x-javascript",
  "text/ecmascript", "text/javascript", "text/javascript1.0", "text/javascript1.1", "text/javascript1.2",
  "text/javascript1.3", "text/javascript1.4", "text/javascript1.5", "text/jscript", "text/livescript",
  "text/x-ecmascript", "text/x-javascript",
])

/** Whether a script `type` is an inert data block type, such as `application/json`. WebWriter keeps such `<script>` children of a widget as its data containers. */
export function isDataBlockType(type: string) {
  const essence = type.split(";")[0].trim().toLowerCase()
  return /^[^\s/]+\/[^\s/]+$/.test(essence) && !javaScriptMimeTypes.has(essence)
}

type ScriptCandidate = Pick<Element, "localName" | "namespaceURI" | "hasAttribute" | "getAttribute">

export function isDataBlock(element: ScriptCandidate) {
  return element.namespaceURI === "http://www.w3.org/1999/xhtml" && element.localName === "script"
    && !element.hasAttribute("src") && isDataBlockType(element.getAttribute("type") ?? "")
}

export type WidgetDataScope = "individual" | "group" | "all"

export function isWidgetDataScope(value: unknown): value is WidgetDataScope {
  return value === "individual" || value === "group" || value === "all"
}

/** An explicit block wins over the distribution policy and widget default. Never widen an invalid scope. */
export function widgetDataScope(widget: Element, block?: Element, policy?: WidgetDataScope): WidgetDataScope | null {
  const scope = block?.getAttribute("data-scope") ?? policy ?? widget.getAttribute("data-scope") ?? "individual"
  return isWidgetDataScope(scope) ? scope : null
}

export function isScopedWidgetDataType(type: unknown): type is "application/json" {
  return type === "application/json"
}

export function isScopedWidgetDataBlock(element: Element | null): element is HTMLScriptElement {
  return !!element && isDataBlock(element) && element.getAttribute("slot") === "data"
    && isScopedWidgetDataType(element.getAttribute("type"))
}

/** One direct block per declaration. Keep the legacy first-block rule for duplicates. */
export function scopedWidgetDataBlocks(widget: Element) {
  const blocks = new Map<string | null, HTMLScriptElement>()
  for(const child of widget.children) {
    if(!isScopedWidgetDataBlock(child)) continue
    const scope = child.getAttribute("data-scope")
    if(!blocks.has(scope)) blocks.set(scope, child)
  }
  return blocks
}

/** Single-block consumers use the inherited block, even if an override comes first. */
export function scopedWidgetDataBlock(widget: Element) {
  const blocks = scopedWidgetDataBlocks(widget)
  return blocks.get(null) ?? blocks.values().next().value
}

/** The runtime and authoring checks use the same local fallback. */
export function widgetDataBlock(widget: Element) {
  return scopedWidgetDataBlock(widget)
    ?? Array.from(widget.children).find((child): child is HTMLScriptElement => isDataBlock(child)
      && child.getAttribute("slot") !== "solution" && child.getAttribute("slot") !== "data")
    ?? null
}
