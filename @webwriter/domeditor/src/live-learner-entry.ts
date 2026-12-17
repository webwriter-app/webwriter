import {LiveSession, liveSessionLearnerIdentity} from "./live-session"
import {connectLiveLearner} from "./live-learner"
import {learnerReturn} from "./live-learner-recovery"
import {editorFrameOrigin, editorHostOrigin} from "./frame-origins"
import {openInvitation, lookupInvitation, signalingURL} from "./live-invitation"
import {language, languageDirection, loadInterfaceTranslations, t} from "./site-language"

async function joinPeer(url: URL, name = "", rendered = false) {
  const id = url.searchParams.get("liveSession")!
  const fragment = new URLSearchParams(url.hash.slice(1))
  const hostPublicKey = fragment.get("liveKey")!, secret = fragment.get("liveSecret")!
  const {learner, learnerKeys, token, recovery} = await learnerReturn(id, hostPublicKey, fragment.get("return"),
    () => liveSessionLearnerIdentity(id, name, false))
  fragment.set("return", token)
  url.hash = fragment.toString()
  history.replaceState(null, "", url)
  const session = new LiveSession({id, learner, role: "learner", serverUrl: new URL(url.searchParams.get("liveServer")!).href,
    peer: {hostPublicKey, secret, learnerKeys}})
  return connectLiveLearner(session, document, {rendered, recovery})
}

function joinByCode() {
  let host: string
  try { host = editorHostOrigin() }
  catch {
    // Code entry and documents belong on the isolated learner origin.
    location.replace(new URL(location.pathname, editorFrameOrigin()).href)
    return
  }
  const endpoint = signalingURL(host)
  const form = document.createElement("form")
  form.method = "post"
  form.innerHTML = `<style>
    body { margin: 0; background: #f1f5f9; color: #173760; font: 1rem/1.5 system-ui; }
    form { box-sizing: border-box; margin: 10vh auto; padding: 2rem; background: white; border-radius: 1rem;
      width: min(92vw, 25rem); box-shadow: 0 6px 24px #17376014; }
    h1 { font-size: 1.5rem; margin-block: 0 1.25rem }
    input, button { display: block; box-sizing: border-box; font: inherit; width: 100%; padding: .7rem;
      min-height: 3rem; border: 1px solid #718199; border-radius: .45rem; margin: .25rem 0 1rem }
    #code { text-transform: uppercase; font-family: monospace; letter-spacing: .06em }
    button { background: #175ba6; color: white; font-weight: 600; cursor: pointer; margin: 1.5rem 0 0 }
    [role=alert] { color: #9f1919; margin-bottom: 0 }
  </style><h1>WebWriter</h1>
    <label for="code"></label><input id="code" name="code" autocomplete="one-time-code" spellcheck="false"
      autocorrect="off" placeholder="XXXX-XXXX-XXXX-XXXX" required maxlength="24">
    <label for="name"></label><input id="name" name="name" autocomplete="nickname" required maxlength="100" pattern=".*\\S.*">
    <button type="submit"></button><p role="alert"></p>`
  const button = form.querySelector("button")!
  const code = form.querySelector<HTMLInputElement>("#code")!
  const name = form.querySelector<HTMLInputElement>("#name")!
  const localize = () => {
    document.title = t("Join live session")
    form.querySelector('label[for="code"]')!.textContent = t("Session code")
    form.querySelector('label[for="name"]')!.textContent = t("Display name")
    button.textContent = t("Join live session")
  }
  localize()
  void loadInterfaceTranslations()?.then(() => { if(form.isConnected) localize() })
  form.onsubmit = async event => {
    event.preventDefault()
    if(button.disabled) return
    button.disabled = true
    const alert = form.querySelector("p")!
    alert.textContent = ""
    try {
      const {id, hostPublicKey, secret} = await openInvitation(code.value, lookup => lookupInvitation(endpoint, lookup))
      const url = new URL(location.href)
      url.searchParams.set("liveSession", id)
      url.searchParams.set("liveServer", endpoint.origin)
      url.hash = new URLSearchParams({liveKey: hostPublicKey, liveSecret: secret}).toString()
      await joinPeer(url, name.value.trim())
      if(form.isConnected) form.replaceChildren(document.createTextNode(t("Joining live session…")))
    }
    catch {
      alert.textContent = t("Check the session code and make sure the host is online.")
      button.disabled = false
      code.focus()
    }
  }
  document.body.replaceChildren(form)
}

export async function startLiveLearner() {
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
    if(!rendered && !parameters.has("liveSession")) return joinByCode()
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
    if(hostPublicKey) return await joinPeer(new URL(location.href), "", rendered)
    const session = new LiveSession({id, role: "learner", serverUrl: serverUrl.href, token, learner: liveSessionLearnerIdentity(id)})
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
