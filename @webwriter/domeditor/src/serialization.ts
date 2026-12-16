import {attributionReaderCopy, attributionSelector} from "./attribution.js"
import {collectReferences, documentReaderCopy} from "./document-viewer.js"
import {boardBlockStyles, boardWidgetStyles, documentLayoutMode, ensurePortableLayoutStyles, portableLayoutStylesheetAttribute} from "./document-layout"
import {boardBlockSelector, getDocumentRoot, isBoardRoot} from "./document-template"
import {canvasFallbackId, canvasReaderCopy} from "./canvas-viewer.js"
import {translationsFor} from "./site-translations"
import {supportedLanguage} from "./site-locales"
import {distributionReaderCopy} from "./distribution-reader"
import {readerControlCopy} from "./reader-control-copy"
import {mathCompletionCopy} from "./math-input"
import layoutRuntime from "virtual:layout-runtime-bundles"
import {readDistributionConfigs, visitSerializableElements} from "./distribution-dom"
import {packageCdnUrl, packageWidgetSchemaDefinitions, type WebWriterPackage} from "./packages"
import type {IImportMap} from "@jspm/import-map"
import {hasImportMapEntries, packageImportMapId, packageImportMapScript, packageModuleEntries} from "./package-dependencies"
import {originalURLAttribute, originalPackageEntriesAttribute, offlineAssetsId, offlinePackageStyleAttribute, type HTMLDocumentParts, type SerializedAssetOptions} from "./serialization-primitives"
import {documentTheme, documentThemeRuntimePath, documentWidgetStyleSource, themeStylesheetAttributes, upgradeBundledDocumentThemes} from "./document-themes"
import {restoreWebsiteFrames} from "./website-sandbox"
import type {WidgetSchemaDefinition} from "./schema"
export {originalURLAttribute, originalPackageEntriesAttribute, offlinePackageStyleAttribute, escapeHTMLAttribute, serializeDoctype} from "./serialization-primitives"
import {scopedCustomElementRegistryScript} from "./scoped-custom-element-registry-script"
export {scopedCustomElementRegistryScript} from "./scoped-custom-element-registry-script"

const legacyScopedRegistryPolyfillURL = "https://cdn.jsdelivr.net/npm/@webcomponents/scoped-custom-element-registry@0.0.10/scoped-custom-element-registry.min.js"

// Keep export-only labels out of the public site bundle. Match t()'s
// precedence when the site and editor both translate the same control.
const readerCatalogs = import.meta.glob<Record<string, string>>("./locales/remaining/*.json", {
  eager: true, import: "default", query: "?reader-controls",
})
export function readerTranslationsFor(tag: string) {
  const locale = supportedLanguage(tag)
  if(!locale) return
  return {...readerCatalogs[`./locales/remaining/${locale}.json`], ...translationsFor(locale)}
}

/** Layout tools reuse editor controls in a permission-enabled export. */
export const portableControlCopy = {
  common: [
    ...distributionReaderCopy, ...attributionReaderCopy,
    "Fullscreen editor", "Select group", "Edit shape text", "Add an image",
    "Insert table rows and columns", "Insert row {number}", "Insert column {number}",
    "Formula exponent input", "Formula completions", "Variable", "Function", ...mathCompletionCopy,
  ],
  edit: readerControlCopy,
  canvas: [
    ...canvasReaderCopy, "Select starting view", "Select or drag starting view", "Add starting view", "Delete starting view",
  ],
  slides: [
    "Slide actions", "Slide zoom", "Scroll slide tabs backward", "Scroll slide tabs forward", "Add slide",
    "Remove slide {number}", "Duplicate slide {number}", "Slide moved to position {number}",
    "Zoom out", "Zoom in", "Zoom presets", "Reset zoom to 100%", "Fit slide",
  ],
  board: ["Board actions", "Add card to column {number}", "+ Add card", "Add column", "+ Add column"],
  document: [],
}

const serializedReaderScriptIds = [
  "webwriter-figure-layout", "webwriter-attribution-reader", "webwriter-image-map-popovers",
  "webwriter-canvas-viewer", "webwriter-document-viewer", "webwriter-layout-print",
  "webwriter-distribution-reader", "webwriter-widget-effects",
]

/** Retire generated reader assets before rebuilding them or editing a saved document. */
export function removeSerializedReaderAssets(root: ParentNode) {
  root.querySelectorAll(serializedReaderScriptIds.map(id => `script[id="${id}"]`).join(", "))
    .forEach(script => script.remove())
  root.querySelectorAll(`:is(style, link):is(#webwriter-slide-fragment-styles, #webwriter-list-marker-styles, #${canvasFallbackId})`)
    .forEach(style => style.remove())
}

export const restorableResourceAttributes = ["src", "srcset", "poster", "data", "href", "xlink:href", "style", "integrity"] as const

/** Restores authored resource URLs from a document produced by an offline save. */
export function restoreOriginalResourceURLs(root: ParentNode) {
  restoreWebsiteFrames(root)
  root.querySelectorAll(`head > script[type="application/json"][id="${offlineAssetsId}"]`).forEach(script => script.remove())
  root.querySelectorAll(`style[${offlinePackageStyleAttribute}]`).forEach(style => style.remove())
  root.querySelectorAll<HTMLScriptElement>(`script[${originalPackageEntriesAttribute}]`).forEach(bundle => {
    try {
      const entries: unknown = JSON.parse(bundle.getAttribute(originalPackageEntriesAttribute) ?? "")
      if(!Array.isArray(entries) || !entries.every(entry => typeof entry === "string")) return
      bundle.replaceWith(...entries.map(src => {
        const script = bundle.ownerDocument.createElement("script")
        script.type = "module"
        script.src = src
        return script
      }))
    }
    catch { /* Malformed authored metadata is left untouched. */ }
  })
  for(const name of restorableResourceAttributes) {
    const marker = originalURLAttribute(name)
    const selector = `[${marker}]`
    const rootElement = root.nodeType === Node.ELEMENT_NODE ? root as Element : null
    const elements = rootElement?.matches(selector)
      ? [rootElement, ...rootElement.querySelectorAll<HTMLElement>(selector)]
      : Array.from(root.querySelectorAll<HTMLElement>(selector))
    elements.forEach(element => {
      const original = element.getAttribute(marker)
      if(original === null) return
      if(element instanceof HTMLScriptElement && name === "src") element.textContent = ""
      if(name === "xlink:href") element.setAttributeNS("http://www.w3.org/1999/xlink", name, original)
      else element.setAttribute(name, original)
      element.removeAttribute(marker)
    })
  }
  root.querySelectorAll<HTMLStyleElement>(`style[${originalURLAttribute("text")}]`).forEach(style => {
    style.textContent = style.getAttribute(originalURLAttribute("text"))
    style.removeAttribute(originalURLAttribute("text"))
  })
  root.querySelectorAll<HTMLTemplateElement>("template").forEach(template => restoreOriginalResourceURLs(template.content))
}

const runtimeAssetURL = (path: string) => packageCdnUrl(layoutRuntime.name, layoutRuntime.version, path)

function runtimeStylesheetLink(owner: Document, path: string, integrity: string) {
  const link = owner.createElement("link")
  link.rel = "stylesheet"
  link.href = runtimeAssetURL(path)
  link.setAttribute("integrity", integrity)
  link.setAttribute("crossorigin", "anonymous")
  link.setAttribute("referrerpolicy", "no-referrer")
  return link
}

function replaceWithRuntimeStylesheet(style: Element, path: string, integrity: string) {
  const type = style.getAttribute("type")?.trim().toLowerCase()
  if(type && type !== "text/css" || themeStylesheetAttributes.some(name => style.hasAttributeNS(null, name))) return
  const link = runtimeStylesheetLink(style.ownerDocument, path, integrity)
  for(const attribute of style.attributes) link.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
  style.replaceWith(link)
  return link
}

function linkBundledDocumentThemes(head: HTMLHeadElement) {
  for(const style of head.querySelectorAll("style[data-ww-theme]")) {
    const theme = documentTheme(style.getAttribute("data-ww-theme") ?? "")
    if(!theme || style.namespaceURI !== "http://www.w3.org/1999/xhtml" || style.textContent !== theme.source) continue
    replaceWithRuntimeStylesheet(style, documentThemeRuntimePath(theme.value), layoutRuntime.themeIntegrity[theme.value])
  }
}

function appendRuntimeStylesheet(head: HTMLHeadElement, id: string, entry: keyof typeof layoutRuntime.stylesheets, inline: boolean) {
  const {source, integrity} = layoutRuntime.stylesheets[entry]
  const style = inline ? head.ownerDocument.createElement("style")
    : runtimeStylesheetLink(head.ownerDocument, `dist/${entry}.css`, integrity)
  style.id = id
  if(inline) style.textContent = source
  head.append(style)
}

function appendRuntimeScript(head: HTMLHeadElement, id: string, entry: keyof typeof layoutRuntime.assets, inline: boolean,
  {canvas = false, insert = false, translations, keys = [], widgets}: {
    canvas?: boolean, insert?: boolean, translations?: Record<string, string>, keys?: readonly string[], widgets?: WidgetSchemaDefinition[],
  } = {}) {
  const script = head.ownerDocument.createElement("script")
  script.id = id
  script.type = "module"
  const {source, integrity} = layoutRuntime.assets[entry]
  if(translations) {
    const copy = Object.fromEntries(keys.filter(key => Object.hasOwn(translations, key)).map(key => [key, translations[key]]))
    if(Object.keys(copy).length) script.dataset.webwriterTranslations = JSON.stringify(copy)
  }
  if(widgets?.length) script.dataset.webwriterWidgets = JSON.stringify(widgets)
  if(inline) {
    if(entry === "canvas") script.setAttribute("blocking", "render")
    const extras = [canvas ? layoutRuntime.snapshotLoader : "", insert ? layoutRuntime.distributionInsertSource : ""].filter(Boolean)
    const code = extras.length ? `{\n${extras.join("\n")}\n${source}\n}` : source
    // A literal <!-- followed by <script> puts the HTML parser in the double-escaped
    // state, where it ignores this module's closing tag and consumes the page.
    script.textContent = code.replace(/<(?=!--|\/script)/gi, "\\x3c")
  }
  else {
    script.src = runtimeAssetURL(`dist/${entry}.js`)
    script.integrity = integrity
    script.crossOrigin = "anonymous"
    script.referrerPolicy = "no-referrer"
    if(canvas) {
      script.dataset.webwriterSnapshotSrc = runtimeAssetURL("dist/canvas-snapshot.js")
      script.dataset.webwriterSnapshotIntegrity = layoutRuntime.snapshotIntegrity
    }
    if(insert) {
      script.dataset.webwriterInsertSrc = runtimeAssetURL("dist/distribution-insert.js")
      script.dataset.webwriterInsertIntegrity = layoutRuntime.distributionInsertIntegrity
    }
  }
  head.append(script)
  return script
}

function appendCanvasFallback(head: HTMLHeadElement) {
  // Show authored content in normal flow until the online canvas starts.
  // Coordinates can be negative, so they cannot be the network fallback.
  const style = head.ownerDocument.createElement("style")
  style.id = canvasFallbackId
  style.textContent = `@media screen {
    body.ww-canvas { display: flow-root; }
    body.ww-canvas > div.ww-canvas-starting-view:not([is]) { display: none; }
    body.ww-canvas > :not(style, script, link, meta, template, div.ww-canvas-starting-view:not([is]), dialog) {
      position: static !important;
      transform: none !important;
      translate: none !important;
    }
  }`
  head.append(style)
}

/** Adds the widget and template resources required by a detached document. */
export function appendSerializedAssets(root: HTMLDocumentParts, packages: WebWriterPackage[], importMap?: IImportMap | null,
  {inlineLayoutRuntime = false}: SerializedAssetOptions = {}) {
  const {documentElement, body, baseURI} = root
  const owner = documentElement.ownerDocument
  const distribution = [...readDistributionConfigs(root).values()]
  removeSerializedReaderAssets(documentElement)
  const permissions = new Set(distribution.flatMap(config => config.permissions))
  const resourceKey = (url: string) => {
    try { return new URL(url, baseURI).href }
    catch { return url }
  }
  const head = root.head ?? documentElement.insertBefore(owner.createElement("head"), body)
  ensurePortableLayoutStyles({head, body})
  upgradeBundledDocumentThemes({head})
  if(!inlineLayoutRuntime) linkBundledDocumentThemes(head)
  if(body.querySelector("figure > figcaption")) {
    appendRuntimeScript(head, "webwriter-figure-layout", "figure-layout", inlineLayoutRuntime)
  }
  if(body.querySelector(attributionSelector)) {
    appendRuntimeScript(head, "webwriter-attribution-reader", "attribution-reader", inlineLayoutRuntime,
      {translations: translationsFor(documentElement.lang), keys: attributionReaderCopy})
  }
  if(body.querySelector(':is(ul, ol, menu)[style*="--ww-list-marker-image:"]')) {
    appendRuntimeStylesheet(head, "webwriter-list-marker-styles", "list-markers", inlineLayoutRuntime)
  }
  if(documentElement.querySelector("img[usemap]") && documentElement.querySelector("map area")) {
    appendRuntimeScript(head, "webwriter-image-map-popovers", "image-map-popovers", inlineLayoutRuntime)
  }
  documentElement.querySelectorAll(`script#${packageImportMapId}`).forEach(script => script.remove())
  documentElement.querySelectorAll('script[id="webwriter-scoped-registry"]').forEach(script => script.remove())
  // Replace an earlier export's runtime, including after a template change.
  const layout = documentLayoutMode(body)
  const definitions = packageWidgetSchemaDefinitions(packages)
  const surface = getDocumentRoot(body)
  const canvas = layout === "canvas" || surface !== body && definitions.some(({tagName, editingConfig}) =>
    tagName === surface.localName && editingConfig?.content && editingConfig.layout?.viewport === "infinite" && editingConfig.layout.viewportRuntime !== "widget")
  const ownsStructure = (element: Element) => definitions.some(({tagName, editingConfig}) =>
    tagName === element.localName && editingConfig?.content && editingConfig.structuralEditing === true)
  const legacyBoard = isBoardRoot(surface, body) && !ownsStructure(surface)
  if(layout !== "document" && !inlineLayoutRuntime) {
    const {source, integrity} = layoutRuntime.stylesheets[layout]
    for(const style of head.querySelectorAll("style")) {
      if(style.namespaceURI !== "http://www.w3.org/1999/xhtml" || style.textContent !== source) continue
      replaceWithRuntimeStylesheet(style, `dist/${layout}.css`, integrity)?.setAttribute(portableLayoutStylesheetAttribute, layout)
    }
  }
  if(layout === "slides") {
    appendRuntimeStylesheet(head, "webwriter-slide-fragment-styles", "slide-fragments", inlineLayoutRuntime)
  }
  if(canvas && !inlineLayoutRuntime) appendCanvasFallback(head)
  if(legacyBoard || canvas && permissions.size) {
    appendRuntimeScript(head, "webwriter-layout-print", "print", inlineLayoutRuntime)
  }
  if(surface === body && layout === "document") {
    const entry = collectReferences(body).length ? "document-references" : "document"
    appendRuntimeScript(head, "webwriter-document-viewer", entry, inlineLayoutRuntime,
      {translations: translationsFor(documentElement.lang), keys: documentReaderCopy})
  }
  if(canvas && !permissions.size) {
    const script = appendRuntimeScript(head, "webwriter-canvas-viewer", "canvas", inlineLayoutRuntime,
      {canvas, translations: translationsFor(documentElement.lang), keys: canvasReaderCopy})
    if(surface !== body) script.dataset.webwriterSurface = surface.localName
  }
  const tags = new Set<string>()
  visitSerializableElements(documentElement, distribution, element => tags.add(element.localName))
  if([...tags].some(tag => tag.includes("-")) || permissions.has("insert")) {
    appendRuntimeScript(head, "webwriter-widget-effects", "widget-effects", inlineLayoutRuntime)
  }
  documentElement.querySelectorAll('style[id="webwriter-widget-sizing"]').forEach(style => style.remove())
  const widgetSizing = documentWidgetStyleSource(definitions)
    + (surface !== body && legacyBoard ? boardWidgetStyles : "")
    + (Array.from(body.querySelectorAll(boardBlockSelector)).some(block => !ownsStructure(block)) ? boardBlockStyles : "")
  if(widgetSizing) {
    const style = owner.createElement("style")
    style.id = "webwriter-widget-sizing"
    style.textContent = widgetSizing
    head.append(style)
  }
  if(permissions.size) {
    const widgets = definitions.filter(widget => tags.has(widget.tagName))
    appendRuntimeScript(head, "webwriter-distribution-reader", "distribution-reader", inlineLayoutRuntime, {
      canvas, widgets, insert: permissions.has("insert"), translations: permissions.has("edit")
        ? readerTranslationsFor(documentElement.lang) : translationsFor(documentElement.lang),
      keys: [...portableControlCopy.common, ...(permissions.has("edit") ? portableControlCopy.edit : []),
        ...portableControlCopy[canvas ? "canvas" : layout]],
    })
  }
  const known = new Set<string>()
  const required = new Set<string>()
  for(const pkg of packages) {
    const widgets = pkg.members.filter(member => member.kind === "widget" && member.tagName)
    for(const url of [...pkg.scripts, ...pkg.styles]) {
      const key = resourceKey(url)
      known.add(key)
      const owners = widgets.filter(member => [member.scriptUrl, member.styleUrl]
        .some(value => value && resourceKey(value) === key))
      // Older metadata may only describe assets at the package level.
      if((owners.length ? owners : widgets).some(member => tags.has(member.tagName!))) required.add(key)
    }
  }
  const assets = [
    ...packages.flatMap(pkg => pkg.styles.map(url => ({url, isScript: false}))),
    ...packages.flatMap(pkg => pkg.scripts.map(url => ({url, isScript: true}))),
  ].filter(asset => required.has(resourceKey(asset.url)))
  const moduleEntries = new Set(packageModuleEntries(packages).map(resourceKey))
  if(hasImportMapEntries(importMap) && assets.some(asset => asset.isScript && moduleEntries.has(resourceKey(asset.url)))) {
    head.insertBefore(packageImportMapScript(owner, importMap), head.querySelector(":scope > script"))
  }
  const needsScopedRegistry = assets.some(asset => asset.isScript)
  const existingAssets = documentElement.querySelectorAll("script[src], link[rel~='stylesheet'][href]")
  const existing = new Set<string>()
  existingAssets.forEach(element => {
    const key = resourceKey(element.getAttribute(element.localName === "script" ? "src" : "href")!)
    if(known.has(key) && !required.has(key)
      || key === legacyScopedRegistryPolyfillURL) element.remove()
    else {
      // Reusing a managed module must preserve registry initialization order in the export.
      if(!inlineLayoutRuntime && required.has(key) && element.matches('script[type="module" i]')) element.removeAttribute("async")
      existing.add(key)
    }
  })
  // Keep early metadata ahead of the registry and the import map ahead of module scripts.
  if(needsScopedRegistry) {
    const registry = scopedCustomElementRegistryScript(owner, false, inlineLayoutRuntime ? undefined : runtimeAssetURL("dist/scoped-registry.js"))
    head.insertBefore(registry, head.querySelector(":scope > script"))
  }
  for(const {url, isScript} of assets) {
    const key = resourceKey(url)
    if(!key || existing.has(key)) continue
    const clone = owner.createElement(isScript ? "script" : "link") as HTMLScriptElement | HTMLLinkElement
    if(isScript) {
      clone.type = "module"
      clone.setAttribute("src", url)
    }
    else {
      ;(clone as HTMLLinkElement).rel = "stylesheet"
      clone.setAttribute("href", url)
    }
    head.append(clone)
    existing.add(key)
  }
}
