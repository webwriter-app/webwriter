import {randomUUID} from "node:crypto"
import {
  AI_TURN_MS,
  completeAIConversation,
  runAIEditTurn,
  type AIDocumentToolHandler,
} from "../ai-client"
import type {DelegatedDatasetScope} from "../ai-dataset"
import {createAIProvider, DEFAULT_AI_EFFORT} from "../ai-provider"

type AssistantEvent =
  | {kind: "model", id: string, request: Record<string, unknown>}
  | {kind: "lookup", id: string, tool: string, arguments: Record<string, unknown>}
  | {kind: "progress", id: string, action: string, summary?: string, edited?: boolean}
  | {kind: "done", summary: string}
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

/** Bridges one assistant turn to the authenticated caller that owns inference and dataset access. */
export class HeadlessAssistantTurn {
  private readonly controller = new AbortController()
  private readonly signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(AI_TURN_MS)])
  private exchange?: Exchange
  private nextEvent = deferred<AssistantEvent>()
  private readonly startEvent = this.nextEvent.promise

  constructor(brief: string, model: string, scope: DelegatedDatasetScope, toolHandler: AIDocumentToolHandler) {
    void this.run(brief, model, scope, toolHandler).then(
      summary => this.nextEvent.resolve({kind: "done", summary}),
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
      const result = await this.waitForReply({kind: "model", id, request: {...body, stream: false}}, signal)
      return Response.json(result)
    }
    catch(error) {
      signal.throwIfAborted()
      return Response.json({error: {message: errorMessage(error)}}, {status: 400})
    }
  }

  private async run(brief: string, model: string, delegatedDatasetScope: DelegatedDatasetScope, toolHandler: AIDocumentToolHandler) {
    const summaries: string[] = []
    const notices: string[] = []
    await this.waitForReply({kind: "progress", id: randomUUID(), action: "planning"})
    this.signal.throwIfAborted()
    await runAIEditTurn({
      provider: {...createAIProvider("custom"), name: "Edumix", managed: "backend", inferenceUrl, datasetLookupUrl},
      model,
      effort: DEFAULT_AI_EFFORT,
      messages: [{role: "user", content: brief}],
      signal: this.signal,
      fetch: this.fetch,
      toolHandler,
      providerQuirks: {streaming: false},
      delegatedDatasetScope,
    }, {
      change: async (options, onPreview) => {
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
        // The edit is committed. Wait for the caller to snapshot before the next todo.
        await this.waitForReply({kind: "progress", id: randomUUID(), action: "applied_change", summary, edited: true})
        return "accepted"
      },
      plan() {},
      split() {},
      step() {},
      finish() {},
      notice: message => notices.push(message),
    })
    this.signal.throwIfAborted()
    if(!summaries.length) throw new Error("The assistant did not apply a document change.")
    return [...summaries, ...new Set(notices)].join(" ")
  }
}
