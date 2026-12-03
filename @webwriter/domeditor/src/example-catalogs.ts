import type {SiteLanguage} from "./site-locales"

const catalogs = import.meta.glob<Record<string, string>>("./locales/examples/*.json", {import: "default"})

export async function exampleTextTranslator(locale: SiteLanguage) {
  const load = catalogs[`./locales/examples/${locale}.json`]
  const catalog = await load?.().catch(() => undefined)
  if(catalog && Object.keys(catalog).length) {
    return (source: string) => Object.hasOwn(catalog, source) ? catalog[source] : undefined
  }
}
