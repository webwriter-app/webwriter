// The evaluation cases in evals/cases: their format, the defaults a case gives its requests, and
// the files they attach. evals/README.md describes the format for authors.
import {readFile} from "node:fs/promises"
import {extname, join} from "node:path"
import type {AIAttachment} from "../../src/ai-client"
import {aiStockPrompts} from "../../src/components/ribbon-menu-config"

/** An earlier turn of a conversation: the teacher's message and what they did with the proposal. */
export type EvalTurn = {request: string, decision?: "accept" | "reject", attachments?: string[], expectResponse?: "ask" | "answer" | "reply"}

/** What a request or its whole case can set; a request's own value wins. */
type Setup = {
  /** Body HTML to start from, attributes of the body (such as class="ww-slides"), and HTML for the head (such as a layout's style). */
  document?: string
  body?: Record<string, string>
  head?: string
  /** The document's language. */
  locale?: string
  /** Selectors whose elements must come out exactly as they went in, checked against the document before the graded turn; and whether its comments must stay. */
  preserve?: string[]
  preserveComments?: boolean
  /** The request restyles the document, such as a design suggestion: preserved elements may change their inline style. */
  restyle?: boolean
  /** true: every address (src, href, url()) must come from the start document, an attachment or a media search; "media": only image, audio, video and embed addresses; a list adds allowed addresses. */
  addresses?: boolean | "media" | string[]
  /** Selectors that must not match more elements afterwards than before. */
  forbid?: string[]
  /** Check images, headings, tables, links and text contrast. */
  accessibility?: boolean
  /** Widget package folders installed in the document, and folders offered in the catalog, which the assistant may install. */
  folders?: string[]
  catalog?: string[]
}

export type EvalRequest = Setup & {
  id: string
  split: "dev" | "holdout"
  /** The teacher's message, or the label of a stock prompt of the AI chat. */
  request?: string
  stockPrompt?: string
  /** Turns before this request, in order. */
  turns?: EvalTurn[]
  /** The text to select before the request: a selector, and optionally a phrase inside it. */
  selection?: {selector: string, text?: string}
  /** Files in evals/cases/files sent with the request. */
  attachments?: string[]
  /** "no-change": a turn that must leave the document as it is, such as an explanation. */
  expect?: "change" | "no-change"
  expectations: string[]
}

export type EvalCase = Setup & {
  package: string
  /** The widget package folder installed for the case when `folders` is not given (default: the case name). */
  folder?: string
  requests: EvalRequest[]
}

export type ResolvedRequest = Omit<EvalRequest, "request" | "stockPrompt"> & Required<Pick<Setup, "preserve" | "forbid">> & {
  request: string
  folders: string[]
  catalog: string[]
}

/** A request with its case's defaults and the text of its stock prompt. */
export function resolveRequest(evalCase: EvalCase, name: string, request: EvalRequest): ResolvedRequest {
  const stock = request.stockPrompt === undefined ? undefined : aiStockPrompts.find(prompt => prompt.label === request.stockPrompt)
  if(request.stockPrompt !== undefined && !stock) throw new Error(`${name} ${request.id}: no stock prompt is labelled ${JSON.stringify(request.stockPrompt)}`)
  const text = stock?.prompt ?? request.request
  if(!text) throw new Error(`${name} ${request.id}: give a request or a stockPrompt`)
  const {stockPrompt: _stockPrompt, ...rest} = request
  return {
    document: evalCase.document, body: evalCase.body, head: evalCase.head, locale: evalCase.locale, addresses: evalCase.addresses,
    accessibility: evalCase.accessibility, preserveComments: evalCase.preserveComments,
    ...rest,
    preserve: [...evalCase.preserve ?? [], ...request.preserve ?? []],
    forbid: [...evalCase.forbid ?? [], ...request.forbid ?? []],
    request: text,
    folders: request.folders ?? evalCase.folders ?? [evalCase.folder ?? name],
    catalog: request.catalog ?? evalCase.catalog ?? [],
  }
}

const mimeTypes: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".json": "application/json", ".html": "text/html",
}

/** A file of evals/cases/files as the AI chat attaches it: images and other files as data URLs, text as text. */
export async function loadAttachment(name: string): Promise<AIAttachment> {
  const bytes = await readFile(join("evals/cases/files", name))
  const mimeType = mimeTypes[extname(name).toLowerCase()] ?? "application/octet-stream"
  const kind = mimeType.startsWith("image/") ? "image" : mimeType.startsWith("text/") || mimeType === "application/json" ? "text" : "file"
  const data = kind === "text" ? bytes.toString("utf8") : `data:${mimeType};base64,${bytes.toString("base64")}`
  return {id: name, name, mimeType, size: bytes.length, kind, data}
}
