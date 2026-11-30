import workerURL from "./pdf-text-worker.ts?worker&url"
import type {PdfText} from "./pdf-text-core"
import type {PdfTextRequest, PdfTextResponse} from "./pdf-text-worker"

/** Reads a PDF's text in a worker that exists only for this call, so pdf.js never loads with the editor. */
export function readPdfText(data: string, signal?: AbortSignal): Promise<PdfText> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(workerURL, import.meta.url), {type: "module"})
    const finish = (settle: () => void) => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      worker.terminate()
      settle()
    }
    const abort = () => finish(() => reject(signal?.reason ?? new DOMException("Reading the PDF was stopped", "AbortError")))
    const timer = setTimeout(() => finish(() => reject(new Error("Reading the PDF took longer than a minute"))), 60_000)
    signal?.addEventListener("abort", abort, {once: true})
    worker.onmessage = (event: MessageEvent<PdfTextResponse>) => event.data?.kind === "pdf-text" && finish(() => event.data.error
      ? reject(new Error(event.data.error))
      : resolve({text: event.data.text ?? "", pages: event.data.pages ?? 0}))
    worker.onerror = event => {
      event.preventDefault()
      finish(() => reject(new Error("The PDF reader could not start")))
    }
    worker.postMessage({id: 1, data} satisfies PdfTextRequest)
  })
}
