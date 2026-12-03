import {LiveSession, liveSessionLearnerIdentity} from "./live-session"
import {connectLiveLearner} from "./live-learner"
import {language, languageDirection, loadInterfaceTranslations, t} from "./site-language"

export function startLiveLearner() {
  const rendered = Boolean(document.getElementById("webwriter-live-learner"))
  const translations = loadInterfaceTranslations()
  if(!rendered) {
    const waiting = document.querySelector('[role="status"]')
    const localize = () => {
      if(!waiting?.isConnected) return
      document.documentElement.lang = language()
      document.documentElement.dir = languageDirection(language())
      document.title = t("Joining live session")
      waiting.textContent = t("Joining live session…")
    }
    localize()
    void translations?.then(localize)
  }
  try {
    const parameters = new URL(location.href).searchParams
    const id = parameters.get("liveSession") ?? ""
    const token = parameters.get("liveToken") ?? ""
    const fragment = new URLSearchParams(new URL(location.href).hash.slice(1))
    const hostPublicKey = fragment.get("liveKey") ?? ""
    const secret = fragment.get("liveSecret") ?? ""
    const endpoint = parameters.get("liveServer") ?? ""
    const serverUrl = URL.canParse(endpoint) ? new URL(endpoint) : null
    if(!serverUrl || !["ws:", "wss:"].includes(serverUrl.protocol) || serverUrl.username || serverUrl.password) {
      throw new Error("This learner link has an invalid collaboration server")
    }
    if(hostPublicKey ? !/^[A-Za-z0-9_-]{87}$/.test(hostPublicKey) || !/^[A-Za-z0-9_-]{32}$/.test(secret) : !/^[A-Za-z0-9_-]{24,256}$/.test(token)) throw new Error("This learner link is missing its host identity")
    const session = new LiveSession({id, role: "learner", serverUrl: serverUrl.href,
      ...(hostPublicKey ? {peer: {hostPublicKey, secret}} : {token}),
      learner: liveSessionLearnerIdentity(id)})
    return connectLiveLearner(session, document, {rendered})
  }
  catch(error) {
    const alert = document.createElement("p")
    alert.setAttribute("role", "alert")
    const source = error instanceof Error ? error.message : String(error)
    alert.lang = language()
    alert.dir = languageDirection(language())
    alert.textContent = t(source)
    document.body.replaceChildren(alert)
    void translations?.then(() => {
      if(!alert.isConnected) return
      if(!rendered) document.title = t("Joining live session")
      alert.textContent = t(source)
    })
  }
}

if(import.meta.env.MODE !== "test") startLiveLearner()
