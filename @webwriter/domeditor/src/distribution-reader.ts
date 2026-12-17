import {installReaderMarks} from "./distribution-marks"
import {applyUpdate, encodeStateAsUpdate, encodeStateVector} from "yjs"
import {SharedDOMDoc} from "./domdoc"
import {DOMEditor, type DOMEditorOptions} from "./domeditor-core"
import {$, adjacentElement, isAppendixInteraction, isCaretAtBoundary, isWidgetShadowInteraction, isFormControlInteraction, pathFromNode} from "./utility"
import {WidgetDataStorage} from "./widget-data-storage"
import {effectiveDistribution, hydrateDistributionInstructions, readDistributionConfigs} from "./distribution-dom"
import {authoredFigureIds, distributionFragment, distributionSnapshot} from "./distribution-snapshot"
import {canWrapDistributionFigure, isInlineFormula, validateDistributionChange} from "./distribution-validation.js"
import type {DistributionConfig, DistributionPermission} from "./distribution.js"
import {registerFrameArtifacts, widgetLookupForTags} from "./editor-artifacts"
import {language, languageDirection, setReaderLanguage, t} from "./site-language"
import {canvasFallbackId} from "./canvas-viewer.js"
import {installReaderKeyboards} from "./distribution-keyboards"
import {installReaderToolbox} from "./distribution-toolbox"

export const distributionReaderCopy = [
  "Insert elements",
  "Insertable elements",
  "This change is not permitted. The accepted document was restored.",
  "Move or delete content inside this editing region.",
  "Group editing requires a connected session.",
  "Changes are only available in memory.",
  "IndexedDB is unavailable; widget changes remain in memory",
  "Reader palette",
  "Select an insertion container outside the widget.",
  "Insert",
] as const

export type DistributionReaderContext = {
  root: Document
  readonly editor: DOMEditor | null
  controls: HTMLElement
  selected: () => Element | null
  policy: (element?: Element | null) => DistributionConfig | null
  allows: (permission: DistributionPermission, element?: Element | null) => boolean
  mutate: (operation: () => void, element?: Element | null) => boolean
  listen: (target: EventTarget, type: string, listener: EventListener) => void
  t: (source: typeof distributionReaderCopy[number]) => string
  message: (text: string) => void
  destroy: () => void
}

/** The standalone reader mounts the shared editing controls directly in its appendix. */
export function mountDistributionReader(root: Document, options: Pick<DOMEditorOptions, "widgets" | "loadCanvasSnapdom"> = {}, translations: Record<string, string> = {}): DistributionReaderContext | null {
  hydrateDistributionInstructions(root)
  const configs = readDistributionConfigs(root)
  if(!configs.size || root.designMode === "on") return null
  const view = root.defaultView
  if(!view || !root.body || root.body.shadowRoot?.querySelector(".◆distribution-reader")) return null
  // The preview bridge can load after the reader takes its first snapshot.
  // Both must exclude the same bootstrap nodes from change validation.
  registerFrameArtifacts(root)
  const canvasFallback = root.head?.querySelector<HTMLStyleElement>(`style#${canvasFallbackId}`)?.sheet
  setReaderLanguage(root.documentElement.lang, translations)
  const locale = language()
  const translate = (source: string) => t(source, {}, locale)
  const isWidget = widgetLookupForTags((options.widgets ?? []).map(widget => widget.tagName))
  const snapshot = (node: Node) => distributionSnapshot(node, isWidget)
  const figures = authoredFigureIds(root)
  const appendix = root.body.shadowRoot ?? root.body.attachShadow({mode: "open"})
  if(!Array.from(appendix.children).some(element => element.matches("slot:not([name])"))) appendix.prepend(root.createElement("slot"))
  // Capture storage keys before restoring an outer scope, which can add or
  // remove siblings before an independently persisted region.
  const scopes = [...configs].map(([target, config]) => ({
    target, config, scopeKey: pathFromNode(root.documentElement, target),
    defaults: snapshot(target === root.documentElement ? root.body : target),
  }))
  const dock = root.createElement("section")
  dock.className = "◆distribution-reader"
  dock.lang = locale
  dock.dir = languageDirection(locale)
  dock.setAttribute("aria-label", translate("Insert elements"))
  const controls = root.createElement("div")
  controls.setAttribute("role", "toolbar")
  controls.setAttribute("aria-label", translate("Insertable elements"))
  const status = root.createElement("p")
  status.setAttribute("role", "status")

  const style = root.createElement("style")
  style.textContent = `
    .◆distribution-reader{position:fixed;inset:auto 12px 12px;margin:auto;width:max-content;max-width:calc(100vw - 24px);max-height:min(40vh,20rem);overflow:auto;box-sizing:border-box;padding:8px;z-index:2147483646;border:1px solid #cbd5e1;border-radius:10px;background:#fff;color:#334155;box-shadow:0 3px 16px #0002;font:13px/1.4 system-ui}
    .◆distribution-reader [role=toolbar]{display:flex;flex-wrap:wrap;align-items:center;gap:6px;max-width:100%}
    .◆distribution-reader button,.◆distribution-reader input,.◆distribution-reader select,.◆distribution-reader textarea{box-sizing:border-box;max-width:100%;min-width:0;padding:5px 8px;border:1px solid #cbd5e1;border-radius:5px;background:#fff;color:inherit;font:inherit}
    .◆distribution-reader textarea{width:100%;min-height:5rem;resize:vertical}
    .◆distribution-reader label{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
    .◆distribution-reader button:disabled{opacity:.45}.◆distribution-reader button[aria-pressed=true]{background:#e0f2fe}
    .◆distribution-reader :focus-visible{outline:2px solid #2563eb;outline-offset:2px}
    .◆distribution-reader p{margin:6px 0 0;font-size:12px}
    .◆reader-keyboard{position:fixed;inset:auto 0 0;z-index:2147483646;pointer-events:none}
    .◆reader-keyboard > *{pointer-events:auto;max-height:55dvh}
    .◆reader-keyboard > [hidden]{display:none}
    .◆reader-keyboard > button{display:block;margin:0 auto 12px;padding:8px 12px;border:1px solid #c9d0d9;border-radius:6px;background:#f2f4f7;color:#26313d;font:14px system-ui;cursor:pointer}
    .◆reader-keyboard > button:focus-visible{outline:2px solid #286bb3;outline-offset:2px}
    .◆distribution-reader:has(~ .◆reader-keyboard:not([hidden])){display:none}
    @media print{.◆distribution-reader{display:none!important}}
  `
  dock.append(controls, status)
  dock.hidden = true
  appendix.append(style, dock)
  const cleanup: (() => void)[] = []
  const mirrors = new Map<Element, {mirror: SharedDOMDoc, root: HTMLElement, close: () => void}>()
  let baseMirror: SharedDOMDoc | undefined
  let selected: Element | null = null, editor: DOMEditor | null = null, destroyed = false, ready = false
  let accepted = snapshot(root.documentElement)!
  const listen = (target: EventTarget, type: string, listener: EventListener) => {
    target.addEventListener(type, listener)
    cleanup.push(() => target.removeEventListener(type, listener))
  }
  const policy = (element: Element | null = selected) => element?.isConnected ? effectiveDistribution(element)?.config ?? null : null
  const owner = (element: Element | null = selected) => {
    const target = element?.isConnected ? effectiveDistribution(element)?.element : undefined
    return target ? mirrors.get(target) : undefined
  }
  const position = () => {
    const previous = selected
    if(selected && !selected.isConnected) selected = null
    if(editor && !appendix.activeElement) {
      const anchor = root.getSelection()?.anchorNode
      selected = editor.features.selection.captureSelectedElement ?? editor.features.selection.selectedSectionElement
        ?? editor.features.table.selectionFocusCell ?? $.selectedElement
        ?? (anchor && root.body.contains(anchor) ? anchor instanceof Element ? anchor : anchor.parentElement : null)
      if(selected && !editor.allows("select", selected)) selected = null
    }
    if(previous !== selected) view.dispatchEvent(new Event("webwriter-distribution-selection"))
  }
  const restore = () => {
    if(baseMirror) { baseMirror.pauseDOMSync({discardPending: true}); baseMirror.resumeDOMSync() }
    for(const {mirror} of mirrors.values()) { mirror.pauseDOMSync({discardPending: true}); mirror.resumeDOMSync() }
    observer.takeRecords()
    position()
    view.dispatchEvent(new Event("webwriter-distribution-change"))
  }
  const validate = () => {
    try { return validateDistributionChange(accepted, snapshot(root.documentElement)!, html => distributionFragment(html, root), figures) }
    catch { return false }
  }
  // Register validation first so invalid mutations are restored before scope mirrors observe them.
  const observer = new view.MutationObserver(records => {
    if(!ready || destroyed) return
    editor?.doc.markTemporaryDetailsChanges(records)
    if(!validate()) { restore(); status.textContent = translate("This change is not permitted. The accepted document was restored."); return }
    accepted = snapshot(root.documentElement)!
    position()
    view.dispatchEvent(new Event("webwriter-distribution-change"))
  })
  observer.observe(root.documentElement, {subtree: true, attributes: true, characterData: true, childList: true})
  const context: DistributionReaderContext = {
    root, controls, get editor() { return editor }, selected: () => { position(); return selected }, policy,
    allows: (permission, element = selected) => ready && Boolean(owner(element)) && Boolean(policy(element)?.permissions.includes(permission)),
    mutate: (operation, element = selected) => {
      const binding = owner(element)
      if(!ready || !binding || !element?.isConnected) return false
      const parent = element.parentNode, following = element.nextSibling
      const end = binding.mirror.beginUndoGroup()
      binding.mirror.stopObserve()
      let succeeded = false
      try {
        operation()
        if(element === binding.root && (!element.isConnected || element.parentNode !== parent)) {
          parent?.insertBefore(element, following?.parentNode === parent ? following : null)
          status.textContent = translate("Move or delete content inside this editing region.")
        }
        else succeeded = validate()
        if(succeeded) binding.mirror.syncFromDOM()
        else restore()
      }
      catch(error) {
        restore()
        throw error
      }
      finally {
        binding.mirror.startObserve()
        end()
        accepted = snapshot(root.documentElement)!
        observer.takeRecords()
        position()
      }
      return succeeded
    },
    listen, t: translate, message: text => { status.textContent = text; dock.hidden = false },
    destroy: () => {
      if(destroyed) return
      destroyed = true; observer.disconnect()
      cleanup.splice(0).forEach(close => close())
      editor?.destroy(); editor = null
      if(canvasFallback) canvasFallback.disabled = false
      baseMirror?.destroy()
      mirrors.forEach(({mirror, close}) => { mirror.destroy(); close() }); mirrors.clear()
      dock.remove(); style.remove()
    },
  }
  // Two independent regions can grant identical permissions. Joining their
  // contents would still destroy one mirror and move the caret into the other.
  const crossesRegion = (backward: boolean) => {
    const selection = root.getSelection()
    if(!selection?.isCollapsed || !selection.anchorNode || editor?.features.selection.isCaptureSelection
      || editor?.features.table.hasCellSelection) return false
    let node: Node = selection.anchorNode
    let offset = selection.anchorOffset
    if(node instanceof Text && offset !== (backward ? 0 : node.length)) return false
    while(root.body.contains(node)) {
      if(node instanceof Element) {
        const adjacent = adjacentElement(node.childNodes, offset, backward ? "before" : "after")
        if(adjacent) return configs.has(adjacent)
        if(node === root.body || !isCaretAtBoundary(node, backward ? "start" : "end")) return false
        if(configs.has(node)) return true
      }
      const parent = node.parentElement
      if(!parent) return false
      offset = Array.from(parent.childNodes).indexOf(node as ChildNode) + (backward ? 0 : 1)
      node = parent
    }
    return false
  }
  const dismissSelection = (editor: DOMEditor) => {
    const {selection, table, transformation} = editor.features
    // A shadow field can own the native range while the frame is still active.
    if(!transformation.target && !selection.isCaptureSelection && !table.hasCellSelection && !editor.allowsSelection("select")) return
    selection.clearElementTargets()
    table.clearCellSelection(false)
    $.selectRanges([])
    editor.doc.clearSelection()
    // A later restore or shared update must not reapply a region's old range.
    baseMirror?.clearSelection()
    for(const {mirror} of mirrors.values()) if(mirror.selection) mirror.clearSelection()
    selection.processSelection(false, {scrollIntoView: false})
    editor.postSelectionPath()
  }
  // Install the boundary before the shared feature listeners. Native text editing
  // and all appendix gestures then run through the same engine as authoring.
  let pressedOutside = false
  const boundary = (event: Event) => {
    if(!editor || destroyed) return
    if(event.type === "pointerdown") pressedOutside = false
    const press = event.type === "pointerdown" || event.type === "mousedown"
    const frameOwner = press && event instanceof MouseEvent ? editor.features.selection.frameOwner(event) : null
    if(isAppendixInteraction(event) && !frameOwner) return
    const target = frameOwner ?? (event.target instanceof Element ? event.target : null)
    if(event.type === "click") {
      // Capture can retarget pointer clicks to BODY. Only clear a new caret
      // placed by a margin click. Keyboard activation has no preceding press.
      const dismiss = event instanceof MouseEvent && event.detail > 0
        ? pressedOutside && root.getSelection()?.isCollapsed : !editor.allows("select", target)
      pressedOutside = false
      if(dismiss) dismissSelection(editor)
      return
    }
    if(event.type === "pointerdown" && !editor.allows("select", target)) {
      pressedOutside = true
      dismissSelection(editor)
    }
    if(press && pressedOutside) {
      root.designMode = "off"
      return
    }
    if(isWidgetShadowInteraction(event, editor.schema) || isFormControlInteraction(event)) return
    if(press) {
      root.designMode = target && context.allows("edit", target) ? "on" : "off"
      return
    }
    if(event instanceof KeyboardEvent && event.key === "Escape") return
    // Read-only players own their native keyboard controls. Tab must also
    // remain a focus-navigation key outside an editing region.
    if(event instanceof KeyboardEvent && (event.target instanceof HTMLMediaElement && !context.allows("edit", event.target)
      || event.key === "Tab" && !editor.allowsSelection("edit"))) return
    const key = event instanceof KeyboardEvent ? event.key : ""
    const inputType = event instanceof InputEvent ? event.inputType : ""
    const deleting = ["Backspace", "Delete"].includes(key) || inputType.startsWith("delete") || event.type === "cut"
    const typing = event.type !== "keydown" || key.length === 1 && !((event as KeyboardEvent).ctrlKey || (event as KeyboardEvent).metaKey)
      || ["Enter", "Tab", "Backspace", "Delete"].includes(key)
    if(!typing) return
    const permission = editor.readerInputPermission(deleting)
    // Typing over a selected node replaces the node. Text ranges, captured
    // formula input and table cell contents remain ordinary edits.
    const replacing = !deleting && !editor.features.selection.isCaptureSelection
      && (event.type === "paste" || event.type === "compositionstart" || inputType.startsWith("insert"))
      && editor.readerInputPermission(true) === "delete"
    const joining = deleting && permission === "edit" && event.type !== "cut"
      && crossesRegion(key === "Backspace" || inputType.endsWith("Backward"))
    if(!editor.allowsSelection(permission) || replacing && !editor.allowsSelection("delete") || joining) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }
  for(const type of ["pointerdown", "mousedown", "click", "keydown", "beforeinput", "paste", "cut", "compositionstart"]) {
    view.addEventListener(type, boundary, true)
    cleanup.push(() => view.removeEventListener(type, boundary, true))
  }
  listen(view, "webwriter-distribution-selection", position)
  listen(root, "selectionchange", () => { position(); view.dispatchEvent(new Event("webwriter-distribution-selection")) })
  listen(view, "pagehide", context.destroy)
  const storage = new WidgetDataStorage(view.indexedDB)
  cleanup.push(() => storage.destroy())
  const initialize = async () => {
    if(!configs.has(root.documentElement) && !configs.has(root.body)) baseMirror = new SharedDOMDoc(undefined, undefined, [], ["◆"], {
      root: root.body, isWidget, scopeBoundary: element => configs.has(element),
    })
    // readDistributionConfigs visits parents before children. Hydrating an
    // unconfigured wrapper can recreate nested nodes. Bind those mirrors to
    // the live copies of their unchanged authored defaults.
    for(const scope of scopes) {
      if(destroyed) return
      if(!scope.target.isConnected) {
        const replacements = new Map<string, Element[]>()
        for(const element of readDistributionConfigs(root).keys()) {
          if(configs.has(element)) continue
          const key = JSON.stringify(snapshot(element))
          if(!replacements.has(key)) replacements.set(key, [])
          replacements.get(key)!.push(element)
        }
        for(const pending of scopes) {
          if(pending.target.isConnected) continue
          const replacement = replacements.get(JSON.stringify(pending.defaults))?.shift()
          if(!replacement) continue
          configs.delete(pending.target)
          pending.target = replacement
          configs.set(replacement, pending.config)
        }
      }
      const {target, config, scopeKey, defaults} = scope
      if(!target.isConnected) continue
      const scopeRoot = (target === root.documentElement ? root.body : target) as HTMLElement
      if(config.scope === "group") { status.textContent = translate("Group editing requires a connected session."); continue }
      const documentId = root.documentElement.id || root.URL
      const revisionInput = JSON.stringify({config, defaults})
      const revisionBytes = view.crypto.subtle ? await view.crypto.subtle.digest("SHA-256", new TextEncoder().encode(revisionInput)) : undefined
      const revision = revisionBytes ? Array.from(new Uint8Array(revisionBytes), byte => byte.toString(16).padStart(2, "0")).join("") : revisionInput
      const key = `webwriter-distribution:${JSON.stringify([documentId, scopeKey, config.scope, revision])}`
      const connection = storage.connect(key, () => {})
      await connection.ready
      if(destroyed) return
      const mirror = new SharedDOMDoc(undefined, undefined, [], ["◆"], {root: scopeRoot, ydoc: connection.doc, isWidget,
        scopeBoundary: element => configs.has(element),
      })
      let channel: BroadcastChannel | undefined
      const unsubscribe = connection.observePersistence(state => {
        if(state.state === "error") status.textContent = translate(state.message ?? "Changes are only available in memory.")
      })
      const relay = (update: Uint8Array, origin: unknown) => { if(origin !== channel) channel?.postMessage({kind: "update", update}) }
      if(config.scope === "all" && view.BroadcastChannel) {
        channel = new view.BroadcastChannel(`webwriter-distribution:${key}`)
        channel.onmessage = event => {
          if(destroyed) return
          if(event.data?.kind === "sync" && event.data.vector instanceof Uint8Array) channel?.postMessage({kind: "update", update: encodeStateAsUpdate(connection.doc, event.data.vector)})
          else if(event.data?.kind === "update" && event.data.update instanceof Uint8Array) applyUpdate(connection.doc, event.data.update, channel)
        }
        connection.doc.on("update", relay)
        channel.postMessage({kind: "sync", vector: encodeStateVector(connection.doc)})
      }
      mirrors.set(target, {mirror, root: scopeRoot, close: () => { unsubscribe(); connection.doc.off("update", relay); channel?.close() }})
    }
    accepted = snapshot(root.documentElement)!
    ready = true
    // DOMEditor itself is shared with authoring; only its capability provider differs.
    // The host ribbon, bridge and author-only settings stay outside this path.
    if(root === document) {
      // Keep the readable canvas until its editor can measure the authored positions.
      if(canvasFallback) canvasFallback.disabled = true
      editor = new DOMEditor({...options, reader: {allows: (permission, element) => {
        if(permission === "select") return ["edit", "move", "delete"].some(action => context.allows(action as DistributionPermission, element))
        if(permission === "removeInlineFormula") return context.allows("edit", element)
          && policy(element)?.marks?.includes("math") !== false && isInlineFormula(snapshot(element))
        // The wrapper belongs to the parent. Never reparent a separately configured region.
        if(permission === "wrapFigure") return context.allows("insert", element.parentElement)
          && canWrapDistributionFigure(policy(element.parentElement))
          && !Array.from(configs.keys()).some(scope => element.contains(scope))
        // Generic authoring add controls do not carry an approved insertion recipe.
        // Reader insertion continues through the exact items in its palette.
        return permission !== "insert" && context.allows(permission, element)
      }}})
      if([...configs.values()].some(config => config.permissions.includes("edit"))) {
        const focusLink = installReaderKeyboards(context)
        cleanup.push(installReaderMarks(context, focusLink))
        cleanup.push(installReaderToolbox(context))
      }
    }
    accepted = snapshot(root.documentElement)!
    observer.takeRecords(); position()
    view.dispatchEvent(new Event("webwriter-distribution-ready"))
  }
  void initialize().catch(error => {
    ready = false
    if(canvasFallback && !editor) canvasFallback.disabled = false
    context.message(error instanceof Error ? error.message : String(error))
  })
  return context
}
