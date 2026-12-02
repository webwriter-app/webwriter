const idReferenceAttributes = new Set(["aria-activedescendant", "aria-controls", "aria-describedby", "aria-details", "aria-errormessage",
  "aria-flowto", "aria-labelledby", "aria-owns", "for", "headers", "list", "form", "popovertarget", "interestfor", "commandfor"])
const urlReferenceAttributes = new Set(["style", "clip-path", "fill", "filter", "marker", "marker-start", "marker-mid", "marker-end", "mask", "stroke"])

/** Rewrites only supported local references to IDs in the copied fragment. */
export function rewriteAuthoredIdReference(name, value, replacements, normalizeSpace = false) {
  if(idReferenceAttributes.has(name)) {
    const rewritten = value.replace(/\S+/g, id => replacements.get(id) ?? id)
    return normalizeSpace ? rewritten.split(/\s+/).join(" ") : rewritten
  }
  if((name === "href" || name === "xlink:href") && value.startsWith("#") && replacements.has(value.slice(1))) {
    return `#${replacements.get(value.slice(1))}`
  }
  if(urlReferenceAttributes.has(name)) {
    return value.replace(/url\(\s*(['"]?)#([^\s'"()]+)\1\s*\)/g, (match, quote, id) =>
      replacements.has(id) ? `url(${quote}#${replacements.get(id)}${quote})` : match)
  }
  return value
}
