import {canvasFallbackId, mountCanvasReader} from "../domeditor/src/canvas-viewer.js"
import {createLayoutPrint} from "../domeditor/src/document-layout-print.js"
import {readTranslations} from "./translations.js"

import {canvasSnapshotLoader} from "./canvas-snapshot-loader.js"

const script = document.head.querySelector("script#webwriter-canvas-viewer")
const fallback = document.head.querySelector(`style#${canvasFallbackId}`)?.sheet
let reader
if(fallback) fallback.disabled = true
try {
  reader = mountCanvasReader(canvasSnapshotLoader(script), readTranslations(script))
}
finally {
  if(fallback && !reader) fallback.disabled = false
}
createLayoutPrint(document)
