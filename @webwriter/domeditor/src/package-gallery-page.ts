import {packageNameFromPath} from "./package-gallery-route"
import {siteLanguageCatalogEvent, siteLanguageChangeEvent, t} from "./site-language"

const intro = document.querySelector<HTMLElement>(".gallery-intro")
function updatePageTitle() {
  const name = packageNameFromPath(location.pathname)
  if(intro) intro.hidden = !!name
  document.title = name ? `${name} · WebWriter` : t("Widgets · WebWriter")
}

updatePageTitle()
document.addEventListener("package-page-change", updatePageTitle)
window.addEventListener(siteLanguageChangeEvent, updatePageTitle)
window.addEventListener(siteLanguageCatalogEvent, updatePageTitle)
