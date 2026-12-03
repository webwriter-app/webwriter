export type TranslateExampleText = (source: string) => string | undefined
type ExampleData = Record<string, unknown>

const untranslatedContent = 'script, style, code, pre, kbd, samp, math, [translate="no"], [lang]:not([lang="en"], [lang^="en-"])'
const humanAttributes = ["alt", "aria-description", "aria-label", "placeholder", "title"]
const feedbackAttributes = ["correct-message", "wrong-message", "rubric"]

// The chart uses column labels as references as well as displaying them. Visit
// both locations so changing a label leaves the selected series and axes intact.
const widgetDataPaths: Record<string, readonly string[]> = {
  "webwriter-advance-organizer": ["nodes.*.label.text", "edges.*.label.text", "images.*.alt"],
  "webwriter-chart": [
    "scatterDatasets.title", "scatterDatasets.sets.*.name", "scatterDatasets.sets.*.labels.*",
    "scatterDatasets.selected.axis.x", "scatterDatasets.selected.axis.y",
    "visualizations.*.name", "visualizations.*.xColumn", "visualizations.*.yColumns.*",
    "chart.title", "chart.datasets.labels.*", "chart.datasets.sets.*.name",
  ],
  "webwriter-map": ["markers.*.title", "markers.*.description"],
  "webwriter-music-score": ["score.title", "score.subTitle"],
}

// Program output in the bundled lessons. Keep the executable expressions in
// the source and expose only their surrounding copy to the catalog.
const lessonOutput: Record<string, [message: string, expressions: Record<string, string>]> = {
  '`Interval ${i}: ${speed} m/s`': ["Interval {interval}: {speed} m/s", {interval: "i", speed: "speed"}],
  '`Mean: ${mean} hours`': ["Mean: {value} hours", {value: "mean"}],
  '`Median: ${median} hours`': ["Median: {value} hours", {value: "median"}],
}

function translateLessonCode(source: string, translate: (source: string) => string) {
  return source.replaceAll(/console\.log\(("(?:Water the plants|Wait to water)"|`[^`]*`)\)/g, (statement, literal: string) => {
    if(literal.startsWith('"')) return `console.log(${JSON.stringify(translate(literal.slice(1, -1)))})`
    const output = lessonOutput[literal]
    if(!output) return statement
    const [message, expressions] = output
    const translated = translate(message)
    if(translated === message) return statement
    const parts = translated.split(/(\{\w+\})/g)
    for(const name of Object.keys(expressions)) {
      if(!parts.includes(`{${name}}`)) return statement
    }
    const code = parts.map((part, index) => {
      const name = part.slice(1, -1)
      return index % 2 && Object.hasOwn(expressions, name)
        ? "${" + expressions[name] + "}"
        : JSON.stringify(part).slice(1, -1).replaceAll("`", "\\`").replaceAll("$", "\\$")
    }).join("")
    return `console.log(\`${code}\`)`
  })
}

function translateDataPath(data: unknown, [key, ...rest]: string[], translate: (source: string) => string) {
  if(!data || typeof data !== "object") return
  const fields = data as ExampleData
  const keys = key === "*" ? Object.keys(fields) : [key]
  for(const name of keys) {
    if(!Object.hasOwn(fields, name)) continue
    const value = fields[name]
    if(rest.length) translateDataPath(value, rest, translate)
    else if(typeof value === "string") fields[name] = translate(value)
  }
}

function translateExampleData(source: string, paths: readonly string[], translate: (source: string) => string) {
  let data: unknown
  try { data = JSON.parse(source) }
  catch { return source }
  let changed = false
  for(const path of paths) {
    translateDataPath(data, path.split("."), value => {
      const result = translate(value)
      changed ||= result !== value
      return result
    })
  }
  // JSON sits in raw-text script elements in downloaded HTML. Escape '<' so
  // even a catalog string containing a closing script tag remains inert data.
  return changed ? JSON.stringify(data).replaceAll("<", "\\u003c") : source
}

/** Apply a complete catalog to the bundled authored copy through native text APIs. */
export function translateExampleTree(root: Document | DocumentFragment, translate: TranslateExampleText) {
  let complete = true
  const updates: Array<() => void> = []
  const localize = (source: string) => source.replace(/\S[\s\S]*\S|\S/, copy => {
    if(!/\p{L}/u.test(copy)) return copy
    const localized = translate(copy)
    if(localized === undefined) complete = false
    return localized ?? copy
  })

  function visit(tree: Document | DocumentFragment) {
    const document = tree.ownerDocument ?? tree as Document
    const walker = document.createTreeWalker(tree, NodeFilter.SHOW_TEXT)
    while(walker.nextNode()) {
      const node = walker.currentNode as Text
      if(node.parentElement?.closest(untranslatedContent)) continue
      const localized = localize(node.data)
      if(localized !== node.data) updates.push(() => { node.data = localized })
    }
    for(const element of tree.querySelectorAll("*")) {
      if(element.matches('script[type="application/json"][slot="data"]')) {
        const widget = element.parentElement
        const paths = widget && widgetDataPaths[widget.localName]
        if(paths && !widget.closest(untranslatedContent)) {
          const source = element.textContent ?? ""
          const localized = translateExampleData(source, paths, localize)
          if(localized !== source) updates.push(() => { element.textContent = localized })
        }
      }
      if(element.closest(untranslatedContent)) continue
      // Include visible label attributes without touching identifiers or answer state.
      const attributes = [...humanAttributes]
      if(element.localName.startsWith("webwriter-")) attributes.push(...feedbackAttributes)
      if(element.matches('meta[name="description" i], meta[property="og:title" i], meta[property="og:description" i]')) attributes.push("content")
      if(element.matches("optgroup, option, track")) attributes.push("label")
      if(element.matches("input:is([type=button], [type=reset], [type=submit])")) attributes.push("value")
      for(const name of attributes) {
        const source = element.getAttribute(name)
        if(source === null) continue
        const localized = localize(source)
        if(localized !== source) updates.push(() => element.setAttribute(name, localized))
      }
      if(element.matches("webwriter-map[markers]")) {
        const source = element.getAttribute("markers")!
        const localized = translateExampleData(source, ["*.title", "*.description"], localize)
        if(localized !== source) updates.push(() => element.setAttribute("markers", localized))
      }
      if(element.matches("webwriter-flowchart[graphnodes]")) {
        const source = element.getAttribute("graphnodes")!
        const localized = translateExampleData(source, ["*.text", "*.connections.*.text"], localize)
        if(localized !== source) updates.push(() => element.setAttribute("graphnodes", localized))
      }
      if(element.matches("webwriter-code-javascript[code], ww-code-javascript[code]")) {
        const source = element.getAttribute("code")!
        const localized = translateLessonCode(source, localize)
        if(localized !== source) updates.push(() => element.setAttribute("code", localized))
      }
      if(element.localName === "template") visit((element as HTMLTemplateElement).content)
    }
  }

  visit(root)
  if(complete) updates.forEach(update => update())
  return complete
}
