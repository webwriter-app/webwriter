#!/usr/bin/env node

import {execFile as execFileSync} from "child_process"
import {createRequire} from "module"
import {promisify} from "util"
import { existsSync, promises as fs } from "fs"
import { dirname, join } from "path"
import { tmpdir } from 'os'
import {JSDOM} from "jsdom"
import {widgetExamples} from "./examples.js"
import {inheritancePlugin, isPublic, lifecycleMethods} from "./manifest-plugin.js"

export {inheritancePlugin}

// Name and version of this package, for the signature line of a generated README.
const selfPkg = JSON.parse(await fs.readFile(new URL("./package.json", import.meta.url), "utf8"))

const execFile = promisify(execFileSync)


export async function document() {
  await generateManifest()
  await generateReadme()
}

export const isWidgetExport = name => name.startsWith("./widgets/") && !name.endsWith(".icon.svg")

/**
 * The source file of each widget export, from the `source` condition or, for a browser-ready
 * export, from the file itself. A wildcard key (`./widgets/ww-x.*`) has one source file.
 */
export function widgetSources(pkgExports) {
  return Object.entries(pkgExports)
    .filter(([key]) => isWidgetExport(key) && !key.endsWith(".css"))
    .map(([, target]) => typeof target === "string" ? target : target?.source ?? (typeof target?.default === "string" ? target.default : undefined))
    .filter(path => typeof path === "string" && !path.includes("*") && /\.[cm]?[jt]sx?$/.test(path))
    .map(path => path.replace(/^\.\//, ""))
    .filter((path, index, all) => all.indexOf(path) === index)
}

/** Files that the analyzer never reads: declarations, tests, build output, dependencies and generated catalogs. */
const analyzerExclude = ["**/*.d.ts", "**/*.test.*", "**/node_modules/**", "**/dist/**", "**/localization/**", "**/generated/**", "**/tests/**"]

/**
 * The globs for the analyzer: the folder that holds each widget source, or the file itself at the
 * package root. The analyzer reads only the sources and what they import from the same folder,
 * never `dist/` chunks or generated translation catalogs.
 */
export function analyzerGlobs(sources) {
  return [...new Set(sources.map(path => path.includes("/") ? `${path.split("/")[0]}/**/*.{js,ts,tsx}` : path))]
}

async function generateManifest() {
  console.log("Generating custom elements manifest")
  const pkgText = await fs.readFile("package.json", "utf8")
  const pkg = JSON.parse(pkgText)
  const sources = widgetSources(pkg?.exports ?? {})
  const tempPath = await fs.mkdtemp(join(tmpdir(), "wwbuild-"))
  try {
    const configPath = join(tempPath, "custom-elements-manifest.config.mjs")
    const plugins = JSON.stringify(new URL("./manifest-plugin.js", import.meta.url).href)
    await fs.writeFile(configPath, `import {declarationsPlugin, inheritancePlugin} from ${plugins}\nexport default {plugins: [declarationsPlugin(), inheritancePlugin()]}\n`)
    // The analyzer is a dependency of this package, so it runs from there and needs no download.
    const analyzer = createRequire(import.meta.url).resolve("@custom-elements-manifest/analyzer/cem.js")
    const globs = sources.length ? analyzerGlobs(sources) : ["**/*.{js,ts,tsx}"]
    const {stdout, stderr} = await execFile(process.execPath, [analyzer, "analyze", "--litelement", "--config", configPath, "--globs", ...globs, "--exclude", ...analyzerExclude], {maxBuffer: 64 * 1024 * 1024})
    stderr? console.error(stderr): console.log(stdout)
  }
  finally {
    await fs.rm(tempPath, {recursive: true, force: true})
  }
  if(sources.length) {
    // Keep only the widget modules; a failure here must not leave an unfiltered manifest.
    const cem = JSON.parse(await fs.readFile("custom-elements.json", "utf8"))
    cem.modules = cem.modules.filter(mod => sources.includes(mod.path))
    await fs.writeFile("custom-elements.json", JSON.stringify(cem, undefined, 2))
  }
  const updated = {...pkg, customElements: "custom-elements.json", exports: {...pkg.exports, "./custom-elements.json": "./custom-elements.json"}}
  // Only a real change rewrites package.json, in its own indentation and line ending.
  if(JSON.stringify(updated) !== JSON.stringify(pkg)) {
    console.log("Updating package.json")
    const indent = /^[ \t]+(?=")/m.exec(pkgText)?.[0] ?? 2
    await fs.writeFile("./package.json", JSON.stringify(updated, undefined, indent) + (pkgText.endsWith("\n") ? "\n" : ""), "utf8")
  }
}

/** The three parts of a generated README. Only the manual part between its markers is kept. */
export const README_MARKERS = {
  metadataStart: "<!-- webwriter:metadata:start -->", metadataEnd: "<!-- webwriter:metadata:end -->",
  manualStart: "<!-- webwriter:manual:start -->", manualEnd: "<!-- webwriter:manual:end -->",
  referenceStart: "<!-- webwriter:reference:start -->", referenceEnd: "<!-- webwriter:reference:end -->",
}

const MANUAL_SEED = `<!-- Write here for people and AI: what the widgets are for, when to use which, authoring tips, value formats and limitations. This part is kept when \`npx @webwriter/build document\` regenerates the README. -->`

const isSigned = text => text.trimEnd().split("\n").at(-1).startsWith(`*Generated with ${selfPkg.name}@`)

/**
 * The manual part of an existing README: the text between its markers; nothing for a README that
 * an earlier version generated in full; the whole text for a hand-written README, which is adopted.
 * Throws for markers that are incomplete or out of order, so no text is lost by overwriting it.
 */
export function readmeManualPart(existing) {
  if(existing == null || !existing.trim()) return {manual: MANUAL_SEED, origin: "new"}
  const start = existing.indexOf(README_MARKERS.manualStart), end = existing.indexOf(README_MARKERS.manualEnd)
  if(start >= 0 || end >= 0) {
    if(start < 0 || end < start) throw new Error(`The README has incomplete ${README_MARKERS.manualStart} and ${README_MARKERS.manualEnd} markers; fix them so that its manual part is kept.`)
    return {manual: existing.slice(start + README_MARKERS.manualStart.length, end).trim(), origin: "manual"}
  }
  if(isSigned(existing)) return {manual: MANUAL_SEED, origin: "generated"}
  return {manual: existing.trim(), origin: "adopted"}
}

/** Text for a table cell: line breaks of wrapped JSDoc become spaces; paragraphs and list items keep a break. */
const tableCell = value => String(value ?? "").trim()
  .replaceAll(/\r?\n\s*\r?\n\s*/g, "\u0000").replaceAll(/\s*\r?\n\s*(?=[-*] |\d+\. )/g, "\u0001").replaceAll(/\s*\r?\n\s*/g, " ")
  .replaceAll("|", "\\|").replaceAll("\u0000", "<br><br>").replaceAll("\u0001", "<br>")
const code = value => {
  const text = tableCell(value)
  return text ? text.includes("`") ? `\`\` ${text} \`\`` : `\`${text}\`` : ""
}
/** Paragraph text on one line, as list items need it. */
const oneLine = text => String(text ?? "").trim().replaceAll(/\s*\n\s*/g, " ")
const isRecord = value => Boolean(value) && typeof value === "object" && !Array.isArray(value)
/** Deprecated, or described as legacy or deprecated from its first word. Mentions further on are ordinary prose. */
const isLegacy = declaration => Boolean(declaration?.deprecated) || /^\s*(legacy|deprecated)\b/i.test(declaration?.description ?? "")

/** The key WebWriter uses for an editing config entry: `./widgets/ww-x.*` and `./widgets/ww-x.js` both become `./widgets/ww-x`. */
export const editingConfigKey = name => name === "." ? name : `./${name.replace(/^\.?\/+/, "")}`.replace(/\.\*$/, "").replace(/\.(?:html?|m?js|css|ts)$/i, "")
const mergeConfig = (base, override) => {
  if(!isRecord(base) || !isRecord(override)) return override ?? base
  const result = {...base}
  for(const [key, value] of Object.entries(override)) result[key] = key in result ? mergeConfig(result[key], value) : value
  return result
}
/** Editing config from both places, merged entry by entry as WebWriter does: package.json over editing-config.json. */
export function mergeEditingConfig(external, inline) {
  const normalized = config => {
    const result = {}
    for(const [key, value] of Object.entries(isRecord(config) ? config : {})) result[editingConfigKey(key)] = mergeConfig(result[editingConfigKey(key)], value)
    return result
  }
  return mergeConfig(normalized(external), normalized(inline))
}
const configText = value => Array.isArray(value) ? value.map(configText).filter(Boolean).join(", ")
  : isRecord(value) ? typeof value._ === "string" ? value._ : "" : value == null ? "" : String(value)

/** The documented class of a widget tag in the manifest. */
function widgetDeclaration(manifest, tag) {
  for(const mod of manifest.modules ?? []) {
    const definition = mod.exports?.find(exp => exp.kind === "custom-element-definition" && exp.name === tag)
    if(!definition) continue
    const declaration = mod.declarations?.find(decl => decl.kind === "class" && decl.name === definition.declaration?.name)
    if(declaration) return declaration
  }
}

const publicFields = declaration => (declaration.members ?? []).filter(member => member.kind === "field" && isPublic(member) && !member.static)

/** A widget's attributes: current ones, and the legacy ones that only old documents use. */
function widgetAttributes(declaration, {legacy = false} = {}) {
  const fields = publicFields(declaration)
  const attributes = declaration.attributes?.length ? declaration.attributes.map(attribute => ({
    ...attribute, field: fields.find(field => field.name === attribute.fieldName || field.attribute === attribute.name),
  })) : fields.filter(field => field.attribute).map(field => ({name: field.attribute, fieldName: field.name, type: field.type,
    description: field.description, default: field.default, deprecated: field.deprecated, field}))
  return attributes.filter(attribute => Boolean(attribute.deprecated || attribute.field?.deprecated) === legacy).map(attribute => ({
    name: attribute.name, fieldName: attribute.fieldName ?? attribute.field?.name, type: attribute.type?.text ?? attribute.field?.type?.text,
    description: (attribute.description ?? attribute.field?.description ?? "").trim(), default: attribute.default ?? attribute.field?.default,
  }))
}

const attributeSignature = attribute => JSON.stringify([attribute.name, attribute.type, attribute.description, attribute.default])

const attributeName = attribute => attribute.fieldName && attribute.fieldName.toLowerCase() !== attribute.name.toLowerCase()
  ? `\`${tableCell(attribute.fieldName)}\` (\`${tableCell(attribute.name)}\`)` : `\`${tableCell(attribute.name)}\``

const attributeTable = attributes => [
  "| Name (Attribute Name) | Type | Description | Default |",
  "| :-- | :-- | :-- | :-- |",
  ...attributes.map(attribute => `| ${attributeName(attribute)} | ${code(attribute.type) || "-"} | ${tableCell(attribute.description) || "-"} | ${code(attribute.default) || "-"} |`),
].join("\n")

/** A data block's schema: a package schema in full, collapsed; a standard schema as its URL. */
function dataBlockText(block) {
  const title = `**Data block${block.selector ? ` \`${block.selector}\`` : ""}:**${block.description ? ` ${oneLine(block.description)}` : ""}`
  if(isRecord(block.schema)) return `${title}\n\n<details>\n<summary>JSON Schema</summary>\n\n\`\`\`json\n${JSON.stringify(block.schema, undefined, 2)}\n\`\`\`\n\n</details>`
  return `${title} Format: ${/^[a-z][a-z0-9+.-]*:/i.test(block.schema ?? "") ? block.schema : `\`${block.schema}\``}.`
}

/** One widget's reference: its description, own attributes and, compactly, its other public API. */
function widgetSection(pkg, declaration, tag, shared = new Set()) {
  const editingConfig = pkg?.editingConfig?.[`./widgets/${tag}`] ?? {}
  const fields = publicFields(declaration)
  const attributes = widgetAttributes(declaration)
  const legacyAttributes = widgetAttributes(declaration, {legacy: true})
  const lines = [`## \`${declaration.name}\` (\`<${tag}>\`)`]
  if(declaration.description) lines.push(declaration.description.trim())
  const own = attributes.filter(attribute => !shared.has(attributeSignature(attribute)))
  const common = attributes.filter(attribute => shared.has(attributeSignature(attribute)))
  if(own.length) lines.push(attributeTable(own))
  if(common.length) lines.push(`**Shared attributes:** ${common.map(attribute => `\`${attribute.name}\``).join(", ")} (see Shared attributes).`)
  if(legacyAttributes.length) lines.push(`**Legacy attributes:** ${legacyAttributes.map(attribute => `\`${attribute.name}\``).join(", ")} (read in old documents; do not use them).`)
  lines.push(...(declaration.dataBlocks ?? []).map(dataBlockText))
  // Described items get a line each; undescribed ones share one line.
  const list = (title, items) => {
    if(!items.length) return ""
    const described = items.filter(item => item.description?.trim()), bare = items.filter(item => !item.description?.trim())
    return [described.length ? `**${title}:**\n${described.map(item => `- ${item.name}: ${oneLine(item.description)}`).join("\n")}` : "",
      bare.length ? `**${described.length ? `Other ${title.toLowerCase()}` : title}:** ${bare.map(item => item.name).join(", ")}` : ""].filter(Boolean).join("\n\n")
  }
  const described = (name, description) => ({name, description})
  const attributeFields = new Set(attributes.map(attribute => attribute.fieldName))
  lines.push(...[
    list("Signals", (declaration.signals ?? []).map(signal => described(`\`${signal.name}\`${signal.shape ? ` (${signal.shape})` : ""}`, signal.description))),
    list("Properties", fields.filter(field => !attributeFields.has(field.name) && field.description && !field.deprecated).map(field => described(`\`${field.name}\``, field.description))),
    list("Slots", (declaration.slots ?? []).map(slot => described(slot.name ? `\`${slot.name}\`` : "default", slot.description))),
    list("Events", (declaration.events ?? []).filter(event => event.name).map(event => described(`\`${event.name}\``, event.description))),
    list("CSS parts", (declaration.cssParts ?? []).map(part => described(`\`${part.name}\``, part.description))),
    list("CSS properties", (declaration.cssProperties ?? []).map(property => described(`\`${property.name}\``, property.description))),
    list("Methods", (declaration.members ?? []).filter(member => member.kind === "method" && isPublic(member) && !member.static && !lifecycleMethods.has(member.name))
      .map(method => described(`\`${method.name}(${(method.parameters ?? []).map(parameter => parameter.name).join(", ")})\``, method.description))),
  ].filter(Boolean))
  const config = Object.entries(editingConfig).map(([key, value]) => [key, configText(value)]).filter(([, value]) => value)
  if(config.length) lines.push(`**Editing config:** ${config.map(([key, value]) => `\`${key}: ${tableCell(value)}\``).join(" · ")}`)
  return lines.join("\n\n")
}

/** The file a package export of a widget points to, such as `dist/widgets/ww-x.js` for `./widgets/ww-x.*`. */
function widgetFile(pkg, tag, extension) {
  const target = pkg?.exports?.[`./widgets/${tag}.${extension}`] ?? pkg?.exports?.[`./widgets/${tag}.*`]
  const path = typeof target === "string" ? target : target?.default ?? target?.import ?? target?.browser
  return typeof path === "string" ? path.replace("*", extension).replace(/^\.\//, "") : undefined
}

/**
 * The generated reference: usage once per package, one section per widget, legacy elements briefly.
 * `snippetTags` are the tags at the top of snippets, `exists` tells whether a package file exists.
 */
export function widgetReference(pkg, manifest, {snippetTags = new Set(), exists = () => true} = {}) {
  const tags = Object.keys(pkg?.exports ?? {}).filter(isWidgetExport).filter(id => id.endsWith(".*") || id.endsWith(".js"))
    .map(id => id.replace("./widgets/", "").replace(/\.(\*|js)$/, "")).filter((tag, index, all) => all.indexOf(tag) === index)
  const widgets = tags.flatMap(tag => {
    const declaration = widgetDeclaration(manifest, tag)
    return declaration ? [{tag, declaration}] : []
  })
  const current = widgets.filter(widget => !isLegacy(widget.declaration))
  const legacy = widgets.filter(widget => isLegacy(widget.declaration))
  // The usage shows a widget that stands on its own, not a part that only works inside another one.
  const standalone = current.find(({tag}) => !pkg?.editingConfig?.[`./widgets/${tag}`]?.uninsertable) ?? current.find(({tag}) => snippetTags.has(tag)) ?? current[0]
  const example = standalone?.tag
  const script = example && widgetFile(pkg, example, "js")
  const style = example && widgetFile(pkg, example, "css")
  const usage = script ? `## Usage
Each widget is a custom element with a script${style && exists(style) ? " and a stylesheet" : ""}. From a CDN:

\`\`\`html
${style && exists(style) ? `<link href="https://cdn.jsdelivr.net/npm/${pkg.name}/${style}" rel="stylesheet">\n` : ""}<script type="module" src="https://cdn.jsdelivr.net/npm/${pkg.name}/${script}"></script>
<${example}></${example}>
\`\`\`

With a bundler, run \`npm install ${pkg.name}\` and import \`${pkg.name}/widgets/${example}.js\`.` : ""
  // Attributes that several widgets inherit identically are described once.
  const users = new Map()
  for(const {tag, declaration} of current) for(const attribute of widgetAttributes(declaration)) {
    const signature = attributeSignature(attribute)
    users.set(signature, {attribute, tags: [...users.get(signature)?.tags ?? [], tag]})
  }
  const sharedUsers = [...users.entries()].filter(([, {tags}]) => tags.length >= 3)
  const shared = new Set(sharedUsers.map(([signature]) => signature))
  const sections = current.map(({tag, declaration}) => widgetSection(pkg, declaration, tag, shared))
  const groups = new Map()
  for(const [, {attribute, tags}] of sharedUsers) groups.set(tags.join(" "), [...groups.get(tags.join(" ")) ?? [], attribute])
  const sharedSection = groups.size ? `## Shared attributes\n${[...groups.entries()].map(([tags, attributes]) =>
    `Shared by ${tags.split(" ").map(tag => `\`<${tag}>\``).join(", ")}:\n\n${attributeTable(attributes)}`).join("\n\n")}` : ""
  const legacyList = legacy.length ? `## Legacy elements\nKept so that existing documents still work; do not use them in new content.\n\n${legacy
    .map(({tag, declaration}) => `- \`<${tag}>\`: ${[oneLine(declaration.description), typeof declaration.deprecated === "string" ? oneLine(declaration.deprecated) : ""].filter(Boolean).join(" ")}`).join("\n")}` : ""
  return [usage, ...sections, sharedSection, legacyList].filter(Boolean).join("\n\n")
}

/** Examples from the snippets for the README: the editor's AI widget reference builds its own the same way. */
export function snippetExamples(snippets, tags = []) {
  return widgetExamples(snippets, new JSDOM("").window.document, tags)
}

const escapeHTML = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
const snippetLabel = id => id.replace("./snippets/", "").replace(/\.html$/, "").split("-").map(part => part ? part[0].toUpperCase() + part.slice(1) : part).join(" ")
/** A snippet's label: the one WebWriter shows from the editing config, or one made from its file name. */
const snippetName = (pkg, id) => configText(pkg?.editingConfig?.[editingConfigKey(id)]?.label) || snippetLabel(id)

/** Examples as collapsed blocks: compact for people, complete markup for AI. */
function examplesSection(snippets, tags) {
  const examples = snippetExamples(snippets, tags)
  if(!examples.length) return ""
  return `## Examples
Markup from the package's snippets: the most complete example of each widget variant, and one from each snippet. \`…\` marks a data URL shortened to its media type. Copy the structure and attribute encoding, then replace the content.

${examples.map(example => {
  const fence = example.html.includes("```") ? "````" : "```"
  return `<details>
<summary>${escapeHTML(example.snippet)}: <code>${escapeHTML(example.title)}</code></summary>

${fence}html
${example.html}
${fence}

</details>`
}).join("\n\n")}`
}

/**
 * The README: generated metadata, the kept manual part, and the generated reference. A manual part
 * that starts with its own title (such as an adopted README) replaces the generated title.
 */
export function renderReadme({pkg, manifest, snippets = [], existing = null, exists = () => true}) {
  pkg = {...pkg, editingConfig: mergeEditingConfig(undefined, pkg?.editingConfig)}
  const {manual, origin} = readmeManualPart(existing)
  const tags = Object.keys(pkg?.exports ?? {}).filter(isWidgetExport).filter(id => id.endsWith(".*") || id.endsWith(".js"))
    .map(id => id.replace("./widgets/", "").replace(/\.(\*|js)$/, ""))
  const {document} = new JSDOM("").window
  const snippetTags = new Set(snippets.flatMap(snippet => {
    const template = document.createElement("template")
    template.innerHTML = snippet.html
    return Array.from(template.content.children, element => element.localName)
  }))
  const snippetIDs = Object.keys(pkg?.exports ?? {}).filter(id => id.startsWith("./snippets/"))
  const themeIDs = Object.keys(pkg?.exports ?? {}).filter(id => id.startsWith("./themes/"))
  const prettyName = pkg?.editingConfig?.["."]?.label?._ ?? pkg.name.split("/").pop().split("-").map(part => part ? part[0].toUpperCase() + part.slice(1) : part).join(" ")
  const description = pkg?.editingConfig?.["."]?.description?._ ?? pkg?.description ?? ""
  const ownTitle = /^#\s/.test(manual.replace(/^<!--[\s\S]*?-->\s*/, ""))
  const metadataLine = `${pkg.license ? `[License: ${pkg.license}](LICENSE) · ` : ""}Version ${pkg.version} · \`npm install ${pkg.name}\``
  const metadata = ownTitle ? metadataLine : `# ${prettyName} (\`${pkg.name}@${pkg.version}\`)\n${metadataLine}${description ? `\n\n${description}` : ""}`
  const lists = [
    snippetIDs.length ? `## Snippets\nExamples and templates that WebWriter inserts as they are: ${snippetIDs.map(id => `${snippetName(pkg, id)} (\`${pkg.name}${id.slice(1)}\`)`).join(", ")}.` : "",
    themeIDs.length ? `## Themes\nStylesheets for a whole document: ${themeIDs.map(id => `\`${pkg.name}${id.slice(1)}\``).join(", ")}.` : "",
  ]
  const connects = (manifest.modules ?? []).some(mod => (mod.declarations ?? []).some(declaration => declaration.signals?.length || declaration.effects?.length))
  const reference = [widgetReference(pkg, manifest, {snippetTags, exists}), examplesSection(snippets, tags), ...lists,
    `*Attributes configure a widget in HTML; properties, methods and events are its JavaScript API.${connects ? " Signals are values a widget publishes; a widget with an id publishes them as `#id[signal]`, which another widget's effect attribute reads." : ""} Editing config describes how [WebWriter](https://webwriter.app) treats the widget.*`]
    .filter(Boolean).join("\n\n")
  const text = `${README_MARKERS.metadataStart}
${metadata}
${README_MARKERS.metadataEnd}

${README_MARKERS.manualStart}
${manual}
${README_MARKERS.manualEnd}

${README_MARKERS.referenceStart}
${reference}
${README_MARKERS.referenceEnd}

---
*Generated with ${selfPkg.name}@${selfPkg.version}*
`
  return {text, origin}
}

/** The snippet files of the package with their labels, read from its exports. */
async function readSnippets(pkg) {
  const snippets = []
  for(const [id, target] of Object.entries(pkg?.exports ?? {})) {
    if(!id.startsWith("./snippets/")) continue
    const path = typeof target === "string" ? target : target?.default ?? target?.source
    if(typeof path !== "string" || path.includes("*")) continue
    try { snippets.push({label: snippetName(pkg, id), html: await fs.readFile(path, "utf8")}) }
    catch(error) { console.warn(`Could not read snippet ${id} (${error.message}); it is left out of the examples.`) }
  }
  return snippets
}

async function generateReadme() {
  const pkg = JSON.parse(await fs.readFile("package.json", "utf8"))
  const manifestPath = pkg?.customElements ?? "custom-elements.json"
  let manifest
  try {
    manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"))
  }
  catch(err) {
    console.warn(`No manifest found at ${manifestPath}, aborting`)
    return
  }
  let existing = null
  try { existing = await fs.readFile("README.md", "utf8") }
  catch {}
  // Editing config may live in its own exported file instead of package.json.
  const externalConfig = pkg?.exports?.["./editing-config.json"]
  let external
  if(typeof externalConfig === "string") {
    try { external = JSON.parse(await fs.readFile(externalConfig, "utf8")) }
    catch(error) { console.warn(`Could not read ${externalConfig} (${error.message}); the README leaves out its editing config.`) }
  }
  pkg.editingConfig = mergeEditingConfig(external, pkg.editingConfig)
  // A stylesheet is linked only where the build made one; before a build every file counts as there.
  const exists = path => existsSync(path) || !existsSync(dirname(path))
  const {text, origin} = renderReadme({pkg, manifest, snippets: await readSnippets(pkg), existing, exists})
  if(origin === "adopted") console.log("Kept the existing README.md as its manual part, between the webwriter:manual markers.")
  try {
    if(isSigned(await fs.readFile("API.md", "utf8"))) console.log("API.md is no longer generated: the reference is now part of README.md, so API.md can be deleted.")
  }
  catch {}
  console.log("Generating README.md")
  return fs.writeFile("README.md", text, "utf8")
}
