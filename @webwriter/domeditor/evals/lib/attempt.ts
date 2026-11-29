// One AI turn as a teacher's request runs in WebWriter: the editor's own prompt, tool loop and tool
// handler, with an in-process editor core on the test document instead of the editor frame.
import {DOMEditor} from "../../src/domeditor"
import {DomEditor} from "../../src/components/dom-editor"
import {completeAIConversation, requestsReadOnlyAI, type AIDocumentToolCall} from "../../src/ai-client"
import type {AIEffort, AIProviderConfig} from "../../src/ai-provider"
import {isAIEditTool} from "../../src/ai-tools"
import {localizeSnippet, sanitizePackageSnippet, type PackageMember} from "../../src/packages"
import {readLocalPackageFile} from "../../src/local-package"
import {snippetPath, type LoadedPackage} from "./local-package"
import {checkMarkup, type CheckIssue} from "./checks"

export const START_DOCUMENT = "<h1>Lesson</h1><p>Today's lesson page.</p>"

export type ToolStep = {name: string, arguments: unknown, result: unknown, ms: number}
export type ModelRound = {ms: number, status: number, usage?: Record<string, number>}
export type AttemptRecord = {
  outcome: "queued" | "no-change" | "error"
  error?: string
  response?: string
  proposals: {id: string, summary: string, operations: unknown}[]
  html: string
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
  // The last usage object wins: streams repeat it, and the Responses API nests details in it.
  let usage: Record<string, number> | undefined
  for(let index = text.indexOf('"usage"'); index >= 0; index = text.indexOf('"usage"', index + 1)) {
    const open = text.indexOf("{", index)
    if(open < 0 || /[^\s:]/.test(text.slice(index + 7, open))) continue
    let depth = 0, close = open
    for(; close < text.length; close++) if(text[close] === "{") depth++; else if(text[close] === "}" && --depth === 0) break
    try {
      const value = JSON.parse(text.slice(open, close + 1)) as Record<string, unknown>
      usage = Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === "number")) as Record<string, number>
    }
    catch { /* A partial chunk carries no usage. */ }
  }
  return usage
}

export type AttemptOptions = {
  loaded: LoadedPackage
  manifest: unknown
  request: string
  /** Body HTML to start from; START_DOCUMENT by default. */
  startDocument?: string
  provider: AIProviderConfig
  apiKey?: string
  model: string
  effort: AIEffort
  fetch: typeof globalThis.fetch
  locale?: string
}

export async function runAttempt(options: AttemptOptions): Promise<AttemptRecord> {
  const {loaded, request} = options
  const started = Date.now()
  document.documentElement.lang = options.locale ?? "en"
  document.body.innerHTML = options.startDocument ?? START_DOCUMENT
  document.body.removeAttribute("style")
  // Widgets never run here; their tags only have to be defined, as installed widgets are.
  for(const tag of loaded.tags) if(!customElements.get(tag)) customElements.define(tag, class extends HTMLElement {})
  const core = new DOMEditor()
  const editor = new DomEditor() as any
  const tools: ToolStep[] = [], rounds: ModelRound[] = []
  const proposals: AttemptRecord["proposals"] = []
  let pending: AIDocumentToolCall | undefined
  try {
    editor.editorWindow = window
    editor.editorOpaque = false
    editor.installedPackages = [loaded.pkg]
    editor.localPackageManager.records.set("eval", {id: "eval", directory: loaded.directory, package: loaded.pkg, warnings: [], revision: 1, enabled: true})
    editor.packageRegistry.fetchSnippet = async (member: PackageMember, locale: string) => {
      const file = await readLocalPackageFile(loaded.directory, snippetPath(member.htmlUrl ?? ""))
      return sanitizePackageSnippet(localizeSnippet(await file.text(), locale))
    }
    // The frame's actions run on the in-process core, as the bridge would deliver them.
    editor.execute = async (action: {type: string}) => core.getActionHandler(action.type as never)(action as never)

    // Tool routing as in the ribbon (src/components/ribbon.ts, handleAIDocumentTool).
    const toolHandler = async (call: AIDocumentToolCall, toolOptions?: {signal?: AbortSignal, progress?: (message: string) => void}) => {
      const begun = Date.now()
      let result: unknown
      try {
        if(!isAIEditTool(call.name)) result = await editor.handleAIDocumentTool(call, toolOptions)
        else if(pending) result = pending.id === call.id ? {status: "queued", proposalId: call.id} : {status: "error", message: "Another document change is awaiting review"}
        else {
          try {
            const preview = await editor.handleAIEditReview("preview", call, {signal: toolOptions?.signal}) as {status?: string}
            if(preview?.status !== "previewing") throw new Error("The editor did not create a document preview")
            pending = call
            proposals.push({id: call.id, summary: String(call.arguments.summary ?? ""), operations: call.arguments.operations ?? call.arguments.html})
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
      if(typeof init?.body === "string" && init.body.includes('"stream":true')) {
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

    let response: string | undefined, error: string | undefined
    try {
      response = await completeAIConversation({provider: options.provider, apiKey: options.apiKey, model: options.model, effort: options.effort,
        messages: [{role: "user", content: request}], readOnly: requestsReadOnlyAI(request), toolHandler, fetch: recordingFetch})
    }
    catch(caught) { error = caught instanceof Error ? caught.message : String(caught) }
    // The teacher accepts the proposal; the document is then what the turn produced.
    if(pending) await editor.handleAIEditReview("accept", pending)
    // Document-wide styles live on the body, which the body's inner HTML leaves out.
    const bodyStyle = document.body.getAttribute("style")
    const html = bodyStyle ? `<body style="${bodyStyle.replaceAll("\"", "&quot;")}">${core.toHTML(true)}</body>` : core.toHTML(true)
    const body = document.createElement("body")
    body.innerHTML = html
    const manifestChecks = await checkMarkup(body, options.manifest, loaded.tags)
    return {
      outcome: pending ? "queued" : error ? "error" : "no-change",
      ...(error ? {error} : {}), ...(response ? {response: String(clip(response, 2000))} : {}),
      proposals, html, checks: manifestChecks, tools, rounds, ms: Date.now() - started,
    }
  }
  finally {
    core.destroy()
    document.body.replaceChildren()
  }
}
