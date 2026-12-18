import {defineMessages, languageOf, loadMessages} from "../../messages.js"
import catalogs from "./catalogs.js"

/** Texts that several modules speak. */
export type SharedMessages = {
  /** Spoken when an interaction ends without a change. */
  cancelled: string
  /** Spoken when a running interaction is cancelled because the reader may no longer do it. */
  notAllowed: string
  /** The file size limit, including its unit. */
  fileTooLarge: (size: string) => string
}

/** The shared messages with their catalogs. A module adds them to its own table or reads them through `Messages`. */
export const sharedMessages = defineMessages<SharedMessages>(
  {
    fileTooLarge: size => `The file is too large. The maximum size is ${size}.`,
    cancelled: "Cancelled.",
    notAllowed: "Cancelled. This is no longer allowed here.",
  },
  catalogs,
)

/**
 * Reject an oversized file before reading any bytes. Await this in an import
 * action before parsing its data. Only an error needs a language catalog.
 * Use a larger limit for embedded media and still check the decoded data.
 */
export async function checkFileSize(host: Element, file: Blob, limitMiB = 1): Promise<void> {
  if(!Number.isFinite(limitMiB) || limitMiB <= 0) throw new RangeError("Invalid file size limit")
  if(file.size <= limitMiB * 1024 * 1024) return
  const messages = await loadMessages(sharedMessages, languageOf(host)).catch(() => sharedMessages.defaults)
  throw new Error(messages.fileTooLarge(`${limitMiB} MiB`))
}
