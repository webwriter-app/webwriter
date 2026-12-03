// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {appendSerializedAssets, portableControlCopy, restoreOriginalResourceURLs, serializeDoctype} from "./serialization"
import {siteLanguages} from "./site-locales"
import {translationsFor} from "./site-translations"
import {writeDistributionConfig} from "./distribution-dom"
import {emptyDistributionConfig} from "./distribution"
import type {WebWriterPackage} from "./packages"
import {parse} from "es-module-lexer"

it.each(["", "ww-canvas", "ww-slides", "ww-board"])("embeds the package-independent widget effects runtime for layout '%s'", async layout => {
  const root = new DOMParser().parseFromString(`<body class="${layout}"><demo-widget></demo-widget></body>`, "text/html")
  const body = root.body.innerHTML
  appendSerializedAssets(root, [])
  appendSerializedAssets(root, [])
  const script = root.querySelector<HTMLScriptElement>("#webwriter-widget-effects")!
  expect(script).toBeTruthy()
  expect(script.textContent).toContain("widgetEffectsRuntime.mount(document.body)")
  expect(script.textContent).not.toContain("import {")
  expect((await parse(script.textContent!))[0]).toHaveLength(0)
  expect(root.body.innerHTML).toBe(body)
  root.body.className = "ww-board"
  appendSerializedAssets(root, [])
  expect(root.querySelectorAll("#webwriter-widget-effects")).toHaveLength(1)
})

it.each(["canvas", "board"])("embeds portable %s print support once and removes it after conversion", async mode => {
  const root = new DOMParser().parseFromString(`<body class="ww-${mode}"><p>Content</p></body>`, "text/html")
  const content = root.body.innerHTML
  appendSerializedAssets(root, []); appendSerializedAssets(root, [])
  const scripts = root.querySelectorAll(mode === "canvas" ? "#webwriter-canvas-viewer" : "#webwriter-layout-print")
  expect(scripts).toHaveLength(1)
  expect(scripts[0].textContent).toContain("webwriter-layout-print-dispose")
  const [imports] = await parse(scripts[0].textContent!)
  expect(imports).toHaveLength(0)
  expect(root.body.innerHTML).toBe(content)
  root.body.className = "ww-slides"
  appendSerializedAssets(root, [])
  expect(root.querySelector("#webwriter-layout-print")).toBeNull()
})

it("embeds the canvas controls catalog for the authored language", () => {
  const root = new DOMParser().parseFromString('<html lang="fr"><body class="ww-canvas"><p>Texte</p></body></html>', "text/html")
  appendSerializedAssets(root, [])
  const source = root.querySelector("#webwriter-canvas-viewer")!.textContent!
  expect(source).toContain('"Canvas minimap":"Minicarte du canevas"')
  expect(root.documentElement.lang).toBe("fr")
  expect(root.body.textContent).toBe("Texte")
})

it("ships the portable reader dictionaries for every non-English locale", () => {
  const keys = new Set<string>(Object.values(portableControlCopy).flat())
  for(const locale of Object.keys(siteLanguages)) {
    if(locale.startsWith("en-")) continue
    const catalog = translationsFor(locale)!
    expect([...keys].filter(key => !Object.hasOwn(catalog, key)), locale).toEqual([])
  }
})

it("adds fragment snap margins to existing Slides exports without scripting", () => {
  const root = new DOMParser().parseFromString('<body class="ww-slides"><div class="ww-slides-viewport"><section class="ww-slide"><p id="target">Target</p></section></div></body>', "text/html")
  const content = root.body.innerHTML
  appendSerializedAssets(root, []); appendSerializedAssets(root, [])
  const styles = root.querySelectorAll("style#webwriter-slide-fragment-styles")
  expect(styles).toHaveLength(1)
  expect(styles[0].textContent).toContain(":target")
  expect(root.querySelector("script")).toBeNull()
  expect(root.body.innerHTML).toBe(content)
  root.body.className = "ww-board"
  appendSerializedAssets(root, [])
  expect(root.querySelector("style#webwriter-slide-fragment-styles")).toBeNull()
})

it("embeds only editable reader and canvas copy from the document language", () => {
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
    const reader = root.querySelector("#webwriter-distribution-reader")!.textContent!
    expect(reader).toContain('"Reader palette":"Palette de lecture"')
    expect(reader).toContain('"Canvas minimap":"Minicarte du canevas"')
    expect(reader).not.toContain(copy["Unrelated site copy"])
    expect(root.body.innerHTML).toBe(content)
    expect(root.documentElement.lang).toBe("fr")
  }
  finally {
    for(const [key, value] of original) {
      if(value === undefined) delete catalog[key]
      else catalog[key] = value
    }
  }
})

it.each(["", "ww-canvas", "ww-slides", "ww-board"])("embeds attribution reading controls once for layout '%s' without authored UI", layout => {
  const root = new DOMParser().parseFromString(`<body class="${layout}"><div data-ww-attribution-name="Ada" data-ww-license="CC-BY-4.0"><custom-widget></custom-widget></div></body>`, "text/html")
  const body = root.body.innerHTML
  appendSerializedAssets(root, [])
  appendSerializedAssets(root, [])
  const scripts = root.querySelectorAll("#webwriter-attribution-reader")
  expect(scripts).toHaveLength(1)
  expect(scripts[0].textContent).toContain("attributionReader.mount(")
  expect(scripts[0].textContent).not.toContain("import {")
  expect(root.body.innerHTML).toBe(body)
  root.querySelector("div")!.removeAttribute("data-ww-attribution-name")
  root.querySelector("div")!.removeAttribute("data-ww-license")
  appendSerializedAssets(root, [])
  expect(root.querySelector("#webwriter-attribution-reader")).toBeNull()
})

it("keeps encoding metadata before the adapter and installs it before widget modules", () => {
  const root = new DOMParser().parseFromString('<html><head><meta charset="utf-8"><title>Grüße</title><script type="module" src="https://example.test/widget.js"></script></head><body><demo-widget></demo-widget></body></html>', "text/html")
  const pkg = {scripts: ["https://example.test/widget.js"], styles: [], members: [{kind: "widget", tagName: "demo-widget"}]} as unknown as WebWriterPackage
  appendSerializedAssets(root, [pkg], {imports: {lit: "https://example.test/lit.js"}})
  expect(root.head.firstElementChild?.getAttribute("charset")).toBe("utf-8")
  const scripts = Array.from(root.head.querySelectorAll("script"))
  expect(scripts[0].id).toBe("webwriter-scoped-registry")
  expect(scripts[1].type).toBe("importmap")
  expect(scripts[2].src).toBe("https://example.test/widget.js")
  expect(root.documentElement.outerHTML.indexOf('charset="utf-8"')).toBeLessThan(1024)
})

it("matches relative widget assets against the source URL for a disconnected export", () => {
  const source = new DOMParser().parseFromString('<head><script type="module" src="../widget.js"></script></head><body><demo-widget></demo-widget></body>', "text/html")
  const documentElement = source.documentElement.cloneNode(true) as HTMLElement
  const head = documentElement.querySelector("head")!
  const body = documentElement.querySelector("body")!
  const pkg = {scripts: ["https://example.test/widget.js"], styles: [], members: [{kind: "widget", tagName: "demo-widget"}]} as unknown as WebWriterPackage

  appendSerializedAssets({documentElement, head, body, baseURI: "https://example.test/docs/edit.html"}, [pkg])

  expect(Array.from(head.querySelectorAll("script[src]"), script => script.getAttribute("src"))).toEqual(["../widget.js"])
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
  expect(root.querySelector("#webwriter-list-marker-styles")!.textContent).toContain("inset-block-start: calc((1lh - 1em) / 2)")
  expect(root.body.innerHTML).toBe(body)
  appendSerializedAssets(root, [])
  expect(root.querySelectorAll("#webwriter-list-marker-styles")).toHaveLength(1)
  root.querySelector("ul")!.removeAttribute("style")
  appendSerializedAssets(root, [])
  expect(root.querySelector("#webwriter-list-marker-styles")).toBeNull()
})

it("passes the document language dictionary into the import-free document reader", () => {
  const root = new DOMParser().parseFromString('<html lang="de-AT"><body><p>Text</p></body></html>', "text/html")
  appendSerializedAssets(root, [])
  const viewer = root.querySelector<HTMLScriptElement>("#webwriter-document-viewer")!
  expect(viewer.textContent).toMatch(/documentReader\.mount\([\s\S]*?,null,\{/)
  expect(viewer.textContent).toContain('"Document information and actions":"Dokumentinformationen und Aktionen"')
  expect(viewer.textContent).toContain('"Print document":"Dokument drucken"')
  expect(viewer.textContent).not.toContain('import {')
})

it("keeps Chinese scripts distinct in exported reader controls", () => {
  for(const [locale, printLabel] of [["zh-Hans", "打印文档"], ["zh-TW", "列印文件"]]) {
    const root = new DOMParser().parseFromString(`<html lang="${locale}"><body><p>Text</p></body></html>`, "text/html")
    appendSerializedAssets(root, [])
    const viewer = root.querySelector("#webwriter-document-viewer")!
    expect(viewer.textContent).toContain(`"Print document":"${printLabel}"`)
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
  expect(root.querySelector("#webwriter-image-map-popovers")!.textContent).toMatch(/document\.addEventListener\("pointerover",\w+\)/)
  expect(root.body.innerHTML).toBe(body)
  root.querySelector("area")!.removeAttribute("popovertarget")
  appendSerializedAssets(root, [])
  // Link-only maps also need scaled reading-mode hit areas.
  expect(root.querySelector("#webwriter-image-map-popovers")!.textContent).toContain("getBoundingClientRect")
  root.querySelector("map")!.remove()
  appendSerializedAssets(root, [])
  expect(root.querySelector("#webwriter-image-map-popovers")).toBeNull()
})
