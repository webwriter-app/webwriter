export const siteLanguages = {
  "en-US": "English (United States)",
  "en-GB": "English (United Kingdom)",
  "en-CA": "English (Canada)",
  "en-AU": "English (Australia)",
  "en-IN": "English (India)",
  fr: "Français",
  es: "Español",
  "de-DE": "Deutsch (Deutschland)",
  "de-AT": "Deutsch (Österreich)",
  "de-CH": "Deutsch (Schweiz)",
  "pt-PT": "Português (Portugal)",
  "pt-BR": "Português (Brasil)",
  ru: "Русский",
  it: "Italiano",
  pl: "Polski",
  "zh-Hans": "简体中文",
  "zh-Hant": "繁體中文",
  hi: "हिन्दी",
  ar: "العربية",
  bn: "বাংলা",
  ur: "اردو",
  id: "Bahasa Indonesia",
  fa: "فارسی",
  ja: "日本語",
  te: "తెలుగు",
  tr: "Türkçe",
  vi: "Tiếng Việt",
  ko: "한국어",
  bg: "Български",
  hr: "Hrvatski",
  cs: "Čeština",
  da: "Dansk",
  nl: "Nederlands",
  et: "Eesti",
  fi: "Suomi",
  el: "Ελληνικά",
  hu: "Magyar",
  ga: "Gaeilge",
  lv: "Latviešu",
  lt: "Lietuvių",
  mt: "Malti",
  ro: "Română",
  sk: "Slovenčina",
  sl: "Slovenščina",
  sv: "Svenska",
  nb: "Norsk bokmål",
  nn: "Norsk nynorsk",
  is: "Íslenska",
  uk: "Українська",
  sr: "Српски",
  sq: "Shqip",
  mk: "Македонски",
  bs: "Bosanski",
  cnr: "Crnogorski",
  lb: "Lëtzebuergesch",
  be: "Беларуская",
  ca: "Català",
  gl: "Galego",
  ms: "Bahasa Melayu",
  he: "עברית",
} as const

export type SiteLanguage = keyof typeof siteLanguages
export const defaultSiteLanguage: SiteLanguage = "en-US"

const exactLanguages = new Map(Object.keys(siteLanguages).map(code => [code.toLowerCase(), code as SiteLanguage]))
const defaultVariants: Record<string, SiteLanguage> = {en: defaultSiteLanguage, de: "de-DE", pt: "pt-BR", no: "nb"}
const rightToLeftLanguages = new Set<SiteLanguage>(["ar", "fa", "he", "ur"])

export function supportedLanguage(value: string | null | undefined): SiteLanguage | undefined {
  const tag = value?.trim().replaceAll("_", "-")
  if(!tag) return
  // Match first so Intl's canonical alias for cnr (sr-ME) cannot hide it.
  const exact = exactLanguages.get(tag.toLowerCase())
  if(exact) return exact
  try {
    const locale = new Intl.Locale(tag)
    const {language, region} = locale
    if(language === "zh") return locale.maximize().script === "Hant" ? "zh-Hant" : "zh-Hans"
    if(language === "sr" && region === "ME") return "cnr"
    return exactLanguages.get(locale.baseName.toLowerCase())
      ?? exactLanguages.get(`${language}-${region?.toLowerCase()}`)
      ?? exactLanguages.get(language)
      ?? (Object.hasOwn(defaultVariants, language) ? defaultVariants[language] : undefined)
  } catch { return undefined }
}

export function languageDirection(locale: SiteLanguage): "rtl" | "ltr" {
  return rightToLeftLanguages.has(locale) ? "rtl" : "ltr"
}
