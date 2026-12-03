/**
 * WebWriter's editor for other pages (edumix shows its materials so). A page
 * imports `<WebWriter>/embed/dom-editor.js`, awaits `ready`, then creates the
 * element:
 *
 *   const {ready} = await import("https://webwriter.example/embed/dom-editor.js")
 *   await ready
 *   const editor = document.createElement("dom-editor")
 *   editor.embedded = true
 *   editor.saveHandler = async ({content}) => { ...the page saves it... }
 *   editor.addEventListener("dirty-change", event => ...event.detail.dirty...)
 *   editor.closeLabel = "Back to the lesson" // a close button beside Preview
 *   editor.addEventListener("close", () => ...close the editor...)
 *   container.append(editor)
 *   await editor.loadDocument(html, {name: "Fractions"})
 *   await editor.showPreview() // optional: to read it first, as Preview shows it
 *
 * The page opens and saves the document; WebWriter leaves the page's address,
 * sign-in and unload alone (`embedded`, components/dom-editor.ts). The editor
 * frames stay on WebWriter's editor origin, and they serve the page only when
 * it is the edumix this deployment is configured for (frame-origins.ts).
 */
import type {DomEditor, EmbeddedAIService, EmbeddedSave} from "./components/dom-editor"
import {embedFromApp} from "./frame-origins"
import {loadInterfaceTranslations} from "./site-language"

export type {DomEditor, EmbeddedAIService, EmbeddedSave}

/** WebWriter's own application: where this module, its settings and its frames come from. */
const app = new URL(import.meta.env.BASE_URL, import.meta.url)

/** The deployment's settings (APP_ORIGIN, EDITOR_ORIGIN, EDUMIX_URL), as WebWriter's own pages load them. */
async function loadRuntimeConfig() {
  if(globalThis.webwriterRuntimeConfig) return
  try { await import(/* @vite-ignore */ new URL("runtime-config.js", app).href) }
  catch { /* Without it, the build-time VITE_* settings apply. */ }
}

/** Resolves to the `<dom-editor>` class once the element is defined. */
export const ready: Promise<typeof DomEditor> = (async () => {
  // Settings first: modules read some of them as they load.
  await loadRuntimeConfig()
  embedFromApp(app.href)
  const [{DomEditor}] = await Promise.all([import("./components/dom-editor"), loadInterfaceTranslations()])
  return DomEditor
})()
