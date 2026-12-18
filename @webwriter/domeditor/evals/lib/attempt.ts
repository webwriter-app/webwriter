// One AI turn as a teacher's request runs in WebWriter: the editor's own prompt, tool loop and tool
// handler, with an in-process editor core on the test document instead of the editor frame.
import {DOMEditor} from "../../src/domeditor"
import {DomEditor} from "../../src/components/dom-editor"
import {aiReplyHistory, completeAIConversation, runAITurn, type AIAttachment, type AICompletionOptions, type AIConversationMessage, type AIDocumentToolCall, type AIPlanStepState} from "../../src/ai-client"
import type {AIEffort, AIProviderConfig} from "../../src/ai-provider"
import {isAIEditTool} from "../../src/ai-tools"
import {customElementsManifestPath, localizeSnippet, sanitizePackageSnippet, type PackageMember, type WebWriterPackage} from "../../src/packages"
import {normalizeLocalPackagePath, readLocalPackageFile, readLocalPackageReadme} from "../../src/local-package"
import {snippetPath, type CheckedPackage, type LoadedPackage} from "./local-package"
import {checkWidgetPackages, type CheckIssue} from "./checks"
import {documentAddresses, documentIssues, parseBody, type DocumentCheckOptions} from "./document-checks"
import type {EvalTurn} from "./cases"
import {recordedFetch} from "./media-cache"
import {readPdfTextInNode} from "./pdf-node"

export const START_DOCUMENT = "<h1>Lesson</h1><p>Today's lesson page.</p>"

export type ToolStep = {name: string, arguments: unknown, result: unknown, ms: number}
export type ModelRound = {ms: number, status: number, usage?: Record<string, number>}
export type AttemptRecord = {
  outcome: "queued" | "no-change" | "error"
  error?: string
  response?: string
  responseKind?: "ask" | "answer" | "edit"
  suggestions?: string[]
  /** The final turn's message; earlier turns with what became of them. */
  requestText: string
  turns?: {request: string, decision?: string, summary?: string, response?: string, responseKind?: AttemptRecord["responseKind"], suggestions?: string[], error?: string, changed: boolean}[]
  /** The selected text, attachments and start document the turn worked with. */
  selection?: string
  attachments?: {name: string, kind: string, text?: string}[]
  startHtml: string
  /** Proposals of every turn; `turn` counts the earlier turns before it, so the graded turn's have turns.length. */
  proposals: {id: string, turn: number, summary: string, operations: unknown, nextPrompt?: string}[]
  /** The graded turn's plan as the chat shows it: its todos, the final review last, and notices. */
  plan?: {steps: {title: string, state: AIPlanStepState, findings?: string[]}[], notices: string[]}
  /** What read_current_selection last returned to the assistant, to confirm the selection reached it. */
  selectionRead?: {kind?: string, text?: string}
  html: string
  /** Search results that the final document uses, so a judge can tell whether they fit. */
  media?: {url: string, title?: string, kind?: string, license?: string}[]
  checkedPackages: CheckedPackage[]
  locale?: string
  checks: CheckIssue[]
  tools: ToolStep[]
  rounds: ModelRound[]
  ms: number
}

const clip = (value: unknown, limit = 6000) => {
  const text = typeof value === "string" ? value : JSON.stringify(value) ?? ""
  return text.length > limit ? `${text.slice(0, limit)}… (${text.length} characters)` : value
}

/** Token counts from a chat-completions response, also from the chunks of a streamed one. */
function usageOf(text: string): Record<string, number> | undefined {
  // Streams repeat the usage object or split it (Claude sends input tokens first, output tokens last): each count
  // keeps its largest value. The Responses API nests details in it.
  let usage: Record<string, number> | undefined
  for(let index = text.indexOf('"usage"'); index >= 0; index = text.indexOf('"usage"', index + 1)) {
    const open = text.indexOf("{", index)
    if(open < 0 || /[^\s:]/.test(text.slice(index + 7, open))) continue
    let depth = 0, close = open
    for(; close < text.length; close++) if(text[close] === "{") depth++; else if(text[close] === "}" && --depth === 0) break
    try {
      const value = JSON.parse(text.slice(open, close + 1)) as Record<string, unknown>
      for(const [key, item] of Object.entries(value)) if(typeof item === "number") (usage ??= {})[key] = Math.max(usage[key] ?? 0, item)
      // Reasoning shares the output limit; chat completions and Responses report it among the output details.
      const details = (value.completion_tokens_details ?? value.output_tokens_details) as {reasoning_tokens?: unknown} | undefined
      if(typeof details?.reasoning_tokens === "number") (usage ??= {}).reasoning_tokens = Math.max(usage.reasoning_tokens ?? 0, details.reasoning_tokens)
    }
    catch { /* A partial chunk carries no usage. */ }
  }
  return usage
}

export type AttemptOptions = {
  /** Packages installed in the document, and packages in the catalog the assistant may install. */
  packages: LoadedPackage[]
  catalog?: LoadedPackage[]
  request: string
  turns?: EvalTurn[]
  autoMode?: boolean
  /** Attachments of the final request and of earlier turns, by file name. */
  attachments?: AIAttachment[]
  turnAttachments?: Map<string, AIAttachment>
  /** Body HTML to start from (START_DOCUMENT by default), attributes of the body, and HTML added to the head. */
  startDocument?: string
  body?: Record<string, string>
  head?: string
  selection?: {selector: string, text?: string}
  checks?: Omit<DocumentCheckOptions, "givenAddresses">
  provider: AIProviderConfig
  apiKey?: string
  model: string
  effort: AIEffort
  fetch: typeof globalThis.fetch
  locale?: string
  /** The model checks its change once against the request before it is queued. */
  review?: boolean
}

/** Addresses attachments give: their file names, and the addresses inside attached text and HTML. */
function givenAddresses(files: AIAttachment[]) {
  const addresses = new Set(files.map(file => file.name))
  for(const file of files) if(file.kind === "text") {
    for(const match of file.data.matchAll(/https?:\/\/[^\s"'<>)]+/g)) addresses.add(match[0])
    if(/<[a-z][^>]*>/i.test(file.data)) documentAddresses(parseBody(file.data)).forEach(address => addresses.add(address))
  }
  return addresses
}

/** Every web address in a tool result, however deeply it is nested. */
function collectAddresses(value: unknown, into: Set<string>) {
  if(typeof value === "string") { if(/^https?:\/\//i.test(value.trim())) into.add(value.trim()) }
  else if(Array.isArray(value)) value.forEach(item => collectAddresses(item, into))
  else if(value && typeof value === "object") Object.values(value).forEach(item => collectAddresses(item, into))
}

/** Selects a phrase inside the first element that matches, or the element's whole content. */
function select(selector: string, text?: string) {
  const element = document.body.querySelector(selector)
  if(!element) throw new Error(`The selection target ${selector} is not in the document`)
  const range = document.createRange()
  if(text) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let found = false
    for(let node = walker.nextNode(); node && !found; node = walker.nextNode()) {
      const index = (node.textContent ?? "").indexOf(text)
      if(index >= 0) {
        range.setStart(node, index)
        range.setEnd(node, index + text.length)
        found = true
      }
    }
    if(!found) throw new Error(`The phrase ${JSON.stringify(text)} is not inside ${selector}`)
  }
  else range.selectNodeContents(element)
  // removeAllRanges lets the editor put a caret back before addRange runs; setting both ends at once does not.
  const selection = document.getSelection()!
  selection.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
  if(selection.isCollapsed) throw new Error(`The selection of ${selector} did not hold`)
  return selection.toString()
}

export async function runAttempt(options: AttemptOptions): Promise<AttemptRecord> {
  const started = Date.now()
  document.documentElement.lang = options.locale ?? "en"
  // A selection left from the previous attempt would point into its removed document.
  document.getSelection()?.removeAllRanges()
  for(const name of document.body.getAttributeNames()) document.body.removeAttribute(name)
  for(const [name, value] of Object.entries(options.body ?? {})) document.body.setAttribute(name, value)
  document.body.innerHTML = options.startDocument ?? START_DOCUMENT
  const head = document.createElement("template")
  head.innerHTML = options.head ?? ""
  const headNodes = Array.from(head.content.childNodes)
  document.head.append(...headNodes)
  const catalog = options.catalog ?? []
  const availablePackages = [...options.packages, ...catalog]
  const byName = new Map(availablePackages.map(loaded => [loaded.pkg.name, loaded]))
  const packageVersion = (pkg: WebWriterPackage) => `${pkg.name}@${pkg.version}`
  const byVersion = new Map(availablePackages.map(loaded => [packageVersion(loaded.pkg), loaded]))
  // Widgets never run here; their tags only have to be defined, as installed widgets are.
  const defineTags = (loaded: LoadedPackage) => { for(const tag of loaded.tags) if(!customElements.get(tag)) customElements.define(tag, class extends HTMLElement {}) }
  options.packages.forEach(defineTags)
  const core = new DOMEditor()
  const editor = new DomEditor() as any
  const tools: ToolStep[] = [], rounds: ModelRound[] = []
  const proposals: AttemptRecord["proposals"] = []
  let pending: AIDocumentToolCall | undefined
  let turn = 0
  let selectionRead: AttemptRecord["selectionRead"]
  try {
    editor.editorWindow = window
    editor.editorOpaque = false
    // The document's packages are local packages; catalog packages stay published packages once installed, as in the editor.
    editor.installedPackages = options.packages.map(loaded => loaded.pkg)
    for(const loaded of options.packages) {
      editor.localPackageManager.records.set(loaded.pkg.name, {id: loaded.pkg.name, directory: loaded.directory, package: loaded.pkg, warnings: [], revision: 1, enabled: true})
    }
    // Catalog packages read their documentation from their folders, as the registry would from the package CDN.
    editor.packages = availablePackages.map(loaded => loaded.pkg)
    const folder = (pkg: Pick<WebWriterPackage, "name">) => {
      const loaded = byName.get(pkg.name)
      if(!loaded) throw new Error(`${pkg.name} is not a package of this evaluation`)
      return loaded
    }
    editor.packageRegistry.getPackage = async (pkg: WebWriterPackage) => folder(pkg).pkg
    editor.packageRegistry.readPackageReadme = async (pkg: WebWriterPackage, readOptions: object) =>
      ({...await readLocalPackageReadme(folder(pkg).directory, {...readOptions, packageName: pkg.name, version: pkg.version}), source: "published"})
    editor.packageRegistry.readCustomElementsManifest = async (pkg: WebWriterPackage) => {
      const loaded = folder(pkg), path = customElementsManifestPath(loaded.pkg.manifest)
      return path ? JSON.parse(await (await readLocalPackageFile(loaded.directory, normalizeLocalPackagePath(path))).text()) : undefined
    }
    editor.packageRegistry.fetchSnippet = async (member: PackageMember, locale: string) => {
      const loaded = [...byName.values()].find(candidate => candidate.pkg.members.includes(member)) ?? folder({name: member.id.split("@").slice(0, -1).join("@")})
      const file = await readLocalPackageFile(loaded.directory, snippetPath(member.htmlUrl ?? ""))
      return sanitizePackageSnippet(localizeSnippet(await file.text(), locale))
    }
    // Installing reloads the editor with the new package list; here the document simply stays.
    editor.reloadEditor = async (packages: WebWriterPackage[]) => {
      for(const pkg of packages) if(!editor.installedPackages.includes(pkg)) defineTags(folder(pkg))
      editor.installedPackages = packages
    }
    // The media search replays recorded answers (evals/cases/media-cache), through Node's fetch as a browser would after CORS.
    editor.mediaSearchFetch = recordedFetch(options.fetch)
    // The frame's actions run on the in-process core, as the bridge would deliver them.
    editor.execute = async (action: {type: string}) => core.getActionHandler(action.type as never)(action as never)
    // The body as the document has it: its content, inside a <body> tag when the body has attributes such as a layout class
    // or styles. The full serialization drops editing artifacts, on the body too.
    const bodyHTML = () => {
      const saved = new DOMParser().parseFromString(core.toHTML(false, false), "text/html")
      const quote = (value: string) => value.replaceAll("&", "&amp;").replaceAll("\"", "&quot;")
      const tag = Array.from(saved.body.attributes).map(attribute => `${attribute.name}="${quote(attribute.value)}"`).join(" ")
      // Theme accents set on BODY are kept on the root element: show its style so judges see the whole theme.
      const rootStyle = saved.documentElement.getAttribute("style")?.trim()
      if(rootStyle) return `<html style="${quote(rootStyle)}"><body${tag ? ` ${tag}` : ""}>${core.toHTML(true)}</body></html>`
      return tag ? `<body ${tag}>${core.toHTML(true)}</body>` : core.toHTML(true)
    }
    const startHtml = bodyHTML()
    // Media the assistant found with search_media may be inserted: their addresses count as given.
    const mediaAddresses = new Set<string>()
    const mediaFound = new Map<string, {url: string, title?: string, kind?: string, license?: string}>()

    // Tool routing as in the ribbon (src/components/ribbon.ts, handleAIDocumentTool).
    const toolHandler = async (call: AIDocumentToolCall, toolOptions?: {signal?: AbortSignal, progress?: (message: string) => void}) => {
      const begun = Date.now()
      let result: unknown
      try {
        if(!isAIEditTool(call.name)) {
          result = await editor.handleAIDocumentTool(call, toolOptions)
          if(call.name === "search_media") {
            collectAddresses(result, mediaAddresses)
            for(const item of (result as {results?: {url?: unknown, title?: unknown, kind?: unknown, license?: unknown}[]} | undefined)?.results ?? []) {
              if(typeof item?.url === "string") mediaFound.set(item.url, {url: item.url, title: String(item.title ?? ""), kind: String(item.kind ?? ""), license: String(item.license ?? "")})
            }
          }
          if(call.name === "read_current_selection") {
            const read = result as {kind?: string, text?: string} | undefined
            selectionRead = {kind: read?.kind, text: read?.text?.slice(0, 300)}
          }
        }
        else if(pending) result = pending.id === call.id ? {status: "queued", proposalId: call.id} : {status: "error", message: "Another document change is awaiting review"}
        else {
          try {
            const preview = await editor.handleAIEditReview("preview", call, {signal: toolOptions?.signal}) as {status?: string}
            if(preview?.status !== "previewing") throw new Error("The editor did not create a document preview")
            pending = call
            proposals.push({id: call.id, turn, summary: String(call.arguments.summary ?? ""), operations: call.arguments.operations ?? call.arguments.html,
              ...typeof call.arguments.nextPrompt === "string" ? {nextPrompt: call.arguments.nextPrompt} : {}})
            result = {status: "queued", proposalId: call.id, summary: call.arguments.summary}
          }
          catch(error) { result = {status: "error", message: error instanceof Error ? error.message : String(error)} }
        }
        return result
      }
      catch(error) {
        result = {thrown: error instanceof Error ? error.message : String(error)}
        throw error
      }
      finally { tools.push({name: call.name, arguments: clip(call.arguments), result: clip(result), ms: Date.now() - begun}) }
    }

    const recordingFetch: typeof globalThis.fetch = async (input, init) => {
      const begun = Date.now()
      // Streamed answers report token counts only when asked to; nothing else about the request changes.
      if(typeof init?.body === "string" && init.body.includes('"stream":true') && String(input).endsWith("/chat/completions")) {
        const body = JSON.parse(init.body)
        init = {...init, body: JSON.stringify({...body, stream_options: {include_usage: true}})}
      }
      const response = await options.fetch(input, init)
      const round: ModelRound = {ms: 0, status: response.status}
      rounds.push(round)
      void response.clone().text().then(text => {
        round.ms = Date.now() - begun
        round.usage = usageOf(text)
      }).catch(() => {})
      return response
    }

    // Run the same chat and planning flow as the ribbon, preserving replies and decisions in history.
    const history: AIConversationMessage[] = []
    const turnRecords: NonNullable<AttemptRecord["turns"]> = []
    let plan: AttemptRecord["plan"]
    const runTurn = async (request: string, attachments: AIAttachment[], decision: "accept" | "reject" = "accept") => {
      pending = undefined
      const message: AIConversationMessage = {role: "user", content: request, ...attachments.length ? {attachments} : {}}
      const decided: AIDocumentToolCall[] = []
      const steps: NonNullable<AttemptRecord["plan"]>["steps"] = [], notices: string[] = []
      plan = {steps, notices}
      let response: string | undefined, error: string | undefined
      let responseKind: AttemptRecord["responseKind"], suggestions: string[] | undefined
      try {
        const turnOptions: AICompletionOptions = {provider: options.provider, apiKey: options.apiKey, model: options.model, effort: options.effort,
          messages: [...history, message], autoMode: options.autoMode, toolHandler, fetch: recordingFetch, readPdfText: readPdfTextInNode}
        const reply = await runAITurn(turnOptions, {
          change: async change => {
            pending = undefined
            await completeAIConversation(change)
            const proposal = pending as AIDocumentToolCall | undefined
            if(!proposal) throw new Error("The assistant did not propose a change for this todo.")
            // The teacher accepts the proposal (or rejects it, where an earlier turn says so).
            await editor.handleAIEditReview(decision === "accept" ? "accept" : "reject", proposal)
            decided.push(proposal)
            pending = undefined
            return decision === "accept" ? "accepted" : "rejected"
          },
          plan: titles => steps.splice(0, steps.length, ...titles.map(title => ({title, state: "pending" as const}))),
          split: (index, titles) => steps.splice(index, 1, ...titles.map(title => ({title, state: "pending" as const}))),
          step: (index, state, findings) => { steps[index] = {...steps[index], state, ...findings?.length ? {findings} : {}} },
          finish: state => steps.forEach((step, index) => {
            steps[index] = {...step, state: step.state === "working" || step.state === "review" ? state : step.state === "pending" ? "skipped" : step.state}
          }),
          notice: message => notices.push(message),
        })
        responseKind = reply?.kind ?? "edit"
        response = reply?.message
        suggestions = reply?.suggestions
      }
      catch(caught) { error = caught instanceof Error ? caught.message : String(caught) }
      history.push(message, {role: "assistant", content: decided.length
        ? decided.map(proposal => `Document change ${proposal.id}: ${decision === "accept" ? "accepted" : "rejected"}. ${String(proposal.arguments.summary ?? "")}`).join("\n")
        : response ? aiReplyHistory(response, suggestions) : `The request failed: ${error ?? "no answer"}`})
      return {proposal: decided.at(-1), response, responseKind, suggestions, error}
    }
    for(const earlier of options.turns ?? []) {
      const files = (earlier.attachments ?? []).map(name => options.turnAttachments?.get(name)).filter((file): file is AIAttachment => Boolean(file))
      const before = bodyHTML()
      const result = await runTurn(earlier.request, files, earlier.decision)
      turnRecords.push({request: earlier.request, changed: bodyHTML() !== before, ...result.proposal ? {decision: earlier.decision ?? "accept", summary: String(result.proposal.arguments.summary ?? "")} : {},
        ...result.response ? {response: String(clip(result.response, 1000))} : {}, ...result.error ? {error: result.error} : {},
        ...result.responseKind ? {responseKind: result.responseKind} : {}, ...result.suggestions?.length ? {suggestions: result.suggestions} : {}})
      turn++
    }
    const selection = options.selection ? select(options.selection.selector, options.selection.text) : undefined
    const turnStart = bodyHTML()
    const {proposal, response, responseKind, suggestions, error} = await runTurn(options.request, options.attachments ?? [])
    const gradedPlan = plan

    const html = bodyHTML()
    const body = parseBody(html)
    const checks: CheckIssue[] = []
    // An earlier turn that changed nothing leaves the graded turn a different document than the case meant.
    turnRecords.forEach((record, index) => {
      const expected = options.turns?.[index].expectResponse
      const replied = record.response && (expected === "reply" ? record.responseKind === "ask" || record.responseKind === "answer" : record.responseKind === expected)
      if(expected ? !replied : !record.summary) {
        checks.push({kind: "setup", message: `Earlier turn ${index + 1} did not ${expected ?? "queue a change"}${record.error ? ` (${record.error.slice(0, 120)})` : ""}.`})
      }
    })
    const checkedPackages = (editor.installedPackages as WebWriterPackage[]).flatMap(pkg => {
      const loaded = byVersion.get(packageVersion(pkg))
      return loaded ? [loaded] : []
    })
    checks.push(...await checkWidgetPackages(body, checkedPackages))
    if(options.checks) checks.push(...documentIssues(turnStart, html, {...options.checks,
      givenAddresses: [...givenAddresses([...options.attachments ?? [], ...options.turnAttachments?.values() ?? []]), ...mediaAddresses]}))
    return {
      outcome: proposal ? "queued" : error ? "error" : "no-change",
      ...(error ? {error} : {}), ...(response ? {response: String(clip(response, 2000))} : {}),
      ...responseKind ? {responseKind} : {}, ...suggestions?.length ? {suggestions} : {},
      requestText: options.request, ...turnRecords.length ? {turns: turnRecords} : {}, ...gradedPlan?.steps.length ? {plan: gradedPlan} : {},
      ...selection !== undefined ? {selection, selectionRead} : {},
      ...options.attachments?.length ? {attachments: options.attachments.map(file => ({name: file.name, kind: file.kind, ...file.kind === "text" ? {text: String(clip(file.data, 3000))} : {}}))} : {},
      startHtml: turnRecords.length ? turnStart : startHtml,
      proposals, html, ...(() => {
        const media = [...mediaFound.values()].filter(item => html.includes(item.url) || html.includes(item.url.replaceAll("&", "&amp;")))
        return media.length ? {media} : {}
      })(), checkedPackages: checkedPackages.map(pkg => pkg.source), locale: options.locale, checks, tools, rounds, ms: Date.now() - started,
    }
  }
  finally {
    core.destroy()
    document.getSelection()?.removeAllRanges()
    document.body.replaceChildren()
    headNodes.forEach(node => node.remove())
  }
}
