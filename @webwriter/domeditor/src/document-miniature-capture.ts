import {render} from "lit"
import type {LoadSnapdom} from "./canvas-viewer.js"
import {digestBlocks, digestDocument, documentMiniature, documentMiniatureStyles, fitFormulas, heroPictures, miniatureCardSize} from "./document-miniature"
import {describeMedia, describeWidgetSnapshots, missingPicture, pictureFallback} from "./document-miniature-media"
import {attachWidgetSnapshots, findWidget, miniatureWidgets, snapshotReaderCopies} from "./document-miniature-widgets"

function mediaURL(source: string, baseURL: string) {
  try {
    const url = new URL(source, baseURL)
    if(/^(?:https?:|blob:)$/.test(url.protocol) || /^data:(?:image|video|audio)\//i.test(url.href)) return url.href
  }
  catch { /* An invalid source has no picture to capture. */ }
}

/** Draw the saved document in the editor's shadow appendix, including reader copies of its widgets. */
export async function captureDocumentMiniature(source: Document, baseURL: string, loadSnapdom: LoadSnapdom,
  addAppendix: (element: HTMLElement) => void, signal: AbortSignal) {
  signal.throwIfAborted()
  const digest = digestDocument(source)
  if(!digest.units.some(unit => unit.blocks.length || unit.cards?.length || unit.shape)) return

  digest.media = digest.media.filter(media => {
    const url = mediaURL(media.src, baseURL)
    if(!url) return false
    media.src = url
    if(media.kind === "video" && media.poster) media.poster = mediaURL(media.poster, baseURL)
    return true
  })
  for(const block of digestBlocks(digest)) {
    if(block.kind === "image") block.src = mediaURL(block.src, baseURL) ?? missingPicture
    if(block.kind === "media" && block.poster) block.poster = mediaURL(block.poster, baseURL)
  }

  const snapdom = await loadSnapdom()
  signal.throwIfAborted()
  const container = document.createElement("div")
  container.inert = true
  container.setAttribute("aria-hidden", "true")
  container.style.cssText = "position: fixed; inset: 0 auto auto 0; opacity: 0; z-index: -1; pointer-events: none; contain: layout style"
  const remove = () => container.remove()
  signal.addEventListener("abort", remove, {once: true})
  try {
    addAppendix(container)
    if(!container.isConnected) return
    const root = container.attachShadow({mode: "open"})
    const widgets = miniatureWidgets(digest, 4)
    const [snapshots] = await Promise.all([
      snapshotReaderCopies(widgets.flatMap(({key}) => {
        const element = findWidget(source, key)
        const live = findWidget(document, key)
        return element && live?.localName === element.localName && live.offsetWidth >= 8
          ? [{key, element, width: live.offsetWidth}]
          : []
      }), root, snapdom, signal),
      describeMedia(digest, signal),
    ])
    signal.throwIfAborted()
    attachWidgetSnapshots(digest, snapshots)
    if(!heroPictures(digest).length) await describeWidgetSnapshots(digest, signal)
    signal.throwIfAborted()

    const sheet = documentMiniatureStyles.styleSheet
    if(sheet) root.adoptedStyleSheets = [sheet]
    else root.append(Object.assign(document.createElement("style"), {textContent: documentMiniatureStyles.cssText}))
    const slot = document.createElement("div")
    root.append(slot)
    render(documentMiniature(digest), slot)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        Promise.all([document.fonts?.ready, ...Array.from(slot.querySelectorAll("img"), image => image.decode().catch(() => undefined))]),
        new Promise(resolve => { timer = setTimeout(resolve, 600) }),
      ])
    }
    finally { clearTimeout(timer) }
    signal.throwIfAborted()
    fitFormulas(slot)
    const target = slot.firstElementChild
    if(!(target instanceof HTMLElement)) return
    const image = await snapdom(target, {
      dpr: miniatureCardSize.dpr, fast: false, embedFonts: false,
      fallbackURL: options => pictureFallback(options, signal),
    }).then(result => result.toWebp({quality: .82, dpr: miniatureCardSize.dpr}))
    signal.throwIfAborted()
    if(container.isConnected) return image.src
  }
  finally {
    signal.removeEventListener("abort", remove)
    remove()
  }
}
