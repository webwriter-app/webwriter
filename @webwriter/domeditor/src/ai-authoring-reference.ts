import {baseSchema, baseSchemaMathML, baseSchemaSVG} from "./baseschema"
import {boardClass, canvasClass, layoutPrimitiveParents, layoutPrimitives, slidesClass} from "./document-layout"
import {htmlElementCapabilities} from "./html-element-capabilities"
import {aiElementBrief} from "./ai-authoring"
import {aiPage} from "./ai-tools"

/** A read-only view derived from the rules that validate and render authored DOM. */
const layoutEntries = [
  {name: "document", bodyClass: null, children: "flow content", note: "Direct content siblings form the document flow.",
    exampleBodyHTML: "<h2>Topic</h2><p>Explanation</p>"},
  {name: "board", bodyClass: boardClass, children: "group or column", note: "A column starts with an h2, then contains cards; cards contain flow content.",
    exampleBodyHTML: `<section class="${layoutPrimitives.column[1]}"><h2>Topic</h2><article class="${layoutPrimitives.card[1]}"><p>Explanation</p></article></section>`},
  {name: "canvas", bodyClass: canvasClass, children: "positioned content and optional startingView", note: "Each direct content item needs its own left and top.",
    exampleBodyHTML: "<h2 style=\"left:40px;top:40px;width:640px\">Topic</h2><p style=\"left:40px;top:120px;width:480px\">Explanation</p>"},
  {name: "slides", bodyClass: slidesClass, children: "one viewport and optional slideNavigation", note: "The viewport contains slides; each slide contains positioned content.",
    exampleBodyHTML: `<div class="${layoutPrimitives.viewport[1]}"><section class="${layoutPrimitives.slide[1]}"><h2 style="left:64px;top:64px;width:1152px">Topic</h2><p style="left:64px;top:150px;width:700px">Explanation</p></section></div>`,
    proposalExample: {type: "replace_document", target: "COPY_FULL_BODY_TARGET_ID", layout: "slides", rewrite: true,
      slides: ["<h2 style=\"left:64px;top:64px;width:1152px\">Introduction</h2>", "<p style=\"left:64px;top:64px;width:700px\">Second slide</p>"],
    },
    proposalNote: "For a requested whole-document Slides rewrite, pass slides as an array of per-slide item HTML strings and omit html. The editor creates the deck using the installed package when available."},
  ...Object.entries(layoutPrimitives).map(([name, [tag, className]]) => ({
    name, tag, className, parents: layoutPrimitiveParents[name as keyof typeof layoutPrimitiveParents],
    children: ({group: "h2 then columns", column: "h2 then cards", card: "flow content", viewport: "slides", slide: "positioned content and optional slideDirections", slideNavigation: "navigation controls", slideDirections: "navigation controls", startingView: "starting viewport"} as Record<string, string>)[name],
  })),
]

const referenceRule = (rule: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(rule,
  (_key, value) => value === Infinity ? "unbounded" : value))

const publicRule = (rule: Record<string, unknown>) => Object.fromEntries(
  ["group", "content", "requiredAttributes", "headOnly", "excludedDescendant", "contentNamespace"]
    .filter(field => rule[field] !== undefined).map(field => [field, referenceRule({value: rule[field]}).value]),
)

/** Suggestions from explicit child selectors and group membership, not a substitute for contextual validation. */
function possibleHTMLParents(name: string, groups: readonly string[]) {
  const direct: string[] = [], viaGroup: string[] = []
  const visit = (node: unknown): {direct: boolean, group: boolean} => {
    if(!node || typeof node !== "object") return {direct: false, group: false}
    const rule = node as Record<string, unknown>
    let matchedDirect = typeof rule.selector === "string" && rule.selector.split(",").some(part => part.trim() === name)
    let matchedGroup = typeof rule.group === "string" && groups.includes(rule.group)
    for(const field of ["terms", "options", "conditions"]) {
      if(!Array.isArray(rule[field])) continue
      for(const child of rule[field]) {
        const found = visit(child)
        matchedDirect ||= found.direct
        matchedGroup ||= found.group
      }
    }
    return {direct: matchedDirect, group: matchedGroup}
  }
  for(const [parentName, value] of Object.entries(baseSchema)) {
    if(!/^[a-z][a-z0-9-]*$/.test(parentName)) continue
    const parent = value as Record<string, unknown>
    if(parent.excludedDescendant === name) continue
    const matched = visit(parent.content)
    if(matched.direct) direct.push(parentName)
    else if(matched.group) viaGroup.push(parentName)
  }
  return {direct, viaGroup: viaGroup.slice(0, 20), additionalGroupCandidates: Math.max(0, viaGroup.length - 20)}
}

const schemas: readonly {namespace: string, rules: Record<string, unknown>}[] = [
  {namespace: "html", rules: baseSchema}, {namespace: "svg", rules: baseSchemaSVG},
  {namespace: "mathml", rules: baseSchemaMathML},
]
const elementEntries = schemas.flatMap(({namespace, rules}) => Object.entries(rules).filter(([name]) => !name.startsWith("#")).map(([name, rule]) => ({
  name, namespace,
  ...publicRule(rule as Record<string, unknown>),
  ...(namespace === "html" ? {possibleParents: possibleHTMLParents(name, (rule as {group?: string[]}).group ?? [])} : {}),
  ...(namespace === "html" && aiElementBrief(name) ? {authoring: aiElementBrief(name)} : {}),
  ...(namespace === "html" && name in htmlElementCapabilities ? {capability: htmlElementCapabilities[name as keyof typeof htmlElementCapabilities]} : {}),
})))

const source = JSON.stringify({layoutEntries, elementEntries})
let hash = 2166136261
for(let index = 0; index < source.length; index++) hash = Math.imul(hash ^ source.charCodeAt(index), 16777619)
export const aiAuthoringReferenceVersion = `1-${(hash >>> 0).toString(16).padStart(8, "0")}`

export type AIAuthoringReferenceOptions = {query?: unknown, offset?: unknown, limit?: unknown}

/** Exact or partial name lookup; pages keep the answer small enough for tool context. */
export function readAIAuthoringReference(args: AIAuthoringReferenceOptions = {}) {
  if(args.query !== undefined && (typeof args.query !== "string" || args.query.length > 200)) throw new TypeError("Provide a short reference query")
  const rawQuery = String(args.query ?? "").trim().toLowerCase()
  const scope = rawQuery.startsWith("layout:") ? "layout" : rawQuery.startsWith("element:") ? "element" : undefined
  const query = scope ? rawQuery.slice(scope.length + 1).trim() : rawQuery
  const {offset, limit} = aiPage({offset: args.offset, limit: args.limit ?? 4}, 8)
  const entries = [
    ...(scope === "element" ? [] : layoutEntries.map(entry => ({kind: "layout", ...entry}))),
    ...(scope === "layout" ? [] : elementEntries.map(entry => ({kind: "element", ...entry}))),
  ]
  const exact = query ? entries.filter(entry => entry.name.toLowerCase() === query) : []
  const matches = exact.length ? exact : entries.filter(entry => !query || entry.name.toLowerCase().includes(query))
  const page = matches.slice(offset, offset + limit).map(entry => {
    if(exact.length || !("possibleParents" in entry)) return entry
    const {possibleParents: _parents, ...summary} = entry
    return summary
  })
  return {
    version: aiAuthoringReferenceVersion,
    source: "Generated from the editor's base HTML schema, element capabilities, and native layout rules. Widget internals have separate package references.",
    guidance: "Query a layout or element by name. The layout examples document native markup and proposal inputs. When editing a widget-backed layout, follow its actual DOM and package reference. Prefix with layout: or element: to narrow. Exact HTML element queries include possible parents from direct selectors and group membership. Ancestor, transparent, and conditional rules need check_document_change against the current DOM. Use read_editor_capabilities topic styles with a property query for author-settable CSS controls. Preserve unfamiliar valid existing DOM.",
    lookups: {layout: "layout:slides", element: "element:table", styles: "read_editor_capabilities topic styles, query color"},
    entries: page, total: matches.length,
    ...(offset + page.length < matches.length ? {nextOffset: offset + page.length} : {}),
  }
}
