import type {ReactiveController, ReactiveControllerHost} from "lit"
import {translationsFor} from "./site-translations"
import {defaultSiteLanguage, supportedLanguage, type SiteLanguage} from "./site-locales"

export {languageDirection, siteLanguages, supportedLanguage, type SiteLanguage} from "./site-locales"
export const siteLanguageKey = "webwriter-site-language"
export const siteLanguageChangeEvent = "site-language-change"
export const siteLanguageCatalogEvent = "site-language-catalog"

const interfaceLoaders = import.meta.env.MODE === "reader" ? {} :
  import.meta.glob<Record<string, string>>("./locales/remaining/*.json", {import: "default"})
const interfaceCatalogs = new Map<SiteLanguage, Record<string, string>>()
const interfaceRequests = new Map<SiteLanguage, Promise<void>>()

/** An explicit choice wins; otherwise use the first supported browser preference. */
export function preferredLanguage(preferences: readonly string[], saved?: string | null, query?: string | null): SiteLanguage {
  return supportedLanguage(query) ?? supportedLanguage(saved)
    ?? preferences.map(supportedLanguage).find(Boolean) ?? defaultSiteLanguage
}

function requestedLanguage() { return new URL(location.href).searchParams.get("lang") }

let current: SiteLanguage | undefined
let revision = 0
/** Include this in render caches whose content contains translated copy. */
export const siteLanguageRevision = () => revision

export function language(): SiteLanguage {
  if(current) return current
  let saved: string | null = null
  try { saved = localStorage.getItem(siteLanguageKey) } catch { /* Storage is optional. */ }
  return current = preferredLanguage(navigator.languages ?? [navigator.language], saved, requestedLanguage())
}

/** Load the extra UI copy for the chosen locale without downloading every locale. */
export function loadInterfaceTranslations(locale = language()): Promise<void> | undefined {
  const load = interfaceLoaders[`./locales/remaining/${locale}.json`]
  if(!load || interfaceCatalogs.has(locale)) return
  let request = interfaceRequests.get(locale)
  if(!request) {
    request = load().then(catalog => {
      interfaceCatalogs.set(locale, catalog)
      if(locale === language()) {
        revision++
        window.dispatchEvent(new Event(siteLanguageCatalogEvent))
      }
    }).catch(() => { /* Keep the bundled copy available if the locale asset is offline. */ })
      .finally(() => interfaceRequests.delete(locale))
    interfaceRequests.set(locale, request)
  }
  return request
}

export function setLanguage(value: string, persist = true) {
  const next = supportedLanguage(value)
  if(!next) return
  const previous = language()
  if(persist) {
    try { localStorage.setItem(siteLanguageKey, next) } catch { /* The current page still switches. */ }
  }
  void loadInterfaceTranslations(next)
  if(next === previous) return
  current = next
  const url = new URL(location.href)
  if(url.searchParams.has("lang")) {
    url.searchParams.set("lang", next)
    history.replaceState(null, "", url)
  }
  revision++
  window.dispatchEvent(new Event(siteLanguageChangeEvent))
}

/** An exported reader receives its language and copy from the document itself. */
export function setReaderLanguage(value: string, catalog: Record<string, string>) {
  current = supportedLanguage(value) ?? defaultSiteLanguage
  interfaceCatalogs.set(current, catalog)
}

export function t(source: string, values: Record<string, string | number> = {}, locale = language()): string {
  const catalog = import.meta.env.MODE === "reader" ? undefined : translationsFor(locale)
  const extra = interfaceCatalogs.get(locale)
  const translated = catalog && Object.hasOwn(catalog, source) ? catalog[source]
    : extra && Object.hasOwn(extra, source) ? extra[source] : source
  return translated.replace(/\{(\w+)\}/g, (match, key) => Object.hasOwn(values, key) ? String(values[key]) : match)
}

const controlCopy = new WeakMap<Element, () => void>()

/** Bind copy on native editor controls without storing anything in authored markup. */
export function localizeControl(element: Element, apply: () => void) {
  const update = () => {
    element.setAttribute("lang", language())
    apply()
  }
  controlCopy.set(element, update)
  update()
}

export function refreshControlCopy(appendix: ShadowRoot) {
  for(const element of appendix.querySelectorAll("*")) controlCopy.get(element)?.()
}

export function syncLanguagePreference(event: StorageEvent) {
  if(event.key !== siteLanguageKey && event.key !== null) return
  setLanguage(preferredLanguage(navigator.languages ?? [navigator.language], event.newValue, requestedLanguage()), false)
}

/** Keep localized Lit views in sync without retaining detached components. */
export class SiteLanguageController implements ReactiveController {
  private update = () => this.host.requestUpdate()
  private change = () => { this.onChange?.(); this.update() }
  constructor(private host: ReactiveControllerHost, private onChange?: () => void) { host.addController(this) }
  hostConnected() {
    window.addEventListener(siteLanguageChangeEvent, this.change)
    window.addEventListener(siteLanguageCatalogEvent, this.update)
  }
  hostDisconnected() {
    window.removeEventListener(siteLanguageChangeEvent, this.change)
    window.removeEventListener(siteLanguageCatalogEvent, this.update)
  }
}

const originalText = new WeakMap<Text, string>()
const originalAttributes = new WeakMap<Element, Map<string, string>>()

/** Translate server-rendered site copy, leaving component and authored DOM alone. */
export function translateSiteTree(root: Node) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while(walker.nextNode()) {
    const node = walker.currentNode as Text
    if(node.parentElement?.closest("script, style, code, pre, [translate=no]")) continue
    const source = originalText.get(node) ?? node.data
    originalText.set(node, source)
    node.data = source.replace(/\S[\s\S]*\S|\S/, text => t(text))
  }
  const elements = root instanceof Element ? [root, ...root.querySelectorAll("*")] : [...(root as Document).querySelectorAll("*")]
  for(const element of elements) {
    if(element.closest("[translate=no]")) continue
    const attributes = originalAttributes.get(element) ?? new Map<string, string>()
    for(const name of ["alt", "aria-label", "aria-description", "title", "placeholder", ...(element.matches('meta[name="description"]') ? ["content"] : [])]) {
      const source = attributes.get(name) ?? element.getAttribute(name)
      if(source === null) continue
      attributes.set(name, source)
      element.setAttribute(name, t(source))
    }
    originalAttributes.set(element, attributes)
  }
}
