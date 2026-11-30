// Widget examples from a package's snippets, shared by the generated README and the editor's AI widget
// reference. Only DOM APIs are used, so this runs in browsers and in jsdom alike.

// A media type and parameters without spaces: "Data: Federal Statistical Office, 2023" is a caption, not a data URL.
const dataURLHeader = /^data:(?:[\w.+-]+\/[\w.+-]+)?(?:;[^\s,;]+)*,/i
const embeddedDataURLs = /data:[\w.+-]+\/[\w.+-]+(?:;[\w.+-]+=[^;,\s"'()]+)*(?:;base64)?,[^\s"'()<>]{32,}/gi

/** A data URL shortened to its media type and encoding: the payload tells a reader nothing it can reuse. */
export function abbreviateDataURL(url) {
  return url.length > 64 && dataURLHeader.test(url) ? `${url.slice(0, url.indexOf(",") + 1)}…` : url
}

const abbreviateEmbeddedDataURLs = text => text.replaceAll(embeddedDataURLs, url => `${url.slice(0, url.indexOf(",") + 1)}…`)
const isRecord = value => Boolean(value) && typeof value === "object" && !Array.isArray(value)
const abbreviateData = value => typeof value === "string" ? abbreviateDataURL(value)
  : Array.isArray(value) ? value.map(abbreviateData)
  : isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, abbreviateData(item)]))
  : value

/** The element with its data URLs shortened, also inside attribute values, text and JSON data blocks. */
function exampleMarkup(element) {
  const clone = element.cloneNode(true)
  for(const node of [clone, ...clone.querySelectorAll("*")]) {
    for(const {name, value} of Array.from(node.attributes)) {
      const short = /^data:/i.test(value) ? abbreviateDataURL(value) : abbreviateEmbeddedDataURLs(value)
      if(short !== value) node.setAttribute(name, short)
    }
  }
  const walker = clone.ownerDocument.createTreeWalker(clone, 4 /* NodeFilter.SHOW_TEXT */)
  for(let text = walker.nextNode(); text; text = walker.nextNode()) {
    const script = text.parentElement?.localName === "script" ? text.parentElement : undefined
    if(script && /json/i.test(script.type)) {
      try {
        const data = JSON.parse(text.nodeValue ?? "")
        // Serializing again must not end the script early, as an unescaped "</script" would.
        const short = JSON.stringify(abbreviateData(data)).replaceAll("</", "<\\/").replaceAll("<!--", "\\u003c!--")
        if(short !== JSON.stringify(data).replaceAll("</", "<\\/").replaceAll("<!--", "\\u003c!--")) text.nodeValue = short
      }
      catch { /* Text that is not JSON stays as it is. */ }
    }
    else {
      const short = abbreviateEmbeddedDataURLs(text.nodeValue ?? "")
      if(short !== text.nodeValue) text.nodeValue = short
    }
  }
  return clone.outerHTML
}

const exampleSignature = element => [element.localName,
  ...["mode", "type", "variant", "layout"].map(name => element.getAttribute(name) ?? ""),
  element.hasAttribute("grid") ? "grid" : ""].join("|")

/**
 * The package's widgets in a snippet: its top-level elements that are widgets of the package, and the
 * outermost widgets of the package inside other top-level elements such as a section of a story. Context
 * such as headings and paragraphs, and other packages' widgets, are left out. Without `tags`, every
 * top-level element counts.
 */
function snippetWidgets(content, tags) {
  if(!tags.length) return Array.from(content.children)
  const selector = tags.join(",")
  return Array.from(content.children).flatMap(element => element.matches(selector) ? [element]
    : Array.from(element.querySelectorAll(selector)).filter(widget => !widget.parentElement?.closest(selector)))
}

/**
 * Examples from snippets as `{snippet, html, title}`: the most informative instance of each widget variant
 * (tag, mode, grid layout), such as one with an answer key rather than an empty template, in the order the
 * variants first appear, and the most informative one of each snippet not yet shown, since one widget's
 * snippets often differ only in their data. Data URLs are shortened; nothing else is. Translations are left
 * out: examples keep the snippet's language.
 */
export function widgetExamples(snippets, document, tags = []) {
  const candidates = []
  snippets.forEach((snippet, index) => {
    const template = document.createElement("template")
    template.innerHTML = snippet.html
    template.content.querySelectorAll("script.snippet-localization").forEach(script => script.remove())
    for(const element of snippetWidgets(template.content, tags)) {
      // Content and configuration make an example informative; the size of its data blocks does not.
      const score = (element.textContent ?? "").trim().length - [...element.querySelectorAll("script")].reduce((length, script) => length + (script.textContent ?? "").length, 0)
        + 40 * [element, ...element.querySelectorAll("*")].reduce((count, node) => count + node.attributes.length, 0)
      const variant = ["mode", "type", "variant", "layout"].flatMap(name => element.getAttribute(name) ? [`${name}="${element.getAttribute(name)}"`] : [])
      const attributes = element.getAttributeNames().filter(name => name !== "id").map(name => [name, element.getAttribute(name)])
      candidates.push({order: candidates.length, snippet: index, score, text: Boolean(element.textContent?.trim()), attributes, signature: exampleSignature(element),
        example: {snippet: snippet.label, html: exampleMarkup(element), title: `<${[element.localName, ...variant, ...element.hasAttribute("grid") ? ["grid"] : []].join(" ")}>`}})
    }
  })
  const best = new Map()
  for(const candidate of candidates) {
    if(!best.has(candidate.signature) || candidate.score > best.get(candidate.signature).score) best.set(candidate.signature, candidate)
  }
  const firstOrder = candidate => candidates.find(other => other.signature === candidate.signature).order
  const chosen = new Set(best.values())
  // An empty template adds nothing once its variant is shown: it has no text, and an example of its
  // variant already has all its attributes. A widget configured by attributes alone does add something.
  const adds = candidate => candidate.text || ![...chosen].some(other => other.signature === candidate.signature
    && candidate.attributes.every(([name, value]) => other.attributes.some(([otherName, otherValue]) => otherName === name && otherValue === value)))
  const bySnippet = new Map()
  for(const candidate of candidates) {
    if([...chosen].some(other => other.snippet === candidate.snippet) || !adds(candidate)) continue
    if(!bySnippet.has(candidate.snippet) || candidate.score > bySnippet.get(candidate.snippet).score) bySnippet.set(candidate.snippet, candidate)
  }
  for(const candidate of bySnippet.values()) chosen.add(candidate)
  // The same markup in two snippets is shown once.
  const shown = new Set()
  return [...chosen].sort((left, right) => firstOrder(left) - firstOrder(right) || left.order - right.order)
    .filter(candidate => !shown.has(candidate.example.html) && shown.add(candidate.example.html)).map(candidate => candidate.example)
}
