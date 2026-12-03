import workerURL from "./math-handwriting-worker.ts?worker&url"
import type {Stroke} from "./math-handwriting-ocr"
import type {HandwritingRequest, HandwritingResponse} from "./math-handwriting-worker"
import {trackWorkerRequests} from "./worker-requests"

/** Created only while the handwriting tab is open. */
export class MathHandwritingRecognizer {
  private worker = new Worker(new URL(workerURL, import.meta.url), {type: "module"})
  private requests = trackWorkerRequests<string>(this.worker, 120_000, "Handwriting recognition timed out. Reopen the tab to retry.")

  constructor() {
    this.worker.onmessage = (event: MessageEvent<HandwritingResponse>) => {
      const data = event.data
      if(data) this.requests.reply(data.id, data.error ? new Error(data.error) : data.mathml ?? "")
    }
    this.worker.onerror = event => {
      event.preventDefault()
      this.dispose(new Error("Could not load handwriting recognition. Reopen the tab to retry."))
    }
    this.worker.onmessageerror = () => this.dispose(new Error("Could not read handwriting recognition results."))
  }

  load() { return this.request() }
  recognize(strokes: Stroke[]) { return this.request(strokes) }

  private request(strokes?: Stroke[]) {
    if(this.requests.stopped) return Promise.reject(new Error("Handwriting recognition closed"))
    return this.requests.request({strokes} satisfies Omit<HandwritingRequest, "id">)
  }

  dispose(error = new Error("Handwriting recognition closed")) {
    this.requests.stop(error)
  }
}
