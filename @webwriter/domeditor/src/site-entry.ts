import {language, languageDirection, loadInterfaceTranslations, siteLanguageCatalogEvent, siteLanguageChangeEvent, syncLanguagePreference, translateSiteTree} from "./site-language"
import {openFrameLinksInNewTabs} from "./frame-links"
import "./components/site-language-switcher"

openFrameLinksInNewTabs(window, {externalPagesOnly: true})

let editorPreload: Promise<unknown> | undefined
function preloadEditor(event: Event) {
  const link = event.composedPath().find(target => target instanceof HTMLAnchorElement)
  if(!(link instanceof HTMLAnchorElement) || link.origin !== location.origin || link.pathname !== "/editor/") return
  // Warm the same lazy UI as editor-page without mounting an editor or opening a session.
  editorPreload ??= import("./components/dom-editor").catch(() => {editorPreload = undefined})
}
document.addEventListener("pointerover", preloadEditor)
document.addEventListener("focusin", preloadEditor)

function localizePage() {
  const docs = document.getElementById("docs-site-entry") !== null
  const locale = language()
  const direction = languageDirection(locale)
  document.documentElement.lang = docs ? "en" : locale
  document.documentElement.dir = docs ? "ltr" : direction
  const roots = docs ? document.querySelectorAll(".site-header, .site-footer, .skip-link") : [document]
  for(const root of roots) {
    translateSiteTree(root)
    if(root instanceof HTMLElement) {
      root.lang = locale
      root.dir = direction
    }
  }
}
localizePage()
window.addEventListener(siteLanguageChangeEvent, localizePage)
window.addEventListener(siteLanguageCatalogEvent, localizePage)
window.addEventListener("storage", syncLanguagePreference)
void loadInterfaceTranslations()
