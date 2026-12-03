import type {EditingAction} from "./domeditor-core"
import type {RecentFileHandle} from "./recent-documents"
import {isRecord} from "./widget-options"

type Execute = (action: Extract<EditingAction, {type: "prepareVersionSave" | "recordVersionSave"}>) => Promise<unknown>

/** Prepare authored HTML and its checkpoint together. Each destination commits
 * only after it has persisted that same snapshot. */
export async function prepareDocumentSave({execute, offline, currentFrameRevision, enableAccessibilityReview}: {
  execute: Execute, offline: boolean, currentFrameRevision: () => number, enableAccessibilityReview: () => void,
}) {
  const frameRevision = currentFrameRevision()
  const response = await execute({type: "prepareVersionSave", offline})
  if(!isRecord(response) || typeof response.source !== "string" || typeof response.checkpointId !== "string") {
    throw new TypeError("The editor returned an invalid save snapshot")
  }
  const {source, checkpointId} = response
  return {
    source,
    recordCheckpoint() {
      enableAccessibilityReview()
      if(frameRevision === currentFrameRevision()) return execute({type: "recordVersionSave", checkpointId})
    },
  }
}

export async function writeDocumentFile(handle: Pick<RecentFileHandle, "createWritable">, source: string) {
  const writable = await handle.createWritable()
  await writable.write(new Blob([source], {type: "text/html;charset=utf-8"}))
  await writable.close()
}
