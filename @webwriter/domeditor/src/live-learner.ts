import {connectGameWidgets} from "./live-game"
import {previewFrameHTML} from "./frame-document"
import {editorHostOrigin} from "./frame-origins"
import {openFrameLinksInNewTabs} from "./frame-links"
import {applyPreviewWidgetSnapshot, LivePreview, previewElementAtPath, previewElementPath} from "./live-preview"
import type {LearnerRecovery, LearnerWork} from "./live-learner-recovery"
import type {LiveSession} from "./live-session"
import {stripLiveSolutionHTML} from "./live-session-solutions"
import {markEditorOnlyNode, widgetLookupForTags} from "./editor-artifacts"
import {packageWidgetSchemaDefinitions} from "./packages"
import {hydrateDistributionInstructions} from "./distribution-dom"
import {mountDocumentReader, type DocumentReader} from "./document-viewer.js"
import {createAnchorPositioner} from "./anchor-positioning.js"
import {creativeCommonsLicenses} from "./document-head"
import {translationsFor} from "./site-translations"
import {language, languageDirection, loadInterfaceTranslations, t} from "./site-language"

function showSessionPaused(root: Document) {
  const appendix = root.body.shadowRoot ?? root.body.attachShadow({mode: "open"})
  if(!appendix.querySelector("slot:not([name])")) appendix.prepend(root.createElement("slot"))
  const style = root.createElement("style")
  style.textContent = `
    .live-session-paused {
      padding: 20px 24px; border: 1px solid #bfdbfe; border-radius: 10px;
      background: #eff6ff; color: #173760; box-shadow: 0 4px 20px rgb(15 23 42 / 16%);
      font: 14px/1.5 system-ui, sans-serif; text-align: start; overscroll-behavior: contain;
    }
    .live-session-paused::backdrop {
      background: rgb(15 23 42 / 36%); overflow: hidden; overscroll-behavior: contain;
    }
    .live-session-paused h1 { margin: 0; font: 600 18px/1.4 system-ui, sans-serif; }
    .live-session-paused p { margin: 4px 0 0; }
  `
  const notice = root.createElement("dialog")
  notice.className = "live-session-paused"
  notice.lang = language()
  notice.dir = languageDirection(language())
  const title = root.createElement("h1"), message = root.createElement("p")
  title.id = "live-pause-title"
  message.id = "live-pause-description"
  const localize = () => {
    title.textContent = t("Session paused")
    message.textContent = t("Wait for the host to resume the session.")
  }
  localize()
  void loadInterfaceTranslations()?.then(() => { if(notice.isConnected) localize() })
  notice.setAttribute("aria-labelledby", title.id)
  notice.setAttribute("aria-describedby", message.id)
  notice.setAttribute("closedby", "none")
  const preventCancel = (event: Event) => event.preventDefault()
  notice.addEventListener("cancel", preventCancel)
  notice.append(title, message)
  appendix.append(style, notice)
  notice.showModal()
  return () => {
    notice.removeEventListener("cancel", preventCancel)
    notice.close()
    notice.remove()
    style.remove()
  }
}

function showSessionEnded(root: Document) {
  const appendix = root.body.shadowRoot ?? root.body.attachShadow({mode: "open"})
  if(!Array.from(appendix.children).some(element => element.matches("slot:not([name])"))) {
    appendix.prepend(root.createElement("slot"))
  }
  const style = root.createElement("style")
  style.textContent = `
    .◆live-session-ended {
      display: grid; grid-template-columns: 1fr auto; gap: 4px 16px;
      position: fixed; inset: auto 16px 20px; margin: 0 auto;
      box-sizing: border-box; width: min(36rem, calc(100vw - 32px));
      padding: 16px 20px; border: 1px solid #bfdbfe; border-radius: 10px;
      background: #eff6ff; color: #173760; box-shadow: 0 4px 20px rgb(15 23 42 / 16%);
      font: 14px/1.5 system-ui, sans-serif; text-align: start; z-index: 2147483647;
    }
    .◆live-session-ended h2 { margin: 0; align-self: center; font: 600 18px/1.4 system-ui, sans-serif; }
    .◆live-session-ended p { margin: 0; grid-column: 1 / -1; }
    .◆live-session-ended button {
      padding: 6px 10px; border: 1px solid #bfdbfe; border-radius: 6px;
      background: white; color: inherit; font: inherit; cursor: pointer;
    }
    .◆live-session-ended button:hover { background: #dbeafe; }
    .◆live-session-ended button:focus-visible { outline: 2px solid #173760; outline-offset: 2px; }
    @media print { .◆live-session-ended { display: none; } }
  `
  const notice = root.createElement("aside")
  notice.className = "◆live-session-ended"
  notice.lang = language()
  notice.dir = languageDirection(language())
  notice.setAttribute("role", "status")
  notice.setAttribute("aria-live", "polite")
  notice.setAttribute("aria-atomic", "true")
  const title = root.createElement("h2")
  const dismiss = root.createElement("button")
  dismiss.type = "button"
  const message = root.createElement("p")
  const localize = () => {
    title.textContent = t("Session ended")
    dismiss.textContent = t("Dismiss")
    message.textContent = t("The host has stopped this live session. Your activity is no longer being shared. You can keep viewing this document.")
  }
  localize()
  const remove = () => {
    dismiss.removeEventListener("click", remove)
    notice.remove()
    style.remove()
  }
  dismiss.addEventListener("click", remove)
  notice.append(title, dismiss, message)
  appendix.append(style, notice)
  void loadInterfaceTranslations()?.then(() => { if(notice.isConnected) localize() })
  if(typeof notice.showPopover === "function") {
    notice.popover = "manual"
    try { notice.showPopover() }
    catch { notice.removeAttribute("popover") }
  }
  return remove
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

// Native control values need not appear in serialized HTML. Restore only a
// matching control, never replace the document or inject saved page scripts.
function captureControls(root: Document): LearnerWork["controls"] {
  const controls: LearnerWork["controls"] = []
  for(const field of root.body.querySelectorAll<Control>("input, textarea, select")) {
    if(["file", "password", "hidden", "button", "submit", "reset", "image"].includes(field.type)
      || /password|one-time-code|cc-/.test(field.autocomplete)) continue
    const path = previewElementPath(field, root)
    if(!path) continue
    const value = field.localName === "select" ? Array.from((field as HTMLSelectElement).selectedOptions, option => option.index)
      : field.type === "checkbox" || field.type === "radio" ? (field as HTMLInputElement).checked : field.value
    controls.push({path, tag: field.localName, type: field.type, name: field.name, id: field.id, value})
  }
  return controls
}

function restoreWork(root: Document, work: LearnerWork) {
  for(const widget of work.widgets) {
    try { applyPreviewWidgetSnapshot(root, widget) }
    catch { /* An unavailable widget must not block other answers. */ }
  }
  for(const {path, tag, type, name, id, value} of work.controls) {
    const field = previewElementAtPath(path, root) as Control | null
    if(!field || field.localName !== tag || field.type !== type || field.name !== name || field.id !== id) continue
    if(Array.isArray(value)) {
      for(const option of (field as HTMLSelectElement).options) option.selected = value.includes(option.index)
    }
    else if(typeof value === "boolean") (field as HTMLInputElement).checked = value
    else field.value = value
  }
}

/** Mount the session's active document directly in the learner's top-level page. */
export function connectLiveLearner(session: LiveSession, root: Document = document, options: {rendered?: boolean, recovery?: LearnerRecovery} = {}) {
  const view = root.defaultView
  if(!view) throw new Error("A learner document needs a browser window")
  const entry = root.getElementById("webwriter-live-learner")
  let isWidget = widgetLookupForTags((entry?.getAttribute("data-widget-tags") ?? "").split(" "))
  const preview = new LivePreview(element => isWidget(element))
  let rendered = Boolean(options.rendered)
  let renderedKey = session.documentKey
  // Keep the actual nodes, including native control values and widget instances.
  // Keys are opaque and distinct even when two documents have identical HTML.
  const work = new Map<string, {head: Node[], body: Node[], top: number}>()
  const {recovery} = options
  let loading: string | undefined
  let disconnected = false
  let disconnectGames: (() => void) | undefined
  let disconnectLinks: (() => void) | undefined
  let removeSessionEnded: (() => void) | undefined
  let removePause: (() => void) | undefined
  let reader: DocumentReader | null = null
  const observe = () => {
    preview.observeLearner({contentWindow: view}, root, step => {
      if(session.status === "stopped" || session.paused || renderedKey !== session.documentKey) return
      session.publish(step)
      const key = renderedKey
      if(key && recovery && step.widgets && !step.htmlCheckpoint) {
        void recovery.save(key, {controls: captureControls(root), widgets: step.widgets, top: view.scrollY},
          sealed => session.backupLearner(key, sealed))
      }
    })
  }
  const track = () => {
    hydrateDistributionInstructions(root)
    disconnectGames = connectGameWidgets(session, root)
    disconnectLinks = openFrameLinksInNewTabs(view as Window & typeof globalThis)
    if(!session.paused) observe()
    if(root === document) {
      reader = mountDocumentReader(creativeCommonsLicenses, `${import.meta.env.BASE_URL}assets/app-icon-transparent.svg`,
        null, translationsFor(root.documentElement.lang), createAnchorPositioner)
    }
  }
  const sync = (restored?: LearnerWork) => {
    if(disconnected) return
    if(session.status === "stopped") {
      void recovery?.end()
      if(!rendered) {
        const status = root.createElement("p")
        status.setAttribute("role", "status")
        status.textContent = t("This live session has ended.")
        root.body.replaceChildren(status)
        void loadInterfaceTranslations()?.then(() => { if(status.isConnected) status.textContent = t("This live session has ended.") })
      }
      stopTracking()
      if(rendered && !removeSessionEnded) removeSessionEnded = showSessionEnded(root)
      return
    }
    if(!session.baseHTML && !rendered) return
    if(rendered && renderedKey === session.documentKey) {
      if(session.paused && !removePause) {
        preview.disconnect()
        removePause = showSessionPaused(root)
      }
      else if(!session.paused && removePause) {
        removePause()
        removePause = undefined
        observe()
      }
      return
    }
    if(!session.baseHTML) return
    const key = session.documentKey
    if(key && recovery && !work.has(key) && !restored) {
      if(loading === key) return
      loading = key
      void recovery.read(key, session.learnerCheckpoint).then(snapshot => {
        if(loading !== key || disconnected) return
        loading = undefined
        if(session.documentKey === key) sync(snapshot ?? {controls: [], widgets: [], top: 0})
      })
      return
    }
    const source = new DOMParser().parseFromString(session.baseHTML, "text/html")
    const dependencies = session.previewDependencies ?? {packages: [], importMap: null}
    isWidget = widgetLookupForTags(packageWidgetSchemaDefinitions(dependencies.packages).map(widget => widget.tagName))
    const html = previewFrameHTML(source, {
      bridgeNonce: "", entryURL: "", standalone: true,
      hostOrigin: editorHostOrigin(view.location), frameOrigin: view.location.origin,
      executeScripts: import.meta.env.MODE !== "test",
      ...dependencies,
    })
    const prepared = new DOMParser().parseFromString(html, "text/html")
    // track() owns the reader and tears it down on switches. Executing a
    // second exported copy would leave its controls behind on every visit.
    prepared.head.querySelector("script#webwriter-document-viewer")?.remove()
    const bootstrap = new Set<Node | null>([prepared.head.querySelector("base")])
    if(!prepared.head.querySelector('meta[name="viewport"]')) {
      const viewport = prepared.createElement("meta")
      viewport.name = "viewport"
      viewport.content = "width=device-width, initial-scale=1"
      prepared.head.prepend(viewport)
      bootstrap.add(viewport)
    }
    const referrer = prepared.createElement("meta")
    referrer.name = "referrer"
    referrer.content = "no-referrer"
    prepared.head.prepend(referrer)
    bootstrap.add(referrer)
    if(rendered) {
      preview.disconnect()
      disconnectGames?.()
      disconnectLinks?.()
      reader?.destroy()
      removePause?.()
      removePause = undefined
      if(renderedKey) work.set(renderedKey, {
        head: Array.from(root.head.childNodes), body: Array.from(root.body.childNodes), top: view.scrollY,
      })
    }
    renderedKey = session.documentKey
    const saved = renderedKey ? work.get(renderedKey) : undefined
    if(renderedKey) work.delete(renderedKey)
    if(prepared.doctype) {
      const doctype = root.importNode(prepared.doctype, true)
      if(root.doctype) root.replaceChild(doctype, root.doctype)
      else root.insertBefore(doctype, root.documentElement)
    }
    else if(root.doctype) root.removeChild(root.doctype)
    for(const [target, replacement] of [[root.documentElement, prepared.documentElement], [root.head, prepared.head], [root.body, prepared.body]]) {
      for(const attribute of Array.from(target.attributes)) target.removeAttributeNode(attribute)
      for(const attribute of Array.from(replacement.attributes)) target.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
    }
    root.head.replaceChildren(...(saved?.head ?? Array.from(prepared.head.childNodes, node => {
      const copy = root.importNode(node, true)
      return bootstrap.has(node) ? markEditorOnlyNode(copy as Element) : copy
    })))
    root.body.replaceChildren(...(saved?.body ?? Array.from(prepared.body.childNodes, node => root.importNode(node, true))))
    root.designMode = "off"
    rendered = true
    if(restored && !saved) {
      const work = {...restored, widgets: restored.widgets.flatMap(widget => {
        try {
          return [typeof widget.html === "string" ? {...widget, html: stripLiveSolutionHTML(widget.html, true)} : widget]
        }
        catch { return [] }
      })}
      restoreWork(root, work)
      if(renderedKey && recovery && (restored.widgets.length || restored.controls.length)) {
        const key = renderedKey
        void recovery.save(key, work, sealed => session.backupLearner(key, sealed))
      }
    }
    if(renderedKey) view.scrollTo(0, saved?.top ?? restored?.top ?? 0)
    track()
    if(session.paused) removePause = showSessionPaused(root)
    if(saved) return
    // DOMParser scripts remain inert after import. Activate only the trusted
    // assets installed by previewFrameHTML, in import-map/registry/module order.
    for(const inert of Array.from(root.head.querySelectorAll("script"))) {
      const script = root.createElement("script")
      for(const attribute of Array.from(inert.attributes)) script.setAttribute(attribute.name, attribute.value)
      script.textContent = inert.textContent
      script.async = false
      inert.replaceWith(script)
    }
  }
  const unsubscribe = session.onChange(() => sync())
  // Browsers require their own confirmation for reload, tab close and back.
  const beforeUnload = (event: BeforeUnloadEvent) => {
    if(session.status === "stopped") return
    event.preventDefault()
    event.returnValue = ""
  }
  const stopTracking = () => {
    disconnected = true
    unsubscribe()
    disconnectGames?.()
    preview.disconnect()
    disconnectLinks?.()
    removePause?.()
    removePause = undefined
    work.clear()
    view.removeEventListener("beforeunload", beforeUnload)
    session.destroy()
  }
  const disconnect = () => {
    stopTracking()
    reader?.destroy()
    removeSessionEnded?.()
    removeSessionEnded = undefined
    view.removeEventListener("pagehide", disconnect)
  }
  view.addEventListener("pagehide", disconnect)
  view.addEventListener("beforeunload", beforeUnload)
  try {
    if(rendered) track()
    sync()
  }
  catch(error) {disconnect(); throw error}
  return disconnect
}
