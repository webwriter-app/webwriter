import {discoverHostBackend, probeDevelopmentBackend} from "./backend-client"
import {editorFrameOrigin} from "./frame-origins"
import {liveLearnerURL} from "./page-routing"
import {language, loadInterfaceTranslations, siteLanguageChangeEvent, syncLanguagePreference, t} from "./site-language"

function showStartupError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  const alert = document.createElement("p")
  alert.setAttribute("role", "alert")
  alert.textContent = message
  document.body.replaceChildren(alert)
}

function localizeEditorPage() { document.documentElement.lang = language() }

export async function startEditorPage() {
  const current = new URL(location.href)
  const translations = loadInterfaceTranslations()
  if(current.searchParams.has("liveSession")) {
    try {
      let serverUrl = current.searchParams.get("liveServer") ?? undefined
      if(!serverUrl) {
        const signal = AbortSignal.timeout(5000)
        const session = await discoverHostBackend(signal) ?? await probeDevelopmentBackend(signal)
        serverUrl = session?.collaborationUrl
      }
      if(!serverUrl) {
        await translations
        throw new Error(t("Could not find the collaboration server for this learner link."))
      }
      const learner = liveLearnerURL(current, editorFrameOrigin(), import.meta.env.BASE_URL, serverUrl)
      learner.searchParams.set("lang", language())
      location.replace(learner.href)
    }
    catch(error) {showStartupError(error)}
    return
  }
  try {
    localizeEditorPage()
    window.addEventListener(siteLanguageChangeEvent, localizeEditorPage)
    window.addEventListener("storage", syncLanguagePreference)
    await Promise.all([import("./components/dom-editor"), translations])
    const editor = document.createElement("dom-editor") as import("./components/dom-editor").DomEditor
    const frame = current.searchParams.has("set-editor") ? window.frameElement : null
    if(frame) editor.embedded = true
    document.body.append(editor)
    frame?.dispatchEvent(new Event("set-editor-ready"))
  }
  catch(error) {showStartupError(error)}
}

if(import.meta.env.MODE !== "test") void startEditorPage()
