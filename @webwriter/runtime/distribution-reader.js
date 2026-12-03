import {canvasSnapshotLoader} from "./canvas-snapshot-loader.js"
import {loadRuntimeScript} from "./load-runtime-script.js"
import {readTranslations} from "./translations.js"

function readWidgets(script) {
  try {
    const widgets = JSON.parse(script?.dataset.webwriterWidgets ?? "[]")
    if(Array.isArray(widgets)) return widgets.filter(widget => typeof widget?.tagName === "string")
  }
  catch { /* The reader can start with native elements. */ }
  return []
}

// The build embeds the core ahead of this bootstrap in the same module.
const script = document.head.querySelector("script#webwriter-distribution-reader")
const context = distributionReader.mountDistributionReader(document, {
  widgets: readWidgets(script),
  loadCanvasSnapdom: canvasSnapshotLoader(script),
}, readTranslations(script))

if(context) {
  const src = script?.dataset.webwriterInsertSrc
  const integrity = script?.dataset.webwriterInsertIntegrity
  if(typeof distributionAction !== "undefined") distributionAction.install(context)
  else if(src && integrity) {
    loadRuntimeScript(context.controls.getRootNode(), src, integrity, "webwriter-distribution-insert").then(install => {
      if(context.controls.isConnected) install(context)
    }).catch(error => console.warn("Could not load the WebWriter insertion controls.", error))
  }
}
