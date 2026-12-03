import {loadRuntimeScript} from "./load-runtime-script.js"

export function canvasSnapshotLoader(script) {
  // The offline and preview exports place the snapshot loader in the enclosing script.
  if(typeof loadCanvasSnapdom === "function") return loadCanvasSnapdom
  const src = script?.dataset.webwriterSnapshotSrc
  const integrity = script?.dataset.webwriterSnapshotIntegrity
  if(src && integrity) {
    return () => loadRuntimeScript(document.body.shadowRoot, src, integrity, "webwriter-canvas-snapshot", "low")
  }
}
