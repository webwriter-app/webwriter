import workerURL from "./pdf-text-worker.ts?worker&url"
import type {PdfText} from "./pdf-text-core"
import type {PdfTextRequest, PdfTextResponse} from "./pdf-text-worker"
import {trackWorkerRequests} from "./worker-requests"

/** Reads a PDF's text in a worker that exists only for this call, so pdf.js never loads with the editor. */
export async function readPdfText(data: string, signal?: AbortSignal): Promise<PdfText> {
  const abortReason = () => signal?.reason ?? new DOMException("Reading the PDF was stopped", "AbortError")
  if(signal?.aborted) throw abortReason()
  const worker = new Worker(new URL(workerURL, import.meta.url), {type: "module"})
  const requests = trackWorkerRequests<PdfText>(worker, 60_000, "Reading the PDF took longer than a minute",
    () => signal?.removeEventListener("abort", abort))
  const abort = () => requests.stop(abortReason())
  signal?.addEventListener("abort", abort, {once: true})
  worker.onmessage = (event: MessageEvent<PdfTextResponse>) => {
    const data = event.data
    if(data?.kind === "pdf-text") requests.reply(data.id, data.error
      ? new Error(data.error) : {text: data.text ?? "", pages: data.pages ?? 0})
  }
  worker.onerror = event => {
    event.preventDefault()
    requests.stop(new Error("The PDF reader could not start"))
  }
  worker.onmessageerror = () => requests.stop(new Error("The PDF reader returned an unreadable result"))
  try { return await requests.request({data} satisfies Omit<PdfTextRequest, "id">) }
  finally { requests.stop(new Error("The PDF reader was closed")) }
}
