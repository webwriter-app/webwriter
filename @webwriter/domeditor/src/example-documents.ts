import {ensureDefaultDocumentTheme} from "./document-themes"
import {language, languageDirection, loadInterfaceTranslations, t, type SiteLanguage} from "./site-language"
import {readCaptionEnumeration, writeCaptionEnumeration} from "./caption-enumeration"
import type {WebWriterPackageRegistry} from "./packages"
import {loadDocumentPackages} from "./package-dependencies"
import exampleDocuments from "./example-documents.json"
import type {DocumentLayoutMode} from "./document-layout"
import {exampleTextTranslator} from "./example-catalogs"
import {translateExampleTree} from "./example-localization"

export {exampleDocuments}

export type ExampleDocument = typeof exampleDocuments[number]
const sources = import.meta.glob("../examples/subjects/**/*.html", {query: "?raw", import: "default"}) as Record<string, () => Promise<string>>

/** Media shared by localized versions lives in the site's public assets. */
const exampleMediaPath = "/assets/examples/"

export const findExampleDocument = (id: string | null) => exampleDocuments.find(example => example.id === id)

/** Older links may still carry a layout; examples now keep the layout they were authored in. */
export const exampleDocumentLayout = (value: string | null): DocumentLayoutMode =>
  value === "canvas" || value === "slides" || value === "board" ? value : "document"

/** Shared media must keep working in preview frames and downloaded copies. */
function resolveExampleMedia(source: Document) {
  const base = new URL(`${import.meta.env.BASE_URL}assets/examples/`, location.href)
  for(const element of source.querySelectorAll(`[src^="${exampleMediaPath}"], [href^="${exampleMediaPath}"], [poster^="${exampleMediaPath}"]`)) {
    for(const name of ["src", "href", "poster"]) {
      const value = element.getAttribute(name)
      if(value?.startsWith(exampleMediaPath)) element.setAttribute(name, new URL(value.slice(exampleMediaPath.length), base).href)
    }
  }
}

async function localizeExampleCaptions(source: Document, locale: SiteLanguage) {
  const config = readCaptionEnumeration(source.head)
  if(!config || locale.startsWith("en-")) return
  await loadInterfaceTranslations(locale)
  const base = locale.split("-")[0]
  config.figure.labels[locale] ??= config.figure.labels[base] ?? t("Figure", {}, locale)
  config.table.labels[locale] ??= config.table.labels[base] ?? t("Table", {}, locale)
  writeCaptionEnumeration(source.head, config)
}

/** Only bundled, curated documents can be opened by an example link. */
export async function loadExampleDocument(id: string, _layout?: DocumentLayoutMode): Promise<Document> {
  const example = findExampleDocument(id)
  const locale = language()
  const authored = example && (sources[`../examples/subjects/${locale}/${example.id}.html`]
    ?? sources[`../examples/subjects/${locale.split("-")[0]}/${example.id}.html`])
  const load = authored ?? (example && sources[`../examples/subjects/${example.id}.html`])
  if(!load) throw new Error("This example could not be found.")
  const [html, translate] = await Promise.all([load(), authored ? undefined : exampleTextTranslator(locale)])
  const source = new DOMParser().parseFromString(html, "text/html")
  const translated = translate && translateExampleTree(source, translate)
  if(authored || translated || locale.startsWith("en-")) {
    source.documentElement.lang = locale
    source.documentElement.dir = languageDirection(locale)
    if(translated) await localizeExampleCaptions(source, locale)
  }
  ensureDefaultDocumentTheme(source)
  resolveExampleMedia(source)
  return source
}

/** Resolve example packages while keeping preview assets limited to used widgets. */
export async function loadExamplePackages(source: Document, registry?: WebWriterPackageRegistry) {
  const {galleryPreviewPackages} = await import("./widget-gallery")
  return galleryPreviewPackages(source, await loadDocumentPackages(source, registry))
}
