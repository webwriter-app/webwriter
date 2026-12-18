const THEME_CHANGE = "ww-themechange";
function sheet(doc, css) {
  const Sheet = doc.defaultView?.CSSStyleSheet ?? CSSStyleSheet;
  const result = new Sheet();
  result.replaceSync(css);
  return result;
}
function sharedSheet(css) {
  const sheets = /* @__PURE__ */ new WeakMap();
  return (doc) => {
    let result = sheets.get(doc);
    if (!result) sheets.set(doc, result = sheet(doc, css));
    return result;
  };
}
const controlSheet = sharedSheet(
  ":where([data-ww-control]) { transform-origin: var(--ww-control-origin, center); scale: min(max(1, var(--ww-scene-counter, 1)), var(--ww-control-limit, 6)); }"
);
const scenes = /* @__PURE__ */ new WeakMap();
function adoptControls(node) {
  if (!("adoptedStyleSheets" in node)) return () => {
  };
  const root = node;
  const controls = controlSheet(root.ownerDocument ?? root);
  scenes.set(root, (scenes.get(root) ?? 0) + 1);
  if (!root.adoptedStyleSheets.includes(controls)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, controls];
  return () => {
    const left = (scenes.get(root) ?? 1) - 1;
    scenes.set(root, left);
    if (left <= 0) root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet2) => sheet2 !== controls);
  };
}
export {
  THEME_CHANGE,
  adoptControls,
  sharedSheet,
  sheet
};
