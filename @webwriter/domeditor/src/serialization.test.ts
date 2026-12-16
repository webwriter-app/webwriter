// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {createHash} from "node:crypto"
import {appendSerializedAssets, portableControlCopy, readerTranslationsFor, restoreOriginalResourceURLs, serializeDoctype} from "./serialization"
import {siteLanguages} from "./site-locales"
import {translationsFor} from "./site-translations"
import {writeDistributionConfig} from "./distribution-dom"
import {emptyDistributionConfig} from "./distribution"
import {documentThemes} from "./document-themes"
import {portableLayoutCSS, portableLayoutStylesheetAttribute} from "./document-layout"
import type {WebWriterPackage} from "./packages"
import {parse} from "es-module-lexer"

it("adds the camera reader only for an installed infinite viewport layout", () => {
  const root = new DOMParser().parseFromString('<body><demo-plane role="document"><p>Item</p></demo-plane></body>', "text/html")
  const pkg = {scripts: [], styles: [], members: [{kind: "widget", tagName: "demo-plane",
    editingConfig: {content: "flow*", layout: {viewport: "infinite"}}}]} as unknown as WebWriterPackage
  appendSerializedAssets(root, [pkg])
  expect(root.querySelector<HTMLScriptElement>("#webwriter-canvas-viewer")?.dataset.webwriterSurface).toBe("demo-plane")
  expect(root.querySelector("#webwriter-document-viewer")).toBeNull()
  root.body.firstElementChild!.removeAttribute("role")
  appendSerializedAssets(root, [pkg])
  expect(root.querySelector("#webwriter-canvas-viewer")).toBeNull()
})

it("omits duplicate viewer and board assets when a package owns them", () => {
  const root = new DOMParser().parseFromString('<body><demo-plane role="document"><demo-board class="ww-board"></demo-board></demo-plane></body>', "text/html")
  const pkg = {scripts: [], styles: [], members: [
    {kind: "widget", tagName: "demo-plane", editingConfig: {content: "flow*", layout: {viewport: "infinite", viewportRuntime: "widget"}}},
    {kind: "widget", tagName: "demo-board", editingConfig: {content: "section*", structuralEditing: true}},
  ]} as unknown as WebWriterPackage
  for(const offline of [false, true]) {
    appendSerializedAssets(root, [pkg], null, {inlineLayoutRuntime: offline})
    expect(root.querySelector("#webwriter-canvas-viewer, #webwriter-layout-print")).toBeNull()
    expect(root.querySelector("#webwriter-widget-sizing")?.textContent ?? "").not.toContain("ww-board-column")
  }
})

it.each(documentThemes)("links signed stock $label CSS and restores it inline for offline export", theme => {
  const root = new DOMParser().parseFromString('<head><meta charset="utf-8"><style id="theme" media="screen" blocking="render"></style><style id="custom">p { color: red }</style></head><body><p>Text</p></body>', "text/html")
  const stock = root.getElementById("theme")!
  stock.setAttribute("data-ww-theme", theme.value)
  stock.textContent = theme.source
  appendSerializedAssets(root, [])

  const link = root.querySelector<HTMLLinkElement>("link#theme")!
  expect(link.getAttribute("href")).toMatch(new RegExp(`^https://cdn\\.jsdelivr\\.net/npm/@webwriter/runtime@\\d+\\.\\d+\\.\\d+/dist/document-themes/${theme.value}\\.css$`))
  expect(link.getAttribute("rel")).toBe("stylesheet")
  expect(link.getAttribute("integrity")).toBe(`sha384-${createHash("sha384").update(theme.source).digest("base64")}`)
  expect(link.getAttribute("crossorigin")).toBe("anonymous")
  expect(link.getAttribute("referrerpolicy")).toBe("no-referrer")
  expect(link.getAttribute("media")).toBe("screen")
  expect(link.getAttribute("blocking")).toBe("render")
  expect(link.nextElementSibling?.id).toBe("custom")
  expect(root.querySelector("style[data-ww-theme]")).toBeNull()

  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  const restored = root.querySelector<HTMLStyleElement>("style#theme")!
  expect(restored.textContent).toBe(theme.source)
  expect(restored.getAttributeNames().sort()).toEqual(["blocking", "data-ww-theme", "id", "media"])
  expect(restored.nextElementSibling?.textContent).toBe("p { color: red }")
  expect(root.querySelector("link[data-ww-theme]")).toBeNull()
})

it("keeps authored theme modifications and unrelated stylesheets in standard exports", () => {
  const root = new DOMParser().parseFromString('<head><style data-ww-theme="base">p { color: purple }</style><link rel="stylesheet" data-ww-theme="water" href="https://example.test/custom.css"></head><body><p>Text</p></body>', "text/html")
  appendSerializedAssets(root, [])
  expect(root.head.querySelector("style[data-ww-theme=base]")?.textContent).toBe("p { color: purple }")
  expect(root.head.querySelector("link[data-ww-theme=water]")?.getAttribute("href")).toBe("https://example.test/custom.css")
})

it.each(["", "ww-canvas", "ww-slides", "ww-board"])("includes the package-independent widget effects runtime for layout '%s'", async layout => {
  const root = new DOMParser().parseFromString(`<body class="${layout}"><demo-widget></demo-widget></body>`, "text/html")
  const body = root.body.innerHTML
  appendSerializedAssets(root, [])
  appendSerializedAssets(root, [])
  const script = root.querySelector<HTMLScriptElement>("#webwriter-widget-effects")!
  expect(script).toBeTruthy()
  expect(script.getAttribute("src")).toContain("/dist/widget-effects.js")
  expect(script.textContent).toBe("")
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  const offline = root.querySelector("#webwriter-widget-effects")!
  expect(offline.hasAttribute("src")).toBe(false)
  expect(offline.textContent?.length).toBeGreaterThan(0)
  expect((await parse(offline.textContent!))[0]).toHaveLength(0)
  expect(root.body.innerHTML).toBe(body)
  root.body.className = "ww-board"
  appendSerializedAssets(root, [])
  expect(root.querySelectorAll("#webwriter-widget-effects")).toHaveLength(1)
})

it.each(["board", "canvas", "slides"] as const)("links signed %s layout CSS and restores it inline in cascade order", layout => {
  const root = new DOMParser().parseFromString(`<head><style id="layout" media="screen"></style><style id="custom">p {color: red}</style></head><body class="ww-${layout}"><p>Text</p></body>`, "text/html")
  root.getElementById("layout")!.textContent = portableLayoutCSS[layout]
  appendSerializedAssets(root, [])
  const link = root.querySelector<HTMLLinkElement>("link#layout")!
  expect(link.getAttribute("href")).toContain(`/dist/${layout}.css`)
  expect(link.getAttribute(portableLayoutStylesheetAttribute)).toBe(layout)
  expect(link.getAttribute("integrity")).toBe(`sha384-${createHash("sha384").update(portableLayoutCSS[layout]).digest("base64")}`)
  expect(link.nextElementSibling?.id).toBe("custom")
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  const style = root.querySelector("style#layout")!
  expect(style.textContent).toBe(portableLayoutCSS[layout])
  expect(style.getAttribute("media")).toBe("screen")
  expect(style.nextElementSibling?.id).toBe("custom")
  expect(root.querySelector("link#layout")).toBeNull()
})

it.each(["canvas", "board"])("embeds portable %s print support once and removes it after conversion", async mode => {
  const root = new DOMParser().parseFromString(`<body class="ww-${mode}"><p>Content</p></body>`, "text/html")
  const content = root.body.innerHTML
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  const scripts = root.querySelectorAll<HTMLScriptElement>(mode === "canvas" ? "#webwriter-canvas-viewer" : "#webwriter-layout-print")
  expect(scripts).toHaveLength(1)
  expect(scripts[0].textContent).toContain("webwriter-layout-print-dispose")
  const [imports] = await parse(scripts[0].textContent!)
  expect(imports).toHaveLength(0)
  expect(scripts[0].hasAttribute("src")).toBe(false)
  expect(root.body.innerHTML).toBe(content)
  root.body.className = "ww-slides"
  appendSerializedAssets(root, [])
  expect(root.querySelector("#webwriter-layout-print")).toBeNull()
})

it("serializes the canvas controls catalog for the authored language", () => {
  const root = new DOMParser().parseFromString('<html lang="fr"><body class="ww-canvas"><p>Texte</p></body></html>', "text/html")
  appendSerializedAssets(root, [])
  const copy = root.querySelector<HTMLScriptElement>("#webwriter-canvas-viewer")!.dataset.webwriterTranslations!
  expect(JSON.parse(copy)["Canvas minimap"]).toBe("Minicarte du canevas")
  expect(root.documentElement.lang).toBe("fr")
  expect(root.body.textContent).toBe("Texte")
})

it("ships the portable reader dictionaries for every non-English locale", () => {
  const keys = new Set<string>(Object.values(portableControlCopy).flat())
  for(const locale of Object.keys(siteLanguages)) {
    if(locale.startsWith("en-")) continue
    const catalog = readerTranslationsFor(locale)!
    expect([...keys].filter(key => !Object.hasOwn(catalog, key)), locale).toEqual([])
  }
})

it("adds fragment snap margins to existing Slides exports without scripting", () => {
  const root = new DOMParser().parseFromString('<body class="ww-slides"><div class="ww-slides-viewport"><section class="ww-slide"><p id="target">Target</p></section></div></body>', "text/html")
  const content = root.body.innerHTML
  appendSerializedAssets(root, []); appendSerializedAssets(root, [])
  const styles = root.querySelectorAll("link#webwriter-slide-fragment-styles")
  expect(styles).toHaveLength(1)
  expect(styles[0].getAttribute("href")).toContain("/dist/slide-fragments.css")
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  expect(root.querySelector("style#webwriter-slide-fragment-styles")!.textContent).toContain(":target")
  expect(root.querySelector("script")).toBeNull()
  expect(root.body.innerHTML).toBe(content)
  root.body.className = "ww-board"
  appendSerializedAssets(root, [])
  expect(root.querySelector("#webwriter-slide-fragment-styles")).toBeNull()
})

it("serializes only editable reader and canvas copy from the document language", () => {
  const root = new DOMParser().parseFromString('<html lang="fr"><body class="ww-canvas"><p>Texte</p></body></html>', "text/html")
  writeDistributionConfig(root.body, {...emptyDistributionConfig(), permissions: ["edit", "insert"]})
  const content = root.body.innerHTML
  const catalog = translationsFor("fr")!
  const copy = {
    "Reader palette": "Palette de lecture",
    "Canvas minimap": "Minicarte du canevas",
    "Unrelated site copy": "Texte de test hors export",
  }
  const original = Object.entries(copy).map(([key]) => [key, catalog[key]] as const)
  try {
    Object.assign(catalog, copy)
    appendSerializedAssets(root, [])
    const reader = root.querySelector<HTMLScriptElement>("#webwriter-distribution-reader")!
    const readerCopy = JSON.parse(reader.dataset.webwriterTranslations!)
    expect(readerCopy["Reader palette"]).toBe(copy["Reader palette"])
    expect(readerCopy["Next style presets"]).toBe("Préréglages suivants")
    expect(readerCopy["Heading 3"]).toBe("Titre 3")
    expect(readerCopy.Edit).toBe(catalog.Edit)
    expect(readerCopy["Canvas minimap"]).toBe(copy["Canvas minimap"])
    expect(readerCopy["Unrelated site copy"]).toBeUndefined()
    expect(root.body.innerHTML).toBe(content)
    expect(root.documentElement.lang).toBe("fr")
    writeDistributionConfig(root.body, {...emptyDistributionConfig(), permissions: ["move"]})
    appendSerializedAssets(root, [])
    const moveOnly = root.querySelector<HTMLScriptElement>("#webwriter-distribution-reader")!
    expect(JSON.parse(moveOnly.dataset.webwriterTranslations!)).not.toHaveProperty("Next style presets")
  }
  finally {
    for(const [key, value] of original) {
      if(value === undefined) delete catalog[key]
      else catalog[key] = value
    }
  }
})

it.each(["", "ww-canvas", "ww-slides", "ww-board"])("includes attribution reading controls once for layout '%s' without authored UI", layout => {
  const root = new DOMParser().parseFromString(`<body class="${layout}"><div data-ww-attribution-name="Ada" data-ww-license="CC-BY-4.0"><custom-widget></custom-widget></div></body>`, "text/html")
  const body = root.body.innerHTML
  appendSerializedAssets(root, [])
  appendSerializedAssets(root, [])
  const scripts = root.querySelectorAll("#webwriter-attribution-reader")
  expect(scripts).toHaveLength(1)
  expect(scripts[0].getAttribute("src")).toContain("/dist/attribution-reader.js")
  expect(scripts[0].textContent).toBe("")
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  expect(root.querySelector("#webwriter-attribution-reader")?.textContent).toContain("creativecommons.org/licenses/by/4.0/")
  expect(root.body.innerHTML).toBe(body)
  root.querySelector("div")!.removeAttribute("data-ww-attribution-name")
  root.querySelector("div")!.removeAttribute("data-ww-license")
  appendSerializedAssets(root, [])
  expect(root.querySelector("#webwriter-attribution-reader")).toBeNull()
})

it("keeps encoding metadata before the adapter and installs it before widget modules", () => {
  const root = new DOMParser().parseFromString('<html><head><meta charset="utf-8"><title>Grüße</title><script async type="module" src="https://example.test/widget.js"></script></head><body><demo-widget></demo-widget></body></html>', "text/html")
  const pkg = {scripts: ["https://example.test/widget.js"], styles: [], members: [{kind: "widget", tagName: "demo-widget"}]} as unknown as WebWriterPackage
  appendSerializedAssets(root, [pkg], {imports: {lit: "https://example.test/lit.js"}})
  expect(root.head.firstElementChild?.getAttribute("charset")).toBe("utf-8")
  const scripts = Array.from(root.head.querySelectorAll("script"))
  expect(scripts[0].id).toBe("webwriter-scoped-registry")
  expect(scripts[0].hasAttribute("defer")).toBe(true)
  expect(scripts[0].getAttribute("src")).toContain("/dist/scoped-registry.js")
  expect(scripts[0].getAttribute("integrity")).toMatch(/^sha384-/)
  expect(scripts[1].type).toBe("importmap")
  expect(scripts[2].src).toBe("https://example.test/widget.js")
  expect(scripts[2].hasAttribute("async")).toBe(false)
  expect(root.documentElement.outerHTML.indexOf('charset="utf-8"')).toBeLessThan(1024)
})

it("matches relative widget assets against the source URL for a disconnected export", () => {
  const source = new DOMParser().parseFromString('<head><script type="module" src="../widget.js"></script></head><body><demo-widget></demo-widget></body>', "text/html")
  const documentElement = source.documentElement.cloneNode(true) as HTMLElement
  const head = documentElement.querySelector("head")!
  const body = documentElement.querySelector("body")!
  const pkg = {scripts: ["https://example.test/widget.js"], styles: [], members: [{kind: "widget", tagName: "demo-widget"}]} as unknown as WebWriterPackage

  appendSerializedAssets({documentElement, head, body, baseURI: "https://example.test/docs/edit.html"}, [pkg])

  expect(Array.from(head.querySelectorAll("script[src]")).filter(script => script.getAttribute("src") === "../widget.js")).toHaveLength(1)
  expect(documentElement.isConnected).toBe(false)
})

it("serializes default sizing for installed nested widgets without affecting other layouts", () => {
  const root = new DOMParser().parseFromString('<body><main><section><demo-widget><demo-widget></demo-widget></demo-widget></section></main></body>', "text/html")
  const pkg = {scripts: [], styles: [], members: [{kind: "widget", tagName: "demo-widget"}]} as unknown as WebWriterPackage
  appendSerializedAssets(root, [pkg])
  const style = root.querySelector<HTMLStyleElement>("#webwriter-widget-sizing")!
  expect(style.textContent).toContain("body:not([class~=\"ww-canvas\"]):not([class~=\"ww-slides\"]):not([class~=\"ww-board\"]) :is(demo-widget)")
  expect(style.textContent).toContain("max-inline-size: min(100%, var(--ww-widget-max, var(--ww-prose-max, 45rem)));")
  expect(style.textContent).toContain(":is(demo-widget):not([hidden]) {\n  display: block;")
  expect(style.textContent).toContain(":is(demo-widget) p {\n  color: inherit;")
  appendSerializedAssets(root, [pkg])
  expect(root.querySelectorAll("#webwriter-widget-sizing")).toHaveLength(1)
  root.body.className = "ww-canvas"
  appendSerializedAssets(root, [pkg])
  expect(root.querySelector("#webwriter-widget-sizing")!.textContent).toContain("body:not([class~=\"ww-canvas\"])")
})

it("includes aligned marker styling in standalone exports without changing the body", () => {
  const root = new DOMParser().parseFromString('<ul style="--ww-list-marker-image: url(data:image/png;base64,AQID); list-style-image: var(--ww-list-marker-image)"><li>Item</li></ul>', "text/html")
  const body = root.body.innerHTML
  appendSerializedAssets(root, [])
  expect(root.querySelector("link#webwriter-list-marker-styles")?.getAttribute("href")).toContain("/dist/list-markers.css")
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  expect(root.querySelector("#webwriter-list-marker-styles")!.textContent).toContain("inset-block-start: calc((1lh - 1em) / 2)")
  expect(root.body.innerHTML).toBe(body)
  appendSerializedAssets(root, [])
  expect(root.querySelectorAll("#webwriter-list-marker-styles")).toHaveLength(1)
  root.querySelector("ul")!.removeAttribute("style")
  appendSerializedAssets(root, [])
  expect(root.querySelector("#webwriter-list-marker-styles")).toBeNull()
})

it("serializes only document reader translations and hashes the released bundle bytes", () => {
  const root = new DOMParser().parseFromString('<html lang="de-AT"><body><p>Text</p></body></html>', "text/html")
  appendSerializedAssets(root, [])
  const viewer = root.querySelector<HTMLScriptElement>("#webwriter-document-viewer")!
  const copy = JSON.parse(viewer.dataset.webwriterTranslations!)
  expect(copy["Document information and actions"]).toBe("Dokumentinformationen und Aktionen")
  expect(copy["Print document"]).toBe("Dokument drucken")
  expect(copy["Research background"]).toBeUndefined()
  expect(viewer.textContent).toBe("")
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  const offline = root.querySelector<HTMLScriptElement>("#webwriter-document-viewer")!
  expect(offline.hasAttribute("src")).toBe(false)
  expect(offline.dataset.webwriterTranslations).toBe(viewer.dataset.webwriterTranslations)
  expect(viewer.integrity).toBe(`sha384-${createHash("sha384").update(offline.textContent!).digest("base64")}`)
})

it("keeps Chinese scripts distinct in exported reader controls", () => {
  for(const [locale, printLabel] of [["zh-Hans", "打印文档"], ["zh-TW", "列印文件"]]) {
    const root = new DOMParser().parseFromString(`<html lang="${locale}"><body><p>Text</p></body></html>`, "text/html")
    appendSerializedAssets(root, [])
    const viewer = root.querySelector<HTMLScriptElement>("#webwriter-document-viewer")!
    expect(JSON.parse(viewer.dataset.webwriterTranslations!)["Print document"]).toBe(printLabel)
    expect(root.documentElement.lang).toBe(locale)
  }
})

describe("serializeDoctype()", () => {
  it("omits a missing doctype", () => {
    expect(serializeDoctype(null)).toBe("")
  })

  it.each([
    ["HTML5", "html", "", "", "<!DOCTYPE html>"],
    ["a public identifier", "html", "-//W3C//DTD XHTML 1.0 Strict//EN", "", '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN">'],
    ["a system identifier", "svg", "", "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd", '<!DOCTYPE svg SYSTEM "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">'],
    ["public and system identifiers", "html", "-//W3C//DTD XHTML 1.0 Strict//EN", "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd", '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-strict.dtd">'],
  ])("serializes %s syntax", (_case, name, publicId, systemId, expected) => {
    const doctype = document.implementation.createDocumentType(name, publicId, systemId)

    expect(serializeDoctype(doctype)).toBe(expected)
  })
})

describe("restoreOriginalResourceURLs()", () => {
  it("restores a marker on the root element", () => {
    const image = document.createElement("img")
    image.setAttribute("data-webwriter-original-src", "/photo.png")
    image.setAttribute("src", "data:image/png;base64,AQID")

    restoreOriginalResourceURLs(image)

    expect(image.getAttribute("src")).toBe("/photo.png")
    expect(image.hasAttribute("data-webwriter-original-src")).toBe(false)
  })
})


it("includes one hotspot popover runtime in standalone exports", () => {
  const root = new DOMParser().parseFromString('<img usemap="#plan"><map name="plan"><area href="#details" popovertarget="details"></map><div id="details" popover="auto"><strong>Content</strong></div>', "text/html")
  const body = root.body.innerHTML
  appendSerializedAssets(root, [])
  appendSerializedAssets(root, [])
  expect(root.querySelectorAll("#webwriter-image-map-popovers")).toHaveLength(1)
  expect(root.querySelector("#webwriter-image-map-popovers")?.getAttribute("src")).toContain("/dist/image-map-popovers.js")
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  expect(root.querySelector("#webwriter-image-map-popovers")!.textContent).toMatch(/document\.addEventListener\("pointerover",\w+\)/)
  expect(root.body.innerHTML).toBe(body)
  root.querySelector("area")!.removeAttribute("popovertarget")
  appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
  // Link-only maps also need scaled reading-mode hit areas.
  expect(root.querySelector("#webwriter-image-map-popovers")!.textContent).toContain("getBoundingClientRect")
  root.querySelector("map")!.remove()
  appendSerializedAssets(root, [])
  expect(root.querySelector("#webwriter-image-map-popovers")).toBeNull()
})
