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

export function isScopedWidgetDataType(type: unknown): type is "application/json" | "application/xml" {
  return type === "application/json" || type === "application/xml"
}

export function isScopedWidgetDataBlock(element: Element | null): element is HTMLScriptElement {
  return !!element && isDataBlock(element) && element.getAttribute("slot") === "data"
    && isScopedWidgetDataType(element.getAttribute("type"))
}

/** The first direct data block that participates in widget data binding. */
export function scopedWidgetDataBlock(widget: Element) {
  return Array.from(widget.children).find(isScopedWidgetDataBlock)
}
