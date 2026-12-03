import galleryPreviewEntryURL from "virtual:app-entry/gallery-preview-entry"
import {editorFrameShellURL} from "./editor-frame-lifecycle"
import {previewFrameHTML, type PreviewFrameOptions} from "./frame-document"
import {editorFrameOrigin} from "./frame-origins"

export type GalleryPreviewFrame = {url: string, nonce: string, html: string}

export function prepareGalleryPreviewFrame(source: Document, revision: number, nonce: string,
  options: Pick<PreviewFrameOptions, "packages" | "importMap">, params: URLSearchParams): GalleryPreviewFrame {
  const frameOrigin = editorFrameOrigin()
  const base = new URL(import.meta.env.BASE_URL, `${frameOrigin}/`)
  const entry = new URL(galleryPreviewEntryURL, base)
  params.forEach((value, name) => entry.searchParams.set(name, value))
  return {
    url: editorFrameShellURL("preview", revision, nonce, false),
    nonce,
    html: previewFrameHTML(source, {...options, bridgeNonce: nonce, hostOrigin: location.origin, frameOrigin,
      entryURL: entry.href, executeScripts: true}),
  }
}

export function isGalleryPreviewMessage(event: MessageEvent, frame: GalleryPreviewFrame, frameWindow?: Window | null) {
  return event.source === frameWindow && event.origin === new URL(frame.url).origin && event.data?.bridgeNonce === frame.nonce
}

export function sendGalleryPreviewDocument(event: MessageEvent, frame: GalleryPreviewFrame, revision: number,
  send: (message: {type: "webwriter-frame-document", html: string}) => void) {
  if(event.data.type !== "webwriter-frame-shell-ready" || event.data.kind !== "preview"
    || event.data.revision !== String(revision) || !frame.html) return false
  send({type: "webwriter-frame-document", html: frame.html})
  frame.html = ""
  return true
}
