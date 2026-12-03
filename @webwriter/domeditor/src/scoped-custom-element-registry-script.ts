import {markEditorOnlyNode} from "./editor-artifacts"
import runtime from "virtual:layout-runtime-bundles"

/** Creates the standalone scoped-registry adapter required before widget scripts. */
export function scopedCustomElementRegistryScript(root: Document, editorOnly = false, src?: string) {
  const script = root.createElement("script")
  script.id = "webwriter-scoped-registry"
  if(editorOnly) markEditorOnlyNode(script)
  const {source, integrity} = runtime.assets["scoped-registry"]
  if(src) {
    // Deferred classic scripts and ordered modules share the parser's execution queue.
    script.defer = true
    script.setAttribute("integrity", integrity)
    script.crossOrigin = "anonymous"
    script.setAttribute("referrerpolicy", "no-referrer")
    script.src = src
  }
  else script.textContent = source.replace(/<\/script/gi, "<\\/script")
  return script
}
