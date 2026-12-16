import metadata from "./assets/font-previews/metadata.json"

// Import URLs, not image bytes: Vite fingerprints each chunk for cache invalidation.
const chunks: Record<string, string> = import.meta.env.MODE === "reader" ? {} : import.meta.glob<string>("./assets/font-previews/chunk-*.webp", {eager: true, query: "?url", import: "default"})
const families = new Map(metadata.families.map((family, index) => [family, index]))
const preloaded = new WeakMap<Document, HTMLImageElement>()

/** Warm just the first sprite as soon as the full picker is available. */
export function preloadFirstFontPreview(document: Document) {
  if(preloaded.has(document)) return
  const image = document.createElement("img")
  image.fetchPriority = "low"
  image.src = chunks["./assets/font-previews/chunk-0.webp"]
  preloaded.set(document, image)
  void image.decode?.().catch(() => { /* The menu still loads the sprite and has a text fallback. */ })
}

/** Coordinates belong to the catalog family, independent of search order. */
export function fontPreview(family: string) {
  const index = families.get(family)
  if(index === undefined) return
  const chunk = Math.floor(index / metadata.chunkSize)
  const url = chunks[`./assets/font-previews/chunk-${chunk}.webp`]
  if(!url) return
  return {url, firstChunk: chunk === 0, width: metadata.width / 2, height: metadata.rowHeight / 2,
    offset: index % metadata.chunkSize * metadata.rowHeight / 2}
}
