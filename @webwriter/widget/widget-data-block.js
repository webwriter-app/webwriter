const javaScriptMimeTypes = /* @__PURE__ */ new Set([
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript"
]);
function isDataBlockType(type) {
  const essence = type.split(";")[0].trim().toLowerCase();
  return /^[^\s/]+\/[^\s/]+$/.test(essence) && !javaScriptMimeTypes.has(essence);
}
function isDataBlock(element) {
  return element.namespaceURI === "http://www.w3.org/1999/xhtml" && element.localName === "script" && !element.hasAttribute("src") && isDataBlockType(element.getAttribute("type") ?? "");
}
function isScopedWidgetDataType(type) {
  return type === "application/json" || type === "application/xml";
}
function isScopedWidgetDataBlock(element) {
  return !!element && isDataBlock(element) && element.getAttribute("slot") === "data" && isScopedWidgetDataType(element.getAttribute("type"));
}
function scopedWidgetDataBlock(widget) {
  return Array.from(widget.children).find(isScopedWidgetDataBlock);
}
export {
  isDataBlock,
  isDataBlockType,
  isScopedWidgetDataBlock,
  isScopedWidgetDataType,
  scopedWidgetDataBlock
};
