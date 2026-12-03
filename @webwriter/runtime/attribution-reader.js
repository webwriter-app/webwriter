import {mountAttributionReader} from "../domeditor/src/attribution.js"
import {createAnchorPositioner} from "../domeditor/src/anchor-positioning.js"
import {creativeCommonsLicenses} from "../domeditor/src/document-head.ts"
import {readTranslations} from "./translations.js"

const script = document.head.querySelector("script#webwriter-attribution-reader")
mountAttributionReader(creativeCommonsLicenses, createAnchorPositioner, readTranslations(script))
