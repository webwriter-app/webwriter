/**
 * Search for openly licensed media: images and audio from Openverse
 * (api.openverse.org), video from Wikimedia Commons, which Openverse does not
 * cover. Both are public APIs that need no key; the application window and the
 * AI tool call them directly. Results carry what crediting them needs, mapped
 * onto WebWriter's attribution attributes (attribution.js).
 */
import {attributionAttributes} from "./attribution.js"

export const mediaSearchKinds = ["image", "audio", "video"] as const
export type MediaSearchKind = typeof mediaSearchKinds[number]
/** "modify": free to adapt; "public-domain": no conditions. */
export const mediaSearchLicenses = ["any", "modify", "public-domain"] as const
export type MediaSearchLicense = typeof mediaSearchLicenses[number]

export type MediaSearchResult = {
  id: string
  kind: MediaSearchKind
  title: string
  /** The media file, ready for src. */
  url: string
  thumbnail?: string
  width?: number
  height?: number
  /** Seconds. */
  duration?: number
  creator?: string
  creatorUrl?: string
  /** A license code such as CC-BY-SA-4.0, or its name where it has none. */
  license: string
  licenseUrl?: string
  /** The page that describes the work at its source. */
  sourceUrl: string
  provider: "Openverse" | "Wikimedia Commons"
  /** A credit line: “Title” by Creator, License. */
  attribution: string
}

export type MediaSearchPage = {results: MediaSearchResult[], page: number, hasNext: boolean, total?: number}

export type MediaSearchQuery = {query: string, kind: MediaSearchKind, page?: number, license?: MediaSearchLicense}

export const mediaSearchPageSize = 20
const textLimit = 300

const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value)
const text = (value: unknown, limit = textLimit) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, limit) : ""
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
/** An http(s) address without tracking parameters, or undefined. */
const address = (value: unknown) => {
  if(typeof value !== "string") return undefined
  try {
    const url = new URL(value.startsWith("//") ? `https:${value}` : value)
    if(url.protocol !== "https:" && url.protocol !== "http:") return undefined
    for(const name of [...url.searchParams.keys()]) if(name.startsWith("utm_")) url.searchParams.delete(name)
    return url.href
  }
  catch { return undefined }
}

/** Openverse's license and version as a license code: by-sa 2.0 → CC-BY-SA-2.0. */
export function openverseLicense(license: string, version?: string) {
  const name = license.toLowerCase()
  if(name === "cc0") return "CC0-1.0"
  if(name === "pdm") return "Public Domain Mark 1.0"
  if(/^(by|by-sa|by-nd|by-nc|by-nc-sa|by-nc-nd)$/.test(name)) return `CC-${name.toUpperCase()}${version ? `-${version}` : ""}`
  return `CC ${license}${version ? ` ${version}` : ""}`
}

/** A Commons license name as a license code where it is a Creative Commons one: CC BY-SA 4.0 → CC-BY-SA-4.0. */
export function commonsLicense(name: string) {
  const cc = /^CC (BY(?:-NC)?(?:-SA|-ND)?) (\d\.\d)$/i.exec(name.trim())
  if(cc) return `CC-${cc[1].toUpperCase()}-${cc[2]}`
  if(/^CC0( 1\.0)?$/i.test(name.trim())) return "CC0-1.0"
  return name.trim()
}

const creditLine = (title: string, creator: string | undefined, license: string) =>
  `“${title}”${creator ? ` by ${creator}` : ""}, ${license}`

/** The text of a snippet of HTML, such as Commons' artist field. */
function plainText(html: string) {
  if(typeof DOMParser === "function") return text(new DOMParser().parseFromString(html, "text/html").body.textContent)
  return text(html.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#0?39;/g, "'"))
}

function openverseResult(kind: "image" | "audio", value: unknown): MediaSearchResult | null {
  if(!isRecord(value)) return null
  const url = address(value.url), sourceUrl = address(value.foreign_landing_url) ?? url
  const id = text(value.id, 100)
  if(!url || !sourceUrl || !id) return null
  const title = text(value.title) || "Untitled"
  const creator = text(value.creator) || undefined
  const license = openverseLicense(text(value.license, 40), text(value.license_version, 10) || undefined)
  const duration = number(value.duration)
  return {
    id: `openverse:${id}`, kind, title, url, thumbnail: address(value.thumbnail),
    width: number(value.width), height: number(value.height), ...duration !== undefined ? {duration: duration / 1000} : {},
    creator, creatorUrl: address(value.creator_url), license, licenseUrl: address(value.license_url), sourceUrl,
    provider: "Openverse", attribution: creditLine(title, creator, license),
  }
}

/** The best file a browser plays: a WebM transcode of moderate size, else the original if it is WebM or MP4. */
function commonsVideoFile(info: Record<string, unknown>, derivatives: unknown) {
  const files = Array.isArray(derivatives) ? derivatives.filter(isRecord) : []
  const webm = files.filter(file => /^video\/webm/.test(text(file.type)) && address(file.src))
  const preferred = webm.find(file => /\.(480|720)p\.vp9\.webm$/.test(text(file.src, 2000))) ?? webm.find(file => /\.360p\./.test(text(file.src, 2000))) ?? webm[0]
  if(preferred) return address(preferred.src)
  return /^video\/(webm|mp4)$/.test(text(info.mime)) ? address(info.url) : undefined
}

function commonsResult(value: unknown): MediaSearchResult | null {
  if(!isRecord(value) || !Array.isArray(value.imageinfo) || !isRecord(value.imageinfo[0])) return null
  const info = value.imageinfo[0]
  const meta = isRecord(info.extmetadata) ? info.extmetadata : {}
  const field = (name: string) => isRecord(meta[name]) ? text((meta[name] as {value?: unknown}).value, 2000) : ""
  const videoinfo = Array.isArray(value.videoinfo) && isRecord(value.videoinfo[0]) ? value.videoinfo[0] : {}
  const url = commonsVideoFile(info, (videoinfo as {derivatives?: unknown}).derivatives)
  const sourceUrl = address(info.descriptionurl)
  if(!url || !sourceUrl) return null
  const title = text(field("ObjectName")) || text(value.title).replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "") || "Untitled"
  const artist = field("Artist")
  const creator = artist ? plainText(artist) || undefined : undefined
  const creatorUrl = address(/href="([^"]+)"/.exec(artist)?.[1]?.replace(/&amp;/g, "&"))
  const license = commonsLicense(field("LicenseShortName") || "See source page")
  return {
    id: `commons:${number(value.pageid) ?? title}`, kind: "video", title, url, thumbnail: address(info.thumburl),
    width: number(info.width), height: number(info.height), duration: number(info.duration),
    creator, creatorUrl, license, licenseUrl: address(field("LicenseUrl")), sourceUrl,
    provider: "Wikimedia Commons", attribution: creditLine(title, creator, license),
  }
}

async function getJSON(url: string, fetchImplementation: typeof globalThis.fetch, signal?: AbortSignal) {
  const response = await fetchImplementation.call(globalThis, url, {headers: {Accept: "application/json"}, signal})
  if(response.status === 429) throw new Error("The media search is busy right now (too many searches from this network). Try again in a minute.")
  if(!response.ok) throw new Error(`The media search failed (${response.status}).`)
  return await response.json() as unknown
}

/** One page of openly licensed media for a query. */
export async function searchMedia({query, kind, page = 1, license = "any"}: MediaSearchQuery, fetchImplementation = globalThis.fetch, signal?: AbortSignal): Promise<MediaSearchPage> {
  const terms = query.trim().slice(0, 200)
  if(!terms) throw new TypeError("Enter what to search for")
  if(!mediaSearchKinds.includes(kind)) throw new TypeError("Search for images, audio or video")
  if(!mediaSearchLicenses.includes(license)) throw new TypeError("Unknown license filter")
  if(!Number.isSafeInteger(page) || page < 1 || page > 50) throw new TypeError("Choose a page from 1 to 50")
  if(kind === "video") {
    const params = new URLSearchParams({
      action: "query", format: "json", formatversion: "2", origin: "*", generator: "search",
      gsrsearch: `filetype:video ${terms}`,
      gsrnamespace: "6", gsrlimit: String(mediaSearchPageSize), gsroffset: String((page - 1) * mediaSearchPageSize),
      prop: "imageinfo|videoinfo", iiprop: "url|mime|size|extmetadata", iiurlwidth: "320", viprop: "derivatives",
      iiextmetadatafilter: "Artist|LicenseShortName|LicenseUrl|ObjectName",
    })
    const value = await getJSON(`https://commons.wikimedia.org/w/api.php?${params}`, fetchImplementation, signal)
    const pages = isRecord(value) && isRecord(value.query) && Array.isArray(value.query.pages) ? value.query.pages : []
    const ordered = [...pages].sort((left, right) => (number((left as {index?: unknown}).index) ?? 0) - (number((right as {index?: unknown}).index) ?? 0))
    // Commons accepts only licenses that allow adapting; public domain is filtered from what it returns.
    const results = ordered.map(commonsResult).filter((result): result is MediaSearchResult => Boolean(result))
      .filter(result => license !== "public-domain" || /^(CC0|public domain|PD)/i.test(result.license))
    return {results, page, hasNext: isRecord(value) && isRecord(value.continue)}
  }
  const params = new URLSearchParams({q: terms, page: String(page), page_size: String(mediaSearchPageSize)})
  if(license === "modify") params.set("license_type", "modification")
  if(license === "public-domain") params.set("license", "cc0,pdm")
  const value = await getJSON(`https://api.openverse.org/v1/${kind === "image" ? "images" : "audio"}/?${params}`, fetchImplementation, signal)
  const results = isRecord(value) && Array.isArray(value.results) ? value.results : []
  const pageCount = isRecord(value) ? number(value.page_count) ?? 0 : 0
  return {results: results.map(item => openverseResult(kind, item)).filter((result): result is MediaSearchResult => Boolean(result)), page,
    hasNext: page < pageCount, total: isRecord(value) ? number(value.result_count) : undefined}
}

/** Whether a value is a search result as this module makes them; checks what crosses into the editor frame. */
export function isMediaSearchResult(value: unknown): value is MediaSearchResult {
  if(!isRecord(value) || !mediaSearchKinds.includes(value.kind as MediaSearchKind)) return false
  const strings = ["id", "title", "url", "license", "sourceUrl", "attribution"] as const
  if(!strings.every(key => typeof value[key] === "string" && (value[key] as string).length <= 2000)) return false
  if(!address(value.url) || !address(value.sourceUrl)) return false
  return ["creator", "creatorUrl", "licenseUrl", "thumbnail"].every(key => value[key] === undefined || typeof value[key] === "string" && (value[key] as string).length <= 2000)
}

/** The attribution attributes that credit a result, as the Attribution control sets them. */
export function mediaSearchAttribution(result: MediaSearchResult): Record<string, string> {
  return {
    [attributionAttributes.type]: "attribution",
    ...result.creator ? {[attributionAttributes.name]: result.creator} : {},
    [attributionAttributes.license]: result.license,
    [attributionAttributes.contact]: result.creatorUrl ?? result.sourceUrl,
  }
}
