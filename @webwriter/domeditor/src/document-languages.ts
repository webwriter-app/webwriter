import {documentLanguages} from "../../widget/document-languages.js"

export {documentLanguages}

const documentLocales = documentLanguages.map(({code}) => ({code, locale: new Intl.Locale(code)}))

/** Match browser preferences to the catalogue while returning the authored tag as listed. */
export function preferredDocumentLanguage(preferences: readonly string[]) {
  for(const preference of preferences) {
    let locale: Intl.Locale
    try {
      locale = new Intl.Locale(preference.replaceAll("_", "-"))
    }
    catch {
      continue
    }
    const exact = documentLocales.find(option => option.locale.baseName === locale.baseName)
    if(exact) return exact.code
    const {language, script, region} = locale.maximize()
    const variants = documentLocales.filter(option => option.locale.language === language)
    const match = variants.find(option => option.locale.region === region)
      ?? variants.find(option => option.locale.script === script)
      ?? variants[0]
    if(match) return match.code
  }
  return "en-US"
}
