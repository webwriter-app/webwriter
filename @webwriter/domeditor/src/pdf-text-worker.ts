// Reads a PDF's text off the main thread. pdf.js loads only with this worker, which starts only when
// a PDF goes to a provider that cannot read PDFs (see pdf-text.ts).
import * as pdfjs from "pdfjs-dist"
import * as pdfWorker from "pdfjs-dist/build/pdf.worker.mjs"
import {extractPdfText, pdfBytes} from "./pdf-text-core"

// With its worker module already loaded, pdf.js parses in this thread instead of starting another worker.
;(globalThis as {pdfjsWorker?: unknown}).pdfjsWorker = pdfWorker

export type PdfTextRequest = {id: number, data: string}
/** pdf.js's own handler also talks on this worker's port (it announces "ready"), so replies say they are ours. */
export type PdfTextResponse = {kind: "pdf-text", id: number, text?: string, pages?: number, error?: string}

// The worker's own scope, typed here: the webworker library would clash with the DOM library of the editor's files.
const scope = self as unknown as {onmessage: ((event: MessageEvent<PdfTextRequest>) => void) | null, postMessage(message: PdfTextResponse): void}

scope.onmessage = async event => {
  if(!event.data || typeof event.data.data !== "string") return
  const {id, data} = event.data
  try {
    const result = await extractPdfText(pdfjs, pdfBytes(data))
    scope.postMessage({kind: "pdf-text", id, ...result})
  }
  catch(error) {
    scope.postMessage({kind: "pdf-text", id, error: error instanceof Error ? error.message : String(error)})
  }
}
