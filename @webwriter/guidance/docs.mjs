import {copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs"
import {join, relative, sep} from "node:path"
import {fileURLToPath, pathToFileURL} from "node:url"

const checkoutDocs = fileURLToPath(new URL("../domeditor/docs/widgets/", import.meta.url))
const checkoutKeywords = new URL("../domeditor/src/widget-keywords.json", import.meta.url)
const snapshot = new URL("./dist/widget-docs.json", import.meta.url)
const manifestSource = new URL("../build/package-manifest.js", import.meta.url)
const manifestSnapshot = new URL("./dist/package-manifest.js", import.meta.url)
const readJSON = file => JSON.parse(readFileSync(file, "utf8"))

/** A shared reference section contains common prose and library-specific examples. */
export function referenceFragment(source, variant) {
  return source.replace(/^<!-- library:([\w-]+)( optional)? -->\r?\n([\s\S]*?)^<!-- \/library -->(\r?\n|$)/gm,
    (_match, name, _optional, text) => name === variant ? text : "").replace(/\r?\n$/, "")
}

/** Match the public pages when building the offline guide and package READMEs. */
export function readReference(file) {
  const directory = join(checkoutDocs, "reference")
  const source = readFileSync(join(directory, file), "utf8")
  const variant = file === "lit.md" ? "lit" : "vanilla"
  return source.replace(/^<!-- include:(\.shared\/[\w-]+\.md) -->$/gm,
    (_match, fragment) => referenceFragment(readFileSync(join(directory, fragment), "utf8"), variant))
}

// The site renders the overview cards in place of this marker. Provide the
// same task groups as plain Markdown for CLI and offline readers.
function guideIndex(source) {
  const overview = readFileSync(join(checkoutDocs, "index.md"), "utf8")
  const cards = overview.match(/<nav class="widget-capabilities"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? ""
  const lines = []
  for(const [, group, file] of cards.matchAll(/<h4>([^<]+)<\/h4>|<a href="guides\/([\w-]+\.md)"/g)) {
    if(group) lines.push(`\n## ${group}\n`)
    else {
      const guide = readFileSync(join(checkoutDocs, "guides", file), "utf8")
      const title = guide.match(/^# (.+)$/m)?.[1] ?? file
      lines.push(`- [${title}](${file})`)
    }
  }
  return source.replace("<!-- widget-capabilities -->", lines.join("\n").trim())
}

function readWidgetDocs(directory = checkoutDocs) {
  // The guide map lists the current tasks. Unlisted pages serve old web links.
  const guides = directory === join(checkoutDocs, "guides") ? loadWidgetKeywords().guides : null
  return readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const path = join(directory, entry.name)
    if(entry.isDirectory() && entry.name !== "examples" && entry.name !== ".shared") return readWidgetDocs(path)
    if(!entry.isFile() || !entry.name.endsWith(".md")) return []
    if(guides && entry.name !== "index.md" && !Object.hasOwn(guides, entry.name.slice(0, -3))) return []
    const id = relative(checkoutDocs, path).split(sep).join("/").slice(0, -3)
    const source = id === "reference/lit" || id === "reference/adapters" ? readReference(entry.name) : readFileSync(path, "utf8")
    return [{id, source: id === "guides/index" ? guideIndex(source) : source}]
  })
}

export function loadWidgetDocs() {
  return existsSync(checkoutDocs) ? readWidgetDocs() : readJSON(snapshot).docs
}

export function loadWidgetKeywords() {
  return existsSync(checkoutKeywords) ? readJSON(checkoutKeywords) : readJSON(snapshot).widgetKeywords
}

export function loadManifestTools() {
  return import(existsSync(checkoutDocs) && existsSync(manifestSource) ? manifestSource.href : manifestSnapshot.href)
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const docs = readWidgetDocs().sort((a, b) => a.id.localeCompare(b.id))
  mkdirSync(new URL(".", snapshot), {recursive: true})
  copyFileSync(manifestSource, manifestSnapshot)
  writeFileSync(snapshot, JSON.stringify({docs, widgetKeywords: readJSON(checkoutKeywords)}) + "\n")
}
