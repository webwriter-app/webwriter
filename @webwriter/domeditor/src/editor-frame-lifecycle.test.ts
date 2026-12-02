import {expect, it, vi} from "vitest"
import {EditorFrameLifecycle} from "./editor-frame-lifecycle"

it("releases a frame request when posting throws and preserves the error", async () => {
  vi.useFakeTimers()
  try {
    const frame = new EditorFrameLifecycle()
    const error = new DOMException("Could not send request", "DataCloneError")
    const response = frame.request("frame-1", () => { throw error }, 15_000)
    await expect(response).rejects.toBe(error)
    expect(vi.getTimerCount()).toBe(0)
  }
  finally { vi.useRealTimers() }
})
