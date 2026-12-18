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
function isWidgetDataScope(value) {
  return value === "individual" || value === "group" || value === "all";
}
function widgetDataScope(widget, block, policy) {
  const scope = block?.getAttribute("data-scope") ?? policy ?? widget.getAttribute("data-scope") ?? "individual";
  return isWidgetDataScope(scope) ? scope : null;
}
function isScopedWidgetDataType(type) {
  return type === "application/json";
}
function isScopedWidgetDataBlock(element) {
  return !!element && isDataBlock(element) && element.getAttribute("slot") === "data" && isScopedWidgetDataType(element.getAttribute("type"));
}
function scopedWidgetDataBlocks(widget) {
  const blocks = /* @__PURE__ */ new Map();
  for (const child of widget.children) {
    if (!isScopedWidgetDataBlock(child)) continue;
    const scope = child.getAttribute("data-scope");
    if (!blocks.has(scope)) blocks.set(scope, child);
  }
  return blocks;
}
function scopedWidgetDataBlock(widget) {
  const blocks = scopedWidgetDataBlocks(widget);
  return blocks.get(null) ?? blocks.values().next().value;
}
function widgetDataBlock(widget) {
  return scopedWidgetDataBlock(widget) ?? Array.from(widget.children).find((child) => isDataBlock(child) && child.getAttribute("slot") !== "solution" && child.getAttribute("slot") !== "data") ?? null;
}
export {
  isDataBlock,
  isDataBlockType,
  isScopedWidgetDataBlock,
  isScopedWidgetDataType,
  isWidgetDataScope,
  scopedWidgetDataBlock,
  scopedWidgetDataBlocks,
  widgetDataBlock,
  widgetDataScope
};
