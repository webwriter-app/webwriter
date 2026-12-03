// @vitest-environment happy-dom
import {existsSync} from "node:fs"
import {resolve} from "node:path"
import {afterEach, expect, it, vi} from "vitest"
import {setLanguage, siteLanguages, t, type SiteLanguage} from "./site-language"
import {exampleDocumentLayout, exampleDocuments, findExampleDocument, loadExampleDocument, loadExamplePackages} from "./example-documents"
import * as catalogSource from "./example-catalogs"
import {translateExampleTree} from "./example-localization"
import {defaultDocumentTheme} from "./document-themes"
import {documentLayoutMode} from "./document-layout"
import {readCaptionEnumeration} from "./caption-enumeration"
import type {WebWriterPackageRegistry} from "./packages"

afterEach(() => {
  setLanguage("en", false)
  vi.restoreAllMocks()
})

const authoredLayouts = {
  "ahr-valley": "canvas", "printing-press": "board", "machine-learning": "board", "ozone-hole": "canvas",
  "intervals-and-rhythms": "board", "food-chains": "canvas", "pendulum": "document", "heartburn": "document",
} as const
const resources = (source: Document) => [...source.querySelectorAll("script[src], link[href], img[src], audio[src], video[src], source[src], a[href^='http']")]
  .map(element => element.getAttribute("src") ?? element.getAttribute("href"))
const mediaBase = `${location.origin}/assets/examples/`

it("lists one example per subject, with chemistry twice", () => {
  expect(exampleDocuments.map(example => example.id)).toEqual(Object.keys(authoredLayouts))
  expect(exampleDocuments.map(example => example.layout)).toEqual(Object.values(authoredLayouts))
  expect(exampleDocuments.map(example => example.subject)).toEqual(["Geography", "History", "Computer Science", "Chemistry", "Music", "Biology", "Physics", "Chemistry"])
})

it.each(exampleDocuments)("loads the English $id document in its authored layout with the editor's real theme", async example => {
  const source = await loadExampleDocument(example.id)
  expect(source.documentElement.lang).toBe("en-US")
  expect(source.title).toBe(example.title)
  expect(documentLayoutMode(source.body)).toBe(authoredLayouts[example.id as keyof typeof authoredLayouts])
  expect(source.querySelector("style[data-ww-theme=base]")?.textContent).toBe(defaultDocumentTheme.source)
  expect(source.querySelector('[lang^="de"]')).toBeNull()
  expect(source.querySelector("[contenteditable], [class*='◆']")).toBeNull()
  expect(source.querySelector('script[type="importmap"], script#webwriter-scoped-registry, script#webwriter-canvas-viewer, script#webwriter-document-viewer')).toBeNull()
  const ids = [...source.querySelectorAll("[id]")].map(element => element.id)
  expect(new Set(ids).size).toBe(ids.length)
  const packages = [...source.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')].map(script => script.getAttribute("src")!)
  expect(packages.length).toBeGreaterThan(0)
  expect(packages.every(src => /^https:\/\/cdn\.jsdelivr\.net\/npm\/@webwriter\/[a-z-]+@\d+\.\d+\.\d+\//.test(src))).toBe(true)
  expect(source.documentElement.outerHTML).not.toContain("local-packages")
  const second = await loadExampleDocument(example.id)
  expect(second).not.toBe(source)
})

it.each(exampleDocuments)("keeps $id media in shared files that resolve to absolute site URLs", async example => {
  const source = await loadExampleDocument(example.id)
  const local = resources(source).filter(url => url!.startsWith(mediaBase))
  for(const url of local) {
    expect(url!.startsWith(`${mediaBase}${example.id}/`), url!).toBe(true)
    expect(existsSync(resolve("static-assets/assets/examples", url!.slice(mediaBase.length))), url!).toBe(true)
  }
  const embedded = [...source.querySelectorAll("[src^='data:'], [href^='data:']")].map(element => element.getAttribute("src") ?? element.getAttribute("href"))
  expect(embedded.every(url => url!.length < 12_000)).toBe(true)
})

it("keeps the original German documents for every German interface locale", async () => {
  for(const example of exampleDocuments) {
    setLanguage("en", false)
    const english = await loadExampleDocument(example.id)
    setLanguage("de", false)
    const german = await loadExampleDocument(example.id)
    expect(german.documentElement.lang).toBe("de-DE")
    expect(german.title).toBe(t(example.title))
    expect(german.title).not.toBe(english.title)
    expect(documentLayoutMode(german.body)).toBe(documentLayoutMode(english.body))
    expect([...german.body.querySelectorAll("[id]")].map(element => element.id)).toEqual([...english.body.querySelectorAll("[id]")].map(element => element.id))
    expect([...german.querySelectorAll("img[src], audio[src], script[src]")].map(element => element.getAttribute("src"))).toEqual([...english.querySelectorAll("img[src], audio[src], script[src]")].map(element => element.getAttribute("src")))
    for(const locale of ["de-AT", "de-CH"]) {
      setLanguage(locale, false)
      const regional = await loadExampleDocument(example.id)
      expect(regional.documentElement.lang).toBe(locale)
      expect(regional.documentElement.dir).toBe("ltr")
      expect(regional.documentElement.innerHTML, `${locale}/${example.id}`).toBe(german.documentElement.innerHTML)
    }
  }
})

it("translates public copy and chart labels without modifying authored structure or widget identities", () => {
  const source = new DOMParser().parseFromString(`<!doctype html><html lang="en"><head>
      <title>Try the example</title><meta name="description" content="Try the example">
      <script type="module">const untouched = "Try the example"</script>
    </head><body>
      <p>  Try the example <strong>Try the example</strong>.</p>
      <code>Try the example</code><span lang="es">Try the example</span><p translate="no">Try the example</p>
      <a href="https://example.com/untouched" id="link" style="color: red" aria-label="Try the example">Try the example</a>
      <webwriter-chart id="plot" scatter-x="1"><script type="application/json" slot="data">{"scatterDatasets":{"selected":{"axis":{"x":"Try the example"}},"sets":[{"id":"Try the example","labels":["Try the example"]}]},"activeVisualizationId":"Try the example"}</script></webwriter-chart>
      <webwriter-text solution="Try the example" placeholder="Try the example"></webwriter-text>
    </body></html>`, "text/html")
  const localized = "Prueba el ejemplo </script><img src=x>"
  translateExampleTree(source, value => value === "Try the example" ? localized : value)
  expect(source.title).toBe(localized)
  expect(source.querySelector("meta")?.getAttribute("content")).toBe(localized)
  expect(source.querySelector("p")?.firstChild?.textContent).toBe(`  ${localized} `)
  expect(source.querySelector("p strong")?.textContent).toBe(localized)
  expect(source.querySelector("a")?.getAttribute("aria-label")).toBe(localized)
  expect(source.querySelector("a")?.outerHTML).toContain('href="https://example.com/untouched" id="link" style="color: red"')
  expect([...source.querySelectorAll("code, [lang=es], [translate=no]")].map(node => node.textContent)).toEqual(Array(3).fill("Try the example"))
  expect(source.querySelector('script[type="module"]')?.textContent).toBe('const untouched = "Try the example"')
  expect(source.querySelector("webwriter-text")?.getAttribute("solution")).toBe("Try the example")
  expect(source.querySelector("webwriter-text")?.getAttribute("placeholder")).toBe(localized)
  const reopened = new DOMParser().parseFromString(source.documentElement.outerHTML, "text/html")
  expect(reopened.querySelector("img")).toBeNull()
  expect(reopened.querySelector("#plot")?.getAttribute("scatter-x")).toBe("1")
  expect(JSON.parse(reopened.querySelector("#plot script")!.textContent!)).toEqual({
    scatterDatasets: {selected: {axis: {x: localized}}, sets: [{id: "Try the example", labels: [localized]}]},
    activeVisualizationId: "Try the example",
  })
})

it("uses the current locale for opening and downloading an example and preserves the source language on fallback", async () => {
  const example = findExampleDocument("pendulum")!
  const translate = vi.spyOn(catalogSource, "exampleTextTranslator").mockImplementation(async locale =>
    locale === "ar" ? source => source === example.title ? "قس تسارع الجاذبية في غرفة معيشتك" : source
      : locale === "fr" ? source => source === example.title ? "Mesurez la gravité chez vous" : undefined : undefined)
  setLanguage("ar", false)
  const source = await loadExampleDocument(example.id)
  const saved = new DOMParser().parseFromString(source.documentElement.outerHTML, "text/html")
  expect(saved.documentElement.lang).toBe("ar")
  expect(saved.documentElement.dir).toBe("rtl")
  expect(saved.title).toBe("قس تسارع الجاذبية في غرفة معيشتك")
  expect(translate).toHaveBeenLastCalledWith("ar")

  setLanguage("fr", false)
  const fallback = await loadExampleDocument(example.id)
  expect(fallback.documentElement.lang).toBe("en")
  expect(fallback.documentElement.hasAttribute("dir")).toBe(false)
  expect(fallback.title).toBe(example.title)
  expect(translate).toHaveBeenLastCalledWith("fr")
})

it("uses the selected regional English tag when the authored English copy is shared", async () => {
  vi.spyOn(catalogSource, "exampleTextTranslator").mockResolvedValue(undefined)
  for(const locale of ["en-AU", "en-CA", "en-GB", "en-IN"]) {
    setLanguage(locale, false)
    const source = await loadExampleDocument("pendulum")
    expect(source.documentElement.lang).toBe(locale)
    expect(source.documentElement.dir).toBe("ltr")
    expect(source.title).toBe("Measure gravity in your living room")
  }
})

it("ships every authored lesson and gallery activity translation in all supported locales", async () => {
  setLanguage("en-US", false)
  const lessonCopy = new Set<string>()
  for(const example of exampleDocuments) {
    translateExampleTree(await loadExampleDocument(example.id), source => {
      lessonCopy.add(source)
      return source
    })
  }
  const galleryCopy = new Set<string>()
  const parser = new DOMParser()
  const galleryLessons = import.meta.glob<string>("../examples/[0-9][0-9]-*.html", {query: "?raw", import: "default", eager: true})
  for(const markup of Object.values(galleryLessons)) {
    translateExampleTree(parser.parseFromString(markup, "text/html"), source => {
      galleryCopy.add(source)
      return source
    })
  }
  for(const locale of Object.keys(siteLanguages) as SiteLanguage[]) {
    if(locale.startsWith("en-")) continue
    const translate = await catalogSource.exampleTextTranslator(locale)
    const required = locale.startsWith("de-") ? galleryCopy : new Set([...lessonCopy, ...galleryCopy])
    const missing = [...required].filter(source => translate?.(source) === undefined)
    expect(missing, locale).toEqual([])
  }
})

it("accepts an explicit empty fragment when the target language omits the article", () => {
  const source = new DOMParser().parseFromString("<p>The <strong>apple tree</strong></p>", "text/html")
  expect(translateExampleTree(source, copy => ({The: "", "apple tree": "ఆపిల్ చెట్టు"})[copy])).toBe(true)
  expect(source.querySelector("p")?.innerHTML).toBe(" <strong>ఆపిల్ చెట్టు</strong>")
})

it("keeps flowchart links and executable expressions when translating example widget labels and program output", () => {
  const source = new DOMParser().parseFromString(`<webwriter-flowchart graphnodes='[{"id":"start","text":"Read moisture","connections":[{"connectedToId":"end","text":"Yes"}]}]'></webwriter-flowchart>
    <webwriter-code-javascript code='const i = 1, speed = 3; console.log(\`Interval \${i}: \${speed} m/s\`); console.log("Water the plants");'></webwriter-code-javascript>`, "text/html")
  const catalog: Record<string, string> = {
    "Read moisture": "Mesurer l’humidité", "Yes": "Oui", "Water the plants": "Arroser les plantes",
    "Interval {interval}: {speed} m/s": "{speed} m/s à l’intervalle {interval} (` \${unknown})",
  }
  expect(translateExampleTree(source, text => catalog[text])).toBe(true)
  expect(JSON.parse(source.querySelector("webwriter-flowchart")!.getAttribute("graphnodes")!))
    .toEqual([{id: "start", text: "Mesurer l’humidité", connections: [{connectedToId: "end", text: "Oui"}]}])
  const log = vi.fn()
  new Function("console", source.querySelector("webwriter-code-javascript")!.getAttribute("code")!)({log})
  expect(log.mock.calls).toEqual([["3 m/s à l’intervalle 1 (` \${unknown})"], ["Arroser les plantes"]])
})

it("keeps authored caption counting and references when adding a localized label", async () => {
  const original = await loadExampleDocument("ahr-valley")
  setLanguage("fr", false)
  const french = await loadExampleDocument("ahr-valley")
  const originalCaptions = readCaptionEnumeration(original.head)!
  const translatedCaptions = readCaptionEnumeration(french.head)!
  expect(french.documentElement.lang).toBe("fr")
  expect(translatedCaptions.figure.labels.fr).toBe(t("Figure"))
  expect(translatedCaptions.table.labels.fr).toBe(t("Table"))
  expect(translatedCaptions.figure.start).toBe(originalCaptions.figure.start)
  expect(translatedCaptions.table.style).toBe(originalCaptions.table.style)
  expect([...french.querySelectorAll("figure[id], table[id]")].map(node => node.id))
    .toEqual([...original.querySelectorAll("figure[id], table[id]")].map(node => node.id))
})

it("ignores the layout of older links", async () => {
  expect(exampleDocumentLayout("unexpected-layout")).toBe("document")
  for(const layout of ["canvas", "slides", "board"] as const) {
    const source = await loadExampleDocument("pendulum", layout)
    expect(documentLayoutMode(source.body)).toBe("document")
  }
  expect(documentLayoutMode((await loadExampleDocument("food-chains", "slides")).body)).toBe("canvas")
})

it("keeps each lesson's interactive activities and media", async () => {
  const load = loadExampleDocument
  const food = await load("food-chains")
  expect(food.querySelectorAll("webwriter-advance-organizer-page")).toHaveLength(3)
  expect(food.querySelectorAll("webwriter-order-item")).toHaveLength(4)
  expect(food.querySelector("webwriter-advance-organizer-page")?.textContent).toContain("apple tree")
  const printing = await load("printing-press")
  expect(printing.querySelectorAll("webwriter-timeline")).toHaveLength(2)
  expect(printing.querySelectorAll("webwriter-timeline-event")).toHaveLength(12)
  const learning = await load("machine-learning")
  expect([...learning.querySelectorAll("iframe")].map(frame => new URL(frame.src).host)).toEqual(["learningml.org", "clustering-visualizer.web.app", "yushuosun.github.io"])
  expect([...learning.querySelectorAll("a[download]")].map(link => link.getAttribute("download"))).toEqual(["water-bottles.zip", "rucksacks.zip", "test.zip"])
  const music = await load("intervals-and-rhythms")
  expect(music.querySelectorAll("webwriter-music-score")).toHaveLength(4)
  expect(music.querySelector('script[src*="@webwriter/music-score@1.0.0/dist/widgets/webwriter-music-score.js"]')).not.toBeNull()
  expect([...music.querySelectorAll("audio[src]")].every(audio => audio.getAttribute("src")!.endsWith(".mp3"))).toBe(true)
  expect(JSON.parse(music.querySelector("webwriter-music-score script")!.textContent!).score.title).toBe("Level 1")
  const ozone = await load("ozone-hole")
  expect(ozone.querySelectorAll("webwriter-chemlab-periodic-table")).toHaveLength(2)
  expect(ozone.querySelector("webwriter-chemlab-molecule-builder")).not.toBeNull()
  expect(JSON.parse(ozone.querySelector("webwriter-chart script")!.textContent!).scatterDatasets.title).toBe("Polarity")
  const river = await load("ahr-valley")
  expect(river.querySelectorAll("webwriter-true-false")).toHaveLength(6)
  expect(river.querySelector("webwriter-map")).not.toBeNull()
  const pendulum = await load("pendulum")
  expect(pendulum.querySelector("webwriter-phet-simulation")).not.toBeNull()
  expect(JSON.parse(pendulum.querySelector("webwriter-chart script")!.textContent!).scatterDatasets.sets[0].labels[0]).toBe("Length l [m]")
  expect(pendulum.querySelector("webwriter-companion-calculator, [src*='companion-calculator'], [href*='companion-calculator']")).toBeNull()
  const heartburn = await load("heartburn")
  expect(heartburn.querySelectorAll("webwriter-chemlab")).toHaveLength(2)
})

it("only accepts known examples and pins their authored widget package versions", async () => {
  expect(findExampleDocument("../anything")).toBeUndefined()
  await expect(loadExampleDocument("https://other.example/document.html")).rejects.toThrow("could not be found")
  const getPackage = vi.fn(async ({name, version}: {name: string, version: string}) => ({name, version, members: [], scripts: [], styles: []}))
  await loadExamplePackages(await loadExampleDocument("heartburn"), {getPackage} as unknown as WebWriterPackageRegistry)
  expect(getPackage.mock.calls.map(([reference]) => reference)).toEqual([{name: "@webwriter/chemlab", version: "2.0.0"}])
  getPackage.mockClear()
  await loadExamplePackages(await loadExampleDocument("pendulum"), {getPackage} as unknown as WebWriterPackageRegistry)
  expect(getPackage.mock.calls.map(([reference]) => reference.name).sort()).toEqual(["@webwriter/chart", "@webwriter/phet-simulation"])
})
