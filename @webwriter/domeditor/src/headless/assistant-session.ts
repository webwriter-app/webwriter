import {randomUUID} from "node:crypto"
import {
  AI_TURN_MS,
  aiReplyHistory,
  completeAIConversation,
  runAIEditTurn,
  runAITurn,
  type AICompletionOptions,
  type AIConversationMessage,
  type AIDocumentToolHandler,
  type AIEditPlanHooks,
} from "../ai-client"
import type {DelegatedDatasetScope} from "../ai-dataset"
import {createAIProvider, DEFAULT_AI_EFFORT} from "../ai-provider"
import {estimateAITextTokens} from "../ai-context"

type StepProgress = {completed_steps: string[], pending_steps: string[]}
type AssistantResult = StepProgress & {
  summary: string
  complete: boolean
  response_kind: "edit" | "ask" | "answer"
  suggestions?: string[]
}

type AssistantEvent =
  | {kind: "model", id: string, step_label: string, request: Record<string, unknown>, tool_names: string[]}
  | {kind: "lookup", id: string, tool: string, arguments: Record<string, unknown>}
  | ({kind: "progress", id: string, action: string, summary?: string, edited?: boolean, step_label?: string} & Partial<StepProgress>)
  | ({kind: "done"} & AssistantResult)
  | {kind: "error", error: string}

type ExchangeEvent = Extract<AssistantEvent, {id: string}>
type Exchange = {
  id: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

const inferenceUrl = "https://assistant.invalid/inference"
const datasetLookupUrl = "https://assistant.invalid/dataset"
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return {promise, resolve, reject}
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)

function stepList(value: unknown): string[] {
  if(value === undefined || value === null) return []
  if(!Array.isArray(value) || value.length > 50 || !value.every(s => typeof s === "string" && s.trim() && s.length <= 1200)) {
    throw new Error("Supply up to 50 nonblank assistant step labels")
  }
  return [...new Set<string>(value)]
}

function tokenLimit(value: unknown, fallback: number): number {
  if(value === undefined) return fallback
  if(typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error("Invalid assistant token allowance")
  return value
}

function conversationHistory(value: unknown): AIConversationMessage[] {
  if(value === undefined) return []
  if(!Array.isArray(value) || value.length > 12) throw new Error("Supply up to 12 previous assistant conversation messages")
  let characters = 0
  return value.map((message: {role?: unknown, content?: unknown, suggestions?: unknown} | null) => {
    const {role, content, suggestions} = message ?? {}
    if((role !== "user" && role !== "assistant") || typeof content !== "string" || !content.trim()) {
      throw new Error("Supply nonempty user or assistant messages")
    }
    if(suggestions !== undefined && (role !== "assistant" || !Array.isArray(suggestions) || suggestions.length > 4 ||
      suggestions.some(value => typeof value !== "string" || value.length > 160 || /[\r\n]/.test(value)))) {
      throw new Error("Supply at most four short suggested replies with an assistant message")
    }
    const text = aiReplyHistory(content, suggestions)
    if(text.length > 40_000 || characters + text.length > 80_000) {
      throw new Error("Supply user or assistant messages of up to 40000 characters each and 80000 characters in total")
    }
    characters += text.length
    return {role, content: text}
  })
}

/** Bridges one assistant turn to the authenticated caller that owns inference and dataset access. */
export class HeadlessAssistantTurn {
  private readonly controller = new AbortController()
  private readonly signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(AI_TURN_MS)])
  private exchange?: Exchange
  private nextEvent = deferred<AssistantEvent>()
  private readonly startEvent = this.nextEvent.promise
  private remaining: number
  private reserve: number
  private label = "Plan"
  private recentTools: string[] = []
  private allowReserve = false
  private exhausted = false

  constructor(brief: string, model: string, scope: DelegatedDatasetScope, toolHandler: AIDocumentToolHandler, state: Record<string, unknown> = {}) {
    this.remaining = tokenLimit(state.remaining_tokens, Infinity)
    this.reserve = tokenLimit(state.reserve_tokens, 0)
    const completed = stepList(state.completed_steps), pending = stepList(state.pending_steps)
    if(state.auto_mode !== undefined && typeof state.auto_mode !== "boolean") throw new Error("Assistant auto_mode must be a boolean")
    const history = conversationHistory(state.conversation)
    void this.run(brief, model, scope, toolHandler, completed, pending, history, state.auto_mode === true).then(
      result => this.nextEvent.resolve({kind: "done", ...result}),
      error => this.nextEvent.resolve({kind: "error", error: errorMessage(error)}),
    )
  }

  firstEvent() {
    return this.startEvent
  }

  continue(args: Record<string, unknown>) {
    const exchange = this.exchange
    if(!exchange || args.id !== exchange.id) throw new Error("No assistant event matches this reply")
    if(args.error !== undefined && typeof args.error !== "string") throw new Error("Assistant reply error must be text")
    if(args.error !== undefined && Object.hasOwn(args, "result")) throw new Error("Supply either a result or an error")
    this.remaining = Math.min(this.remaining, tokenLimit(args.remaining_tokens, this.remaining))
    this.reserve = tokenLimit(args.reserve_tokens, this.reserve)
    this.exchange = undefined
    const next = this.nextEvent.promise
    if(typeof args.error === "string") exchange.reject(new Error(args.error))
    else exchange.resolve(args.result)
    return next
  }

  cancel() {
    this.controller.abort(new Error("The headless assistant session was closed"))
  }

  private waitForReply(event: ExchangeEvent, signal = this.signal) {
    signal.throwIfAborted()
    const reply = deferred<unknown>()
    const abort = () => {
      reply.reject(signal.reason)
      this.controller.abort(signal.reason)
    }
    signal.addEventListener("abort", abort, {once: true})
    this.exchange = {id: event.id, resolve: reply.resolve, reject: reply.reject}
    const current = this.nextEvent
    this.nextEvent = deferred<AssistantEvent>()
    current.resolve(event)
    return reply.promise.finally(() => signal.removeEventListener("abort", abort))
  }

  private readonly fetch: typeof fetch = async (input, init) => {
    const endpoint = String(input)
    if(typeof init?.body !== "string") throw new Error("Expected an assistant JSON request")
    const body = JSON.parse(init.body)
    const id = randomUUID()
    const signal = init.signal ? AbortSignal.any([this.signal, init.signal]) : this.signal
    try {
      if(endpoint === datasetLookupUrl) {
        const result = await this.waitForReply({kind: "lookup", id, tool: body.tool, arguments: body.arguments}, signal)
        return Response.json(result)
      }
      if(endpoint !== inferenceUrl + "/chat/completions") throw new Error("Unknown assistant endpoint")
      const available = this.remaining - (this.allowReserve ? 0 : this.reserve)
      const inputEstimate = estimateAITextTokens(JSON.stringify(body))
      if(available <= inputEstimate + 512) {
        this.exhausted = true
        throw new Error("The remaining assignment tokens are reserved for verification and handoff")
      }
      const outputKey = "max_tokens" in body ? "max_tokens" : "max_completion_tokens"
      const capped = Number.isFinite(available) && typeof body[outputKey] === "number"
        ? {[outputKey]: Math.min(body[outputKey], available - inputEstimate)} : {}
      const result = await this.waitForReply({kind: "model", id, step_label: this.label, tool_names: this.recentTools.splice(0),
        request: {...body, ...capped, stream: false}}, signal)
      return Response.json(result)
    }
    catch(error) {
      signal.throwIfAborted()
      return Response.json({error: {message: errorMessage(error)}}, {status: 400})
    }
  }

  private async run(brief: string, model: string, delegatedDatasetScope: DelegatedDatasetScope, handle: AIDocumentToolHandler,
    previous: string[], pending: string[], history: AIConversationMessage[], autoMode: boolean): Promise<AssistantResult> {
    const summaries: string[] = []
    const notices: string[] = []
    const accepted = new Set(previous)
    const inspectionPrefix = "Verify: "
    const inspections = pending.filter(item => item.startsWith(inspectionPrefix)).map(item => item.slice(inspectionPrefix.length))
    const edits = pending.filter(item => !item.startsWith(inspectionPrefix))
    let titles: string[] = []
    let reviewIssues: string[] = []
    let verified = false
    const outstanding = () => {
      const planned = titles.filter(title => !accepted.has(title))
      // Check the completed document again after missing steps. Adding review descriptions
      // of those same steps to the edit queue can otherwise author the same content twice.
      return [...new Set([...(planned.length ? planned : reviewIssues), ...inspections.map(item => inspectionPrefix + item)])]
    }
    const canEdit = () => !this.exhausted && this.remaining > this.reserve
    const toolHandler: AIDocumentToolHandler = (call, options) => {
      this.recentTools.push(call.name)
      return handle(call, options)
    }
    await this.waitForReply({kind: "progress", id: randomUUID(), action: "planning"})
    this.signal.throwIfAborted()
    let creatingDocument = false
    let structured = false
    try {
      const task = JSON.parse(brief)
      structured = (task?.mode === "create" || task?.mode === "adapt") && typeof task.brief === "string" && Boolean(task.brief.trim())
      creatingDocument = structured && task.mode === "create" && (!task.layout || task.layout === "document")
    } catch { /* Older clients may send a plain-text brief. */ }
    const options: AICompletionOptions = {
      provider: {...createAIProvider("custom"), name: "Edumix", managed: "backend", inferenceUrl, datasetLookupUrl},
      model,
      effort: DEFAULT_AI_EFFORT,
      messages: [...history, {role: "user", content: brief}],
      signal: this.signal,
      fetch: this.fetch,
      toolHandler,
      providerQuirks: {streaming: false},
      delegatedDatasetScope,
      autoMode,
    }
    let blankDocument = false
    if(creatingDocument && !previous.length && !pending.length && Number.isFinite(this.remaining)) {
      const read = await toolHandler({id: randomUUID(), name: "read_current_document", arguments: {mode: "html", limit: 500}}, {signal: this.signal})
      const snapshot = read as {layout?: string, html?: string, truncated?: boolean} | null
      blankDocument = snapshot?.layout === "document" && !snapshot.truncated && typeof snapshot.html === "string" &&
        /^(?:\s|<p>(?:\s|<br\s*\/?>)*<\/p>)*$/i.test(snapshot.html)
    }
    options.assignment = Number.isFinite(this.remaining) || previous.length || pending.length ? {
      completed: previous, pending: previous.length || pending.length ? edits : undefined, blankDocument,
      ordinaryDocument: creatingDocument, inspections,
      canEdit, availableTokens: () => Math.max(0, this.remaining - this.reserve), widgetReferences: new Map<string, string>(),
    } : undefined
    const hooks: AIEditPlanHooks = {
      change: async (options, onPreview) => {
        this.allowReserve = false
        let summary: string | undefined
        await completeAIConversation({...options, toolHandler: async (call, toolOptions) => {
          const result = await toolHandler(call, toolOptions)
          if(call.name === "queue_document_change" && (result as {status?: string})?.status === "applied") {
            summary = String(call.arguments.summary)
            onPreview()
            return {...result as object, status: "queued"}
          }
          return result
        }})
        if(!summary) throw new Error("The assistant did not apply a document change for this todo.")
        summaries.push(summary)
        if(!options.finalCorrections) accepted.add(this.label)
        else {
          // The repair is saved. An interruption here must verify it, not append it again.
          for(const issue of reviewIssues) if(!inspections.includes(issue)) inspections.push(issue)
          reviewIssues = []
        }
        // The edit is committed. Wait for the caller to snapshot before the next todo.
        await this.waitForReply({kind: "progress", id: randomUUID(), action: "applied_change", step_label: this.label,
          summary, edited: true, completed_steps: [...accepted], pending_steps: outstanding()})
        return "accepted"
      },
      plan(all) { titles = all.slice(0, -1) },
      split(index, smaller) { titles.splice(index, 1, ...smaller) },
      reviewed(review) {
        // Unknowns require another inspection. Only a confirmed mismatch should become a resumed edit.
        reviewIssues = review.findings
        inspections.splice(0, inspections.length, ...review.unverified)
      },
      step: (index, state) => {
        this.allowReserve = index === titles.length
        this.label = this.allowReserve ? "Review" : titles[index]
        if(this.allowReserve) {
          if(state === "done") verified = true
          if(state === "failed" && !outstanding().length) inspections.push("Check the accepted resource against the original request")
        }
      },
      finish() {},
      notice: message => notices.push(message),
    }
    // Structured assignments and checkpoints already specify the editing work.
    const response = structured || previous.length || pending.length
      ? await runAIEditTurn(options, hooks) : await runAITurn(options, hooks)
    this.signal.throwIfAborted()
    if(response) return {summary: response.message, complete: response.kind === "answer", response_kind: response.kind,
      suggestions: response.suggestions, completed_steps: [], pending_steps: []}
    if(!accepted.size && !summaries.length) throw new Error("The assistant did not apply a document change.")
    const remaining = outstanding()
    return {summary: [...summaries, ...new Set(notices)].join(" ") || this.label,
      complete: verified && remaining.length === 0, response_kind: "edit", completed_steps: [...accepted], pending_steps: remaining}
  }
}
