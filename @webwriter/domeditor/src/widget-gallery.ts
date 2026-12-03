import {localizedText, sanitizePackageSnippet, type PackageMember, type WebWriterPackage} from "./packages"
import {defaultDocumentTheme} from "./document-themes"
import {packageKeywordPresentations, type PackageKeywordPresentation} from "./package-keywords"
import {languageDirection, supportedLanguage} from "./site-locales"

export type GalleryWidget = {pkg: WebWriterPackage, member: PackageMember}

/** Use the publisher's localized metadata already present in the registry result. */
export function galleryPackageLabels(pkg: WebWriterPackage, locale: string): WebWriterPackage {
  const config = pkg.editingConfig?.["."]
  return {
    ...pkg,
    label: localizedText(config?.label, locale) ?? pkg.label,
    description: localizedText(config?.description, locale) ?? pkg.manifest?.description ?? pkg.description,
    members: pkg.members.map(member => ({
      ...member,
      label: localizedText(member.editingConfig?.label, locale) ?? member.label,
      description: localizedText(member.editingConfig?.description, locale) ?? member.description,
    })),
  }
}

type GalleryTagFilter = Pick<PackageKeywordPresentation, "kind" | "label" | "icon"> & {keyword: string, packages: Set<string>}

/** Present each searchable keyword on its own, including keywords grouped into badges on the detail page. */
export function galleryTagFilters(packages: WebWriterPackage[]) {
  const filters = new Map<string, GalleryTagFilter>()
  const addFilter = (pkg: WebWriterPackage, tag: PackageKeywordPresentation, keyword: string) => {
    const key = `${tag.kind}:${tag.label}`
    const filter = filters.get(key) ?? {keyword, ...tag, packages: new Set<string>()}
    filter.packages.add(pkg.name)
    filters.set(key, filter)
  }
  for(const pkg of packages) {
    if(pkg.deprecated) continue
    const keywords = new Set(pkg.keywords.map(keyword => keyword.toLowerCase()))
    for(const keyword of keywords) {
      const [tag] = packageKeywordPresentations([keyword], "en")
      if(!tag || tag.kind === "editing" || tag.kind === "input" || tag.kind === "custom" || tag.kind === "language") continue
      addFilter(pkg, tag, keyword)
    }
  }
  return filters
}

/** One searchable card per published WebWriter package. */
export function galleryPackages(packages: WebWriterPackage[], query = "", language = ""): WebWriterPackage[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const languagePrefix = "widget-lang-"
  const locale = language.toLowerCase()
  return packages.filter(pkg => {
    if(pkg.deprecated || !pkg.name.startsWith("@webwriter/")) return false
    if(locale && !pkg.keywords.some(keyword => {
      const normalized = keyword.toLowerCase()
      if(!normalized.startsWith(languagePrefix)) return false
      const tag = normalized.slice(languagePrefix.length)
      return tag !== "" && (tag === locale || tag.startsWith(locale + "-") || locale.startsWith(tag + "-"))
    })) return false
    const text = [pkg.name, pkg.label, pkg.description, ...pkg.keywords,
      ...pkg.members.flatMap(member => [member.label, member.description, member.tagName])].join(" ").toLocaleLowerCase()
    return words.every(word => text.includes(word))
  }).sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name))
}

/** Reuse the surrounding activity when the selected export is a nested component. */
export function galleryExample(html: string, {pkg, member}: GalleryWidget): string | null {
  const sanitized = sanitizePackageSnippet(html)
  if(member.kind === "snippet") return sanitized || null
  const source = new DOMParser().parseFromString(sanitized, "text/html")
  let example = source.getElementsByTagName(member.tagName!)[0]
  if(!example) return null
  const tags = new Set(pkg.members.filter(item => item.kind === "widget").map(item => item.tagName))
  for(let parent = example.parentElement; parent && parent !== source.body; parent = parent.parentElement) {
    if(tags.has(parent.localName)) example = parent
  }
  return example.outerHTML
}

/** Detached demo content, with ordinary learner interaction and no editing mode. */
export function galleryDocument(html: string, title: string, locale = document.documentElement.lang || "en"): Document {
  const source = new DOMParser().parseFromString(sanitizePackageSnippet(html), "text/html")
  source.title = title
  source.documentElement.lang = locale
  const supported = supportedLanguage(locale)
  if(supported) source.documentElement.dir = languageDirection(supported)
  source.querySelectorAll("[contenteditable]").forEach(element => element.removeAttribute("contenteditable"))
  source.body.contentEditable = "false"
  source.designMode = "off"
  const viewport = source.createElement("meta")
  viewport.name = "viewport"
  viewport.content = "width=device-width, initial-scale=1"
  const style = source.createElement("style")
  style.textContent = `${defaultDocumentTheme.source}\nhtml {background: white} body {box-sizing: border-box; min-width: 0; margin: 0; padding: 1.5rem; color: #263142; font: 1rem/1.6 system-ui, sans-serif; overflow-wrap: anywhere} img, video {max-width: 100%}`
  // Gallery previews use the page's scroll chain, including when the editor stylesheet is active.
  style.textContent += "\nhtml:root, html > body {overscroll-behavior-y: auto}"
  source.head.append(viewport, style)
  return source
}

/** Include packages used by nested widgets in a publisher's example. */
export function galleryPreviewPackages(source: Document, packages: WebWriterPackage[], preferred?: WebWriterPackage) {
  const claimed = new Set<string>()
  const ordered = preferred ? [preferred, ...packages.filter(pkg => pkg.name !== preferred.name)] : packages
  return ordered.flatMap(pkg => {
    const present = pkg.members.filter(member => member.kind === "widget" && member.tagName
      && source.getElementsByTagName(member.tagName).length > 0)
    const members = present.filter(member => !claimed.has(member.tagName!))
    if(!members.length) return []
    members.forEach(member => claimed.add(member.tagName!))
    const used = (url: string, property: "scriptUrl" | "styleUrl") => members.some(member => member[property] === url)
      || !pkg.members.some(member => member[property] === url)
    return [{...pkg, members: pkg.members.filter(member => member.kind !== "widget" || members.includes(member)),
      scripts: pkg.scripts.filter(url => used(url, "scriptUrl")),
      styles: pkg.styles.filter(url => used(url, "styleUrl")),
    }]
  })
}
