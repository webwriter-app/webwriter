// PDF text for the evaluations: the editor's own extraction (src/pdf-text-core.ts) with pdf.js's Node
// build, where the browser would use a worker.
import {extractPdfText, pdfBytes, type PdfText} from "../../src/pdf-text-core"

let pdfjs: Promise<Parameters<typeof extractPdfText>[0]> | undefined

export function readPdfTextInNode(data: string): Promise<PdfText> {
  pdfjs ??= (async () => {
    // pdf.js needs Promise.withResolvers, which Node has from version 22 on.
    const promises = Promise as unknown as {withResolvers?: () => unknown}
    promises.withResolvers ??= () => {
      let resolve!: (value: unknown) => void, reject!: (reason?: unknown) => void
      const promise = new Promise((done, fail) => { resolve = done; reject = fail })
      return {promise, resolve, reject}
    }
    const library = await import("pdfjs-dist/legacy/build/pdf.mjs")
    // With its worker module loaded, pdf.js parses in this thread.
    ;(globalThis as {pdfjsWorker?: unknown}).pdfjsWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs")
    return library as Parameters<typeof extractPdfText>[0]
  })()
  return pdfjs.then(library => extractPdfText(library, pdfBytes(data)))
}
