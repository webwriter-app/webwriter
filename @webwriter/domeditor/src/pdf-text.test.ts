import {afterEach, expect, it, vi} from "vitest"
import {readPdfText} from "./pdf-text"

class PDFWorker {
  static current: PDFWorker | undefined
  onmessage: ((event: MessageEvent) => void) | null = null
  postMessage = vi.fn()
  terminate = vi.fn()

  constructor() { PDFWorker.current = this }

  reply(data: unknown) { this.onmessage?.(new MessageEvent("message", {data})) }
}

afterEach(() => {
  PDFWorker.current = undefined
  vi.unstubAllGlobals()
})

it("waits for its own PDF reply and then closes the worker", async () => {
  vi.stubGlobal("Worker", PDFWorker)
  const pending = readPdfText("pdf")
  const worker = PDFWorker.current!
  expect(worker.postMessage).toHaveBeenCalledWith({id: 1, data: "pdf"})
  worker.reply({kind: "ready"})
  worker.reply({kind: "pdf-text", id: 2, text: "stale", pages: 1})
  expect(worker.terminate).not.toHaveBeenCalled()
  worker.reply({kind: "pdf-text", id: 1, text: "read", pages: 1})
  await expect(pending).resolves.toEqual({text: "read", pages: 1})
  expect(worker.terminate).toHaveBeenCalledOnce()
})

it("rejects before starting a worker or closes a running worker when aborted", async () => {
  vi.stubGlobal("Worker", PDFWorker)
  const cancellation = new Error("Stopped")
  await expect(readPdfText("pdf", AbortSignal.abort(cancellation))).rejects.toBe(cancellation)
  expect(PDFWorker.current).toBeUndefined()

  const controller = new AbortController()
  const pending = readPdfText("pdf", controller.signal)
  controller.abort(cancellation)
  await expect(pending).rejects.toBe(cancellation)
  expect(PDFWorker.current!.terminate).toHaveBeenCalledOnce()
})

it("closes the worker if sending the request throws", async () => {
  const failure = new Error("Could not send")
  vi.stubGlobal("Worker", class extends PDFWorker {
    override postMessage = vi.fn(() => { throw failure })
  })
  await expect(readPdfText("pdf")).rejects.toBe(failure)
  expect(PDFWorker.current!.terminate).toHaveBeenCalledOnce()
})
