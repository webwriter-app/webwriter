import {documentLanguages} from "./document-languages"

let cachedLocale: string | undefined
let cachedOptions: {code: string, label: string}[]

export function galleryLanguageOptions(locale: string) {
  if(cachedLocale === locale) return cachedOptions
  const names = new Intl.DisplayNames([locale], {type: "language", fallback: "none", languageDisplay: "standard"})
  cachedOptions = documentLanguages.map(({code, name}) => {
    // Intl aliases Montenegrin to Serbian (Montenegro).
    const label = locale === "en" || locale.startsWith("en-") || code === "cnr" ? name : names.of(code) ?? name
    return {code, label}
  }).sort((a, b) => a.label.localeCompare(b.label, locale))
  cachedLocale = locale
  return cachedOptions
}
