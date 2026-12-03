import {digestBlocks, heroPictures, type DocumentDigest, type HeroMedia, type MiniatureBlock} from "./document-miniature"

/** Media that answer slowly are left as they are rather than holding up the drawing. */
async function within<T>(promise: Promise<T>, milliseconds: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise.catch(() => undefined), new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), milliseconds)
    })])
  }
  finally { clearTimeout(timer) }
}

function canvas(width: number, height: number) {
  const element = document.createElement("canvas")
  element.width = width
  element.height = height
  return [element, element.getContext("2d", {willReadFrequently: true})] as const
}

/** Pixels of another site's media are readable only when it allows it, so those load with CORS or not at all. */
async function loadImage(src: string) {
  const image = new Image()
  if(!/^(data|blob):/.test(src)) image.crossOrigin = "anonymous"
  image.src = src
  await image.decode()
  return image
}

/** A screenshot of text is almost all light ground, with dark strokes and few tones in between.
 * Photographs, maps, and coloured diagrams have many such tones. */
export function looksLikeText(data: Uint8ClampedArray) {
  const pixels = data.length / 4
  let light = 0, between = 0
  for(let index = 0; index < data.length; index += 4) {
    const min = Math.min(data[index], data[index + 1], data[index + 2]), max = Math.max(data[index], data[index + 1], data[index + 2])
    if(data[index + 3] < 32 || min > 215) light++
    else if(max >= 110) between++
  }
  return light / pixels > .85 && between / pixels < .12
}

/** A picture's height per width, and whether it is a picture of text. */
async function readPicture(src: string) {
  const image = await loadImage(src)
  const ratio = image.naturalHeight / Math.max(1, image.naturalWidth)
  // Fine enough that strokes stay dark rather than blurring into grey.
  const [element, context] = canvas(160, Math.max(1, Math.min(320, Math.round(160 * ratio))))
  if(!context) return undefined
  context.drawImage(image, 0, 0, element.width, element.height)
  return {ratio, textual: looksLikeText(context.getImageData(0, 0, element.width, element.height).data)}
}

/** How much of a frame is one colour, from 0 to 1. Title cards, fades, and blank frames are mostly one
 * colour; footage, maps, and drawings spread over many. Frames with only a handful of colours count as flat. */
export function flatness(data: Uint8ClampedArray) {
  const counts = new Map<number, number>()
  for(let index = 0; index < data.length; index += 4) {
    const key = data[index] >> 5 << 6 | data[index + 1] >> 5 << 3 | data[index + 2] >> 5
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts.size < 16 ? 1 : Math.max(...counts.values()) / Math.max(1, data.length / 4)
}
/** Footage measures well under this; a title card on one colour well over it. */
const flatFrame = .45

/** A frame that shows the video's content. Videos often open on a title card or fade through one colour,
 * so frames further in are tried until one is not flat, within `patience`; a video that never shows more than
 * one colour gets no frame. */
async function videoFrame(src: string, signal: AbortSignal, patience = 2000) {
  const deadline = performance.now() + patience
  const video = document.createElement("video")
  video.muted = true
  video.preload = "auto"
  video.crossOrigin = "anonymous"
  const release = () => { video.removeAttribute("src"); video.load() }
  signal.addEventListener("abort", release, {once: true})
  try {
    const loaded = await within(new Promise<true>((resolve, reject) => {
      video.onloadeddata = () => resolve(true)
      video.onerror = reject
      video.src = src
    }), patience)
    if(!loaded || signal.aborted) return
    const duration = Number.isFinite(video.duration) ? video.duration : 0
    const times = [...new Set([Math.min(1, duration * .1), duration * .1, duration * .25, duration * .4].map(time => Math.round(time * 10) / 10))]
    const width = Math.min(640, video.videoWidth), height = Math.round(width * video.videoHeight / Math.max(1, video.videoWidth))
    const [element, context] = canvas(width, height), [probe, probing] = canvas(48, 27)
    if(!context || !probing) return undefined
    let best = Infinity
    for(const time of times) {
      const left = deadline - performance.now()
      if(left <= 0 || signal.aborted) break
      if(time > 0 && !await within(new Promise<true>(resolve => { video.onseeked = () => resolve(true); video.currentTime = time }), left)) break
      probing.drawImage(video, 0, 0, probe.width, probe.height)
      const value = flatness(probing.getImageData(0, 0, probe.width, probe.height).data)
      if(value >= best) continue
      best = value
      context.drawImage(video, 0, 0, width, height)
      if(value <= flatFrame) break
    }
    return best <= .6 ? element.toDataURL("image/webp", .8) : undefined
  }
  finally {
    signal.removeEventListener("abort", release)
    release()
  }
}

/** The recording's loudness over time, as bars on the document's accent colour, shaped like the hero. */
export function drawWaveform(peaks: number[], accent: string) {
  const [element, context] = canvas(810, 240)
  if(!context) return ""
  context.fillStyle = accent
  context.fillRect(0, 0, element.width, element.height)
  context.fillStyle = "rgba(255, 255, 255, .85)"
  const loudest = Math.max(...peaks, 1e-6), step = element.width / peaks.length
  peaks.forEach((peak, index) => {
    const height = Math.max(4, peak / loudest * element.height * .7)
    context.beginPath()
    context.roundRect(index * step + step * .2, (element.height - height) / 2, step * .6, height, step * .3)
    context.fill()
  })
  return element.toDataURL("image/webp", .85)
}

async function waveform(src: string, accent: string, signal: AbortSignal) {
  const response = await fetch(src, {signal})
  if(!response.ok || Number(response.headers.get("content-length")) > 30_000_000) return undefined
  const audio = await new OfflineAudioContext(1, 1, 44_100).decodeAudioData(await response.arrayBuffer())
  const samples = audio.getChannelData(0), bars = 72, size = Math.max(1, Math.floor(samples.length / bars))
  const peaks = Array.from({length: bars}, (_, bar) => {
    let peak = 0
    for(let index = bar * size; index < Math.min(samples.length, (bar + 1) * size); index += 16) peak = Math.max(peak, Math.abs(samples[index]))
    return peak
  })
  return drawWaveform(peaks, accent)
}

const wikimediaFile = /^https?:\/\/(commons\.wikimedia\.org|[a-z-]+\.wikipedia\.org)\/wiki\/Special:(?:FilePath|Redirect\/file)\/([^?#]+)(?:\?([^#]*))?$/i

/** Wikimedia's `Special:FilePath` links redirect without allowing other sites to read the picture, so a
 * capture could not copy it. Wikimedia's API names each file's address on upload.wikimedia.org, which allows it. */
export async function wikimediaAddresses(sources: Iterable<string>, signal?: AbortSignal) {
  const addresses = new Map<string, string>(), groups = new Map<string, {source: string, title: string}[]>()
  for(const source of new Set(sources)) {
    const match = source.match(wikimediaFile)
    if(!match) continue
    let name: string
    try { name = decodeURIComponent(match[2]).replace(/_/g, " ") }
    catch { continue }
    const width = Math.min(1600, Number(new URLSearchParams(match[3] ?? "").get("width")) || 800)
    const key = `${match[1].toLowerCase()} ${width}`
    groups.set(key, [...groups.get(key) ?? [], {source, title: `File:${name}`}])
  }
  await Promise.all([...groups].flatMap(([key, files]) => {
    const [host, width] = key.split(" ")
    return Array.from({length: Math.ceil(files.length / 50)}, async (_, part) => {
      const batch = files.slice(part * 50, part * 50 + 50)
      const query = new URLSearchParams({action: "query", format: "json", formatversion: "2", origin: "*", prop: "imageinfo", iiprop: "url", iiurlwidth: width, titles: batch.map(file => file.title).join("|")})
      const response = await fetch(`https://${host}/w/api.php?${query}`, {signal})
      if(!response.ok) return
      const result = (await response.json())?.query as {normalized?: {from: string, to: string}[], pages?: {title: string, imageinfo?: {thumburl?: string, url?: string}[]}[]} | undefined
      const normalized = new Map(result?.normalized?.map(({from, to}) => [from, to]))
      const found = new Map(result?.pages?.map(page => [page.title, page.imageinfo?.[0]?.thumburl ?? page.imageinfo?.[0]?.url]))
      for(const file of batch) {
        const address = found.get(normalized.get(file.title) ?? file.title)
        if(!address?.startsWith("https://upload.wikimedia.org/")) continue
        const url = new URL(address)
        for(const name of [...url.searchParams.keys()]) if(name.startsWith("utm_")) url.searchParams.delete(name)
        addresses.set(file.source, url.href)
      }
    })
  }))
  return addresses
}

/** Stands in for a picture whose site does not let a capture copy it, instead of snapdom's labelled box. */
export const missingPicture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"><rect width="4" height="3" fill="#e4e9ef"/></svg>')}`

/** What snapdom draws for a picture it could not copy: the same Wikimedia file from its copyable address,
 * as in a widget that links one through `Special:FilePath`, or else a quiet tile. */
export async function pictureFallback({src}: {src?: string}, signal?: AbortSignal) {
  return (src && (await within(wikimediaAddresses([src], signal), 1200))?.get(src)) || missingPicture
}

/** Points the digest's pictures at addresses a capture may copy from. */
async function readableSources(digest: DocumentDigest, signal: AbortSignal) {
  const pictures = [...digest.media, ...digestBlocks(digest)] as {src?: string, poster?: string}[]
  const sources = pictures.flatMap(picture => [picture.src, picture.poster]).filter((source): source is string => Boolean(source))
  const addresses = await within(wikimediaAddresses(sources, signal), 1000)
  if(signal.aborted || !addresses?.size) return
  for(const picture of pictures) {
    if(picture.src && addresses.has(picture.src)) picture.src = addresses.get(picture.src)!
    if(picture.poster && addresses.has(picture.poster)) picture.poster = addresses.get(picture.poster)!
  }
}

/** Reads what the hero needs from the document's media: which images are pictures of text or cannot be
 * copied at all, a frame of each video without a poster, and, when no picture remains, the waveform of a recording. */
export async function describeMedia(digest: DocumentDigest, signal: AbortSignal) {
  await readableSources(digest, signal)
  if(signal.aborted) return
  const of = <K extends HeroMedia["kind"]>(kind: K) => digest.media.filter((media): media is Extract<HeroMedia, {kind: K}> => media.kind === kind)
  await Promise.all([
    ...of("image").slice(0, 12).map(async media => {
      const value = await within(readPicture(media.src).catch(() => "blocked" as const), 1200)
      if(value === "blocked") media.blocked = true
      else if(value) media.textual = value.textual
    }),
    ...of("video").filter(media => !media.poster).slice(0, 3).map(async media => { media.frame = await within(videoFrame(media.src, signal), 2100) }),
  ])
  if(signal.aborted) return
  const sounds = of("audio")
  const needed = sounds.filter(media => media.important).length ? sounds.filter(media => media.important) : heroPictures(digest).length ? [] : sounds.slice(0, 1)
  await Promise.all(needed.slice(0, 3).map(async media => { media.waveform = await within(waveform(media.src, digest.accent, signal), 1400) }))
}

/** Without media, the top of a miniature may show widgets. A snapshot that is mostly text, like a form or a
 * table, or a thin strip, like a score bar, does not read as a picture there. */
export async function describeWidgetSnapshots(digest: DocumentDigest, signal: AbortSignal) {
  const drawn = digestBlocks(digest).filter((block): block is Extract<MiniatureBlock, {kind: "widget"}> & {snapshot: string} => block.kind === "widget" && Boolean(block.snapshot) && block.textual === undefined)
  await Promise.all(drawn.slice(0, 4).map(async block => { const value = await within(readPicture(block.snapshot), 500); if(value && !signal.aborted) Object.assign(block, value) }))
}
