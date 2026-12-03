import {describe, expect, it, vi} from "vitest"
import {prepareDocumentSave} from "./editor-document-save"

describe("document save snapshots", () => {
  it("records the prepared checkpoint when the destination finishes writing", async () => {
    const execute = vi.fn().mockResolvedValueOnce({source: "<p>Saved</p>", checkpointId: "saved-version"})
      .mockResolvedValueOnce({canUndo: true})
    const enableAccessibilityReview = vi.fn()
    const save = await prepareDocumentSave({execute, offline: true, currentFrameRevision: () => 1, enableAccessibilityReview})
    expect(save.source).toBe("<p>Saved</p>")
    expect(execute.mock.calls).toEqual([[{type: "prepareVersionSave", offline: true}]])
    expect(enableAccessibilityReview).not.toHaveBeenCalled()

    await expect(save.recordCheckpoint()).resolves.toEqual({canUndo: true})
    expect(execute).toHaveBeenLastCalledWith({type: "recordVersionSave", checkpointId: "saved-version"})
    expect(enableAccessibilityReview).toHaveBeenCalledOnce()
  })

  it("keeps a completed save from adding a checkpoint to a replacement frame", async () => {
    let revision = 1
    const execute = vi.fn().mockResolvedValue({source: "<p>Saved</p>", checkpointId: "saved-version"})
    const enableAccessibilityReview = vi.fn()
    const save = await prepareDocumentSave({execute, offline: false, currentFrameRevision: () => revision, enableAccessibilityReview})
    revision++

    expect(save.recordCheckpoint()).toBeUndefined()
    expect(execute).toHaveBeenCalledOnce()
    expect(enableAccessibilityReview).toHaveBeenCalledOnce()
  })
})
