export function readTranslations(script) {
  try {
    const value = JSON.parse(script?.dataset.webwriterTranslations ?? "{}")
    if(value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(Object.entries(value).filter(([, translation]) => typeof translation === "string"))
    }
  }
  catch { /* An edited configuration can use the built-in English copy. */ }
  return {}
}
