import {mountDocumentReader} from "../domeditor/src/document-viewer.js"
import {createAnchorPositioner} from "../domeditor/src/anchor-positioning.js"
import {creativeCommonsLicenses} from "../domeditor/src/document-head.ts"
import appIconSource from "../domeditor/static-assets/assets/app-icon-transparent.svg"
import {readTranslations} from "./translations.js"

export function mountDocument(formatReferences) {
  const script = document.head.querySelector("script#webwriter-document-viewer")
  const icon = `data:image/svg+xml,${encodeURIComponent(appIconSource)}`
  mountDocumentReader(creativeCommonsLicenses, icon, formatReferences, readTranslations(script), createAnchorPositioner)
}
