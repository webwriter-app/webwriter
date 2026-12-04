import {EditorFeature, type DocumentListenerMap} from "."
import {createProofreader, normalizeProofreadingDictionary, type Proofreader, type ProofreadingIssue} from "../proofreading"
import {createAccessibilityReviewer, type AccessibilityFinding, type AccessibilityReviewer} from "../accessibility"
import {isAuthoredMutation, isEditorOwnedAttribute} from "../editor-artifacts"
import {$, authoredClassValue, createAnchorPositioner, createStylesheet, adoptStylesheet, fixedClientX, isAtomicEditingElement, isAppendixInteraction, isFormControlInteraction, isWidgetShadowInteraction} from "../utility"
import {render} from "lit"
import {popupAnchorCSS} from "../components/popup-position"
import {proofreadingCardStyles, proofreadingKindLabels, renderProofreadingCard} from "../components/proofreading-card"
import {getDocumentRoot} from "../document-template"
import type {Schema} from "../schema"
import {proofreadingDictionaryAddEvent, type ProofreadingState} from "../editor-bridge"
import type {RelativePosition} from "yjs"

type TextPart = {node: Text, start: number, value: string}
type TextRun = {text: string, language: string, parts: TextPart[]}
/** `current` records whether the run still matched the DOM when its block last changed. */
type ProseDiagnostic = ProofreadingIssue & {id: string, run: TextRun, range: Range, current: boolean}
/** `current` ends with the first authored change inside the element: only an
 * explicit check reviews accessibility again. */
type AccessibilityDiagnostic = AccessibilityFinding & {id: string, kind: "accessibility", start: number, end: number,
  suggestions: [], range: Range, current: boolean}
type Diagnostic = ProseDiagnostic | AccessibilityDiagnostic
type IgnoredIssue = {start: RelativePosition, end: RelativePosition, range: Range, language: string, text: string, kind: ProofreadingIssue["kind"], message: string}
const highlightNames = {spelling: "webwriter-spelling", grammar: "webwriter-grammar", style: "webwriter-style"} as const

/** The child of `root` that holds `node`, or null outside `root`. */
function rootChild(node: Node | null, root: Element) {
  while(node && node.parentNode !== root) node = node.parentNode
  return node
}

function accessibilityContext(element: Element) {
  return JSON.stringify([Array.from(element.attributes).filter(attribute => attribute.name !== "class"
    && !isEditorOwnedAttribute(element, attribute.name)).map(attribute => [attribute.name, attribute.value]).sort(),
  authoredClassValue(element.getAttribute("class"), true), element.textContent])
}

function diagnosticText(issue: Diagnostic) {
  return issue.kind === "accessibility" ? issue.text : issue.run.text.slice(issue.start, issue.end)
}

/** A disposable projection of eligible prose, never an editor document model.
 * Formatting stays transparent; unrelated flows, languages and atomic hosts
 * form checking boundaries. No normalization or DOM writes occur here.
 * With `blocks`, only those children of `root` are projected. The result is
 * null when one of them shares a line with its siblings, since its runs then
 * reach beyond it and only the complete projection is exact. */
export function proofreadingRuns(root: Element, schema: Schema): TextRun[]
export function proofreadingRuns(root: Element, schema: Schema, blocks: Iterable<Node>): TextRun[] | null
export function proofreadingRuns(root: Element, schema: Schema, blocks?: Iterable<Node>): TextRun[] | null {
  const runs: TextRun[] = []
  let run: TextRun | null = null
  const flush = () => {
    if(run?.text.trim()) runs.push(run)
    run = null
  }
  /** Returns whether the node separates the prose before it from the prose after it. */
  const visit = (node: Node, language: string): boolean => {
    if(node instanceof Text) {
      if(!/^en(?:-|$)/i.test(language) || !node.data) return false
      if(run?.language !== language) flush()
      run ??= {text: "", language, parts: []}
      run.parts.push({node, start: run.text.length, value: node.data})
      run.text += node.data
      return false
    }
    if(!(node instanceof Element)) return false
    const ownLanguage = node.getAttribute("lang")
    const nextLanguage = ownLanguage === null ? language : ownLanguage.trim()
    const style = node.ownerDocument.defaultView?.getComputedStyle(node)
    const atomic = Boolean(isAtomicEditingElement(node, schema))
    if(node !== root && (atomic || node.namespaceURI !== "http://www.w3.org/1999/xhtml"
      || node.matches("script, style, template, noscript, code, pre, kbd, samp, math, [hidden], [inert], [contenteditable='false']")
      || style?.display === "none" || style?.visibility === "hidden" || style?.visibility === "collapse")) {
      flush()
      return true
    }
    const boundary = node.localName === "br" || nextLanguage !== language
      || Boolean(style?.display && !["inline", "contents", "inline-block", "inline-flex", "inline-grid"].includes(style.display))
    if(boundary) flush()
    if(node.localName !== "br") node.childNodes.forEach(child => { visit(child, nextLanguage) })
    if(boundary) flush()
    return boundary
  }
  const language = (root.closest("[lang]")?.getAttribute("lang") ?? "en-US").trim()
  if(!blocks) visit(root, language)
  else for(const block of blocks) if(block.parentNode !== root || !visit(block, language)) return null
  flush()
  return runs
}

function sameRun(first: TextRun, second: TextRun) {
  return first.text === second.text && first.language === second.language
    && first.parts.length === second.parts.length
    && first.parts.every((part, index) => part.node === second.parts[index].node && part.value === second.parts[index].value)
}

type RunIndex = Map<Text, TextRun[]>

function indexRuns(runs: TextRun[]): RunIndex {
  const index: RunIndex = new Map()
  for(const run of runs) {
    const first = run.parts[0]?.node
    if(first) {
      const grouped = index.get(first) ?? []
      grouped.push(run)
      index.set(first, grouped)
    }
  }
  return index
}

function findSameRun(index: RunIndex, run: TextRun) {
  const first = run.parts[0]?.node
  return first ? index.get(first)?.find(candidate => sameRun(candidate, run)) : undefined
}

function issueSignature(issue: ProofreadingIssue) {
  return JSON.stringify([issue.start, issue.end, issue.kind, issue.message])
}

function indexDiagnostics(diagnostics: Diagnostic[]) {
  const index = new Map<Text, Map<string, ProseDiagnostic[]>>()
  for(const diagnostic of diagnostics) {
    if(diagnostic.kind === "accessibility") continue
    const first = diagnostic.run.parts[0]?.node
    if(!first) continue
    const byIssue = index.get(first) ?? new Map<string, ProseDiagnostic[]>()
    const signature = issueSignature(diagnostic)
    const grouped = byIssue.get(signature) ?? []
    grouped.push(diagnostic)
    byIssue.set(signature, grouped)
    index.set(first, byIssue)
  }
  return index
}

function runRange(run: TextRun, start: number, end: number) {
  if(!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > run.text.length) return null
  const first = run.parts.find(part => start < part.start + part.value.length)
  const last = run.parts.find(part => end <= part.start + part.value.length && end > part.start)
  if(!first?.node.isConnected || !last?.node.isConnected) return null
  const range = first.node.ownerDocument.createRange()
  range.setStart(first.node, start - first.start)
  range.setEnd(last.node, end - last.start)
  return range.toString() === run.text.slice(start, end) ? range : null
}

function sameRange(first: Range, second: Range) {
  return first.startContainer === second.startContainer && first.startOffset === second.startOffset
    && first.endContainer === second.endContainer && first.endOffset === second.endOffset
}

/** Local document checks share diagnostics, highlighting and review controls. */
export class ProofreadingFeature extends EditorFeature {
  private observer: MutationObserver | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private generation = 0
  private sequence = 0
  private checking = false
  private composing = false
  private requested = false
  private enabled = false
  private manualChecking = false
  /** An explicit check asked for the accessibility review; nothing else starts one. */
  private reviewRequested = false
  private checkingAllowed = true
  private documentCheckingEnabled = true
  private loading = false
  private ready = false
  private lastStatus = ""
  private error: string | null = null
  private diagnostics: Diagnostic[] = []
  private checkedRuns = new WeakMap<Text, {run: TextRun, issues: ProofreadingIssue[]}>()
  private ignored: IgnoredIssue[] = []
  private dictionary: string[] = []
  private reader: Promise<Proofreader> | null = null
  private readerAbort: AbortController | null = null
  private reviewer: Promise<AccessibilityReviewer> | null = null
  private ignoredAccessibility: {element: Element, rule: string, context: string}[] = []
  private accessibilityOutline: HTMLElement | null = null
  private accessibilityFrame: number | null = null
  private anchors = createAnchorPositioner()
  private operation: Promise<void> | null = null
  private hoveredIssueId: string | null = null
  private selectedIssueId: string | null = null
  private popup: HTMLElement | null = null
  private popupStylesheet: CSSStyleSheet | null = null
  private popupIssueId: string | null = null
  private popupSuggestions = ""
  private touchTap: {pointerId: number, x: number, y: number, time: number} | null = null
  private readonly handleBlur = () => { this.touchTap = null; this.closePopup(); this.setHoveredIssue(null) }

  actions = {
    checkProofreading: ({}: {type: "checkProofreading", kind?: "spelling" | "grammar" | "all"}) => this.checkManually(),
    retryProofreading: ({}: {type: "retryProofreading"}) => this.retry(),
    selectProofreadingIssue: ({id}: {type: "selectProofreadingIssue", id: string}) => this.selectIssue(id),
    getProofreadingState: ({}: {type: "getProofreadingState"}) => this.state(),
    setAccessibilityReviewEnabled: ({enabled}: {type: "setAccessibilityReviewEnabled", enabled: boolean}) => this.setAccessibilityReviewEnabled(enabled),
    setProofreadingEnabled: ({enabled}: {type: "setProofreadingEnabled", enabled: boolean}) => this.setChecking(enabled),
    setDocumentProofreadingEnabled: ({enabled}: {type: "setDocumentProofreadingEnabled", enabled: boolean}) => this.setDocumentChecking(enabled),
    applyProofreadingSuggestion: ({id, index}: {type: "applyProofreadingSuggestion", id: string, index: number}) => this.applySuggestion(id, index),
    ignoreProofreadingIssue: ({id}: {type: "ignoreProofreadingIssue", id: string}) => this.ignore(id),
    addProofreadingWord: ({id}: {type: "addProofreadingWord", id: string}) => this.addWord(id),
    setProofreadingDictionary: ({words}: {type: "setProofreadingDictionary", words: string[]}) => this.setDictionary(words),
  } as const

  activeListeners: DocumentListenerMap = {
    compositionstart: () => { this.composing = true; this.closePopup(); this.setHoveredIssue(null); this.invalidate() },
    compositionend: () => { this.composing = false; this.invalidate() },
    selectionchange: () => {
      const previous = this.hoveredIssueId ?? this.selectedIssueId
      this.flushMutations()
      this.updateSelectedIssue()
      if(previous !== (this.hoveredIssueId ?? this.selectedIssueId)) this.postStatus()
    },
  }

  captureListeners: DocumentListenerMap = {
    contextmenu: event => {
      this.touchTap = null
      this.contextMenu(event)
    },
    pointermove: event => {
      if(event.pointerType === "touch") {
        if(this.touchTap?.pointerId === event.pointerId && this.touchTapMoved(event)) this.touchTap = null
        return
      }
      this.setHoveredIssue(event.buttons ? null : this.isPopupEvent(event)
        ? this.popupIssueId : this.issueAtPoint(event)?.id ?? null)
    },
    pointerout: event => { if(!event.relatedTarget) this.setHoveredIssue(this.popupIssueId) },
    pointerdown: event => {
      if(event.button === 0 && !this.isPopupEvent(event)) this.closePopup()
      this.touchTap = event.pointerType === "touch" && event.isPrimary && event.button === 0
        && !this.isPopupEvent(event) && !isAppendixInteraction(event)
        ? {pointerId: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp} : null
    },
    pointerup: event => {
      const tap = this.touchTap
      this.touchTap = null
      // The selection feature can prevent the native action while positioning
      // its caret for this same touch tap.
      if(!tap || event.pointerId !== tap.pointerId || this.touchTapMoved(event, tap)
        || event.timeStamp - tap.time > 500) return
      const issue = this.issueAtPoint(event)
      if(!issue) return
      this.openPopup(issue, event.clientX, event.clientY)
      event.preventDefault()
    },
    pointercancel: () => { this.touchTap = null },
    lostpointercapture: () => { this.touchTap = null },
    keydown: event => {
      if(!this.popup) return
      if(event.key === "Escape") {
        event.preventDefault()
        event.stopImmediatePropagation()
        this.closePopup(true)
      }
      else if(this.isPopupEvent(event) && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        const buttons = Array.from(this.popup.querySelectorAll<HTMLElement>("button, a[href]"))
        const index = buttons.indexOf(this.editor.appendix.activeElement as HTMLElement)
        const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
          : (index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length
        buttons[next]?.focus()
      }
      else if(!this.isPopupEvent(event)) this.closePopup()
    },
    scroll: event => {
      this.touchTap = null
      if(!this.isPopupEvent(event)) { this.closePopup(); this.setHoveredIssue(null) }
    },
  }

  enable() {
    if(this.isEnabled) return
    super.enable()
    this.anchors = createAnchorPositioner()
    window.addEventListener("blur", this.handleBlur)
    this.observer = new MutationObserver(records => this.handleMutations(records))
    // Accessibility also depends on alt, labels, roles, relationships and
    // arbitrary attributes changed by native editing, widgets or collaboration.
    this.observer.observe(document.documentElement, {subtree: true, childList: true, characterData: true,
      attributes: true, attributeOldValue: true, characterDataOldValue: true})
    this.enabled = this.checkingAllowed && this.documentCheckingEnabled
    this.error = null
    // Let the editor finish starting before loading the local checker.
    if(this.enabled) this.timer = setTimeout(() => { void this.checkNow() }, 0)
    this.postStatus()
  }

  disable() {
    if(!this.isEnabled) return
    this.enabled = false
    this.manualChecking = false
    this.reviewRequested = false
    this.loading = false
    this.ready = false
    this.error = null
    this.generation++
    this.requested = false
    clearTimeout(this.timer)
    this.observer?.disconnect()
    this.observer = null
    window.removeEventListener("blur", this.handleBlur)
    this.touchTap = null
    this.clearDiagnostics()
    this.anchors.destroy()
    this.checkedRuns = new WeakMap()
    this.ignored = []
    this.ignoredAccessibility = []
    this.disposeReviewer()
    const reader = this.reader
    this.reader = null
    this.readerAbort?.abort()
    this.readerAbort = null
    void reader?.then(value => value.dispose()).catch(() => {})
    this.postStatus()
    super.disable()
  }

  state() {
    this.flushMutations()
    return this.snapshot()
  }

  private snapshot(): ProofreadingState {
    return {
      allowed: this.checkingAllowed, enabled: this.enabled, documentEnabled: this.documentCheckingEnabled,
      loading: this.loading, ready: this.ready, checking: this.checking, error: this.error,
      hoveredIssueId: this.hoveredIssueId ?? this.selectedIssueId,
      issues: this.diagnostics.map(issue => ({
        id: issue.id, start: issue.start, end: issue.end, kind: issue.kind, message: issue.message,
        text: diagnosticText(issue), suggestions: issue.suggestions.map(suggestion => ({...suggestion})),
        ...(issue.kind === "accessibility" ? {helpUrl: issue.helpUrl} : {}),
      })),
    }
  }

  retry() {
    if(!this.isEnabled || !this.checkingAllowed || (!this.documentCheckingEnabled && !this.manualChecking)) return this.state()
    this.error = null
    this.invalidate(false)
    void this.checkNow()
    // Worker loading must not delay a normal bridge command.
    return this.state()
  }

  private checkManually() {
    this.flushMutations()
    if(!this.isEnabled || !this.checkingAllowed || this.composing || this.editor.isEditingLocked) return this.state()
    this.manualChecking = true
    this.reviewRequested = true
    this.enabled = true
    this.error = null
    this.invalidate(false)
    void this.checkNow()
    return this.state()
  }

  /** Kept for the host bridge. Accessibility is reviewed by an explicit check
   * only, so the host's review preference has no effect here. */
  setAccessibilityReviewEnabled(_enabled: boolean) {
    return this.state()
  }

  setChecking(enabled: boolean) {
    if(typeof enabled !== "boolean" || !this.isEnabled) return
    this.checkingAllowed = enabled
    this.manualChecking = this.reviewRequested = false
    this.updateChecking(enabled && this.documentCheckingEnabled)
    this.postStatus()
    return this.state()
  }

  setDocumentChecking(enabled: boolean) {
    if(typeof enabled !== "boolean" || !this.isEnabled || this.editor.isEditingLocked) return false
    this.documentCheckingEnabled = enabled
    this.manualChecking = this.reviewRequested = false
    this.updateChecking(this.checkingAllowed && enabled)
    return this.state()
  }

  private updateChecking(enabled: boolean) {
    if(enabled === this.enabled) return
    this.enabled = enabled
    this.error = null
    this.invalidate(enabled)
    if(!enabled) {
      this.checking = false
      this.clearDiagnostics()
      const reader = this.reader
      this.reader = null
      this.readerAbort?.abort()
      this.readerAbort = null
      this.loading = false
      this.ready = false
      this.disposeReviewer()
      this.ignoredAccessibility = []
      void reader?.then(value => value.dispose()).catch(() => {})
    }
    this.postStatus()
  }

  private postStatus() {
    const status = this.snapshot()
    const key = JSON.stringify(status)
    if(key === this.lastStatus) return
    this.lastStatus = key
    this.editor.postProofreadingState(status)
  }

  private flushMutations() {
    this.handleMutations(this.observer?.takeRecords() ?? [])
  }

  private handleMutations(records: MutationRecord[]) {
    if(!records.length) return
    const authored = records.filter(isAuthoredMutation)
    // Manual results remain usable until the authored document changes. An
    // edit also withdraws a review that has not finished.
    if(authored.length) this.manualChecking = this.reviewRequested = false
    const enabled = this.checkingAllowed && (this.documentCheckingEnabled || this.manualChecking)
    if(enabled !== this.enabled) this.updateChecking(enabled)
    else if(this.enabled && authored.length) this.invalidate(true, authored)
    else this.postStatus()
  }

  /** `records` are the authored mutations behind this call, when it has any. */
  private invalidate(schedule = true, records?: MutationRecord[]) {
    this.generation++
    clearTimeout(this.timer)
    if(records) this.outdateAccessibility(records)
    // Keep the cards until the complete replacement check is ready. Stale
    // ranges are no longer painted and commands still resolve against the DOM.
    this.revalidate(records)
    this.paint()
    if(schedule && this.enabled && this.documentCheckingEnabled && !this.composing && !this.error) {
      this.timer = setTimeout(() => { void this.checkNow(true) }, 500)
    }
    this.postStatus()
  }

  /** Updates which prose diagnostics still match the DOM. Mutation records
   * limit the projection to the document root children they touched; without
   * them, or when they reach the root itself, the whole document is projected. */
  private revalidate(records?: MutationRecord[]) {
    const prose = this.diagnostics.filter((issue): issue is ProseDiagnostic => issue.kind !== "accessibility")
    if(!prose.length) return
    const root = getDocumentRoot()
    let blocks: Set<Node> | null = records ? new Set() : null
    for(const record of records ?? []) {
      const block = rootChild(record.target, root)
      if(block) blocks?.add(block)
      // A target that left the document is covered by the record of its removal.
      else if(record.target.isConnected) blocks = null
    }
    // A run kept within one element child cannot change through its siblings.
    // Runs in the root's own line can, so they need the complete projection.
    const holders = blocks && prose.map(issue => {
      const first = rootChild(issue.run.parts[0].node, root)
      return first === rootChild(issue.run.parts.at(-1)!.node, root) ? first : undefined
    })
    if(holders?.some(holder => holder === undefined || holder instanceof Text)) blocks = null
    const scoped = blocks && proofreadingRuns(root, this.editor.schema, blocks)
    const currentRuns = indexRuns(scoped ?? proofreadingRuns(root, this.editor.schema))
    prose.forEach((diagnostic, index) => {
      const holder = scoped && holders![index]
      if(holder && !blocks!.has(holder)) return
      diagnostic.current = Boolean(findSameRun(currentRuns, diagnostic.run))
      if(!diagnostic.current) return
      const range = runRange(diagnostic.run, diagnostic.start, diagnostic.end)!
      // Moving an intact paragraph can collapse its live Range even though
      // the text nodes and checking context remain unchanged.
      if(!sameRange(diagnostic.range, range)) diagnostic.range = range
    })
  }

  /** Findings are not reviewed again until the next explicit check: those of
   * removed elements end here, and a change inside an element puts its
   * findings out of date. */
  private outdateAccessibility(records: MutationRecord[]) {
    this.diagnostics = this.diagnostics.filter(issue => issue.kind !== "accessibility" || issue.element.isConnected)
    for(const issue of this.diagnostics) {
      if(issue.kind === "accessibility" && issue.current) issue.current = !records.some(record => issue.element.contains(record.target))
    }
  }

  private clearDiagnostics() {
    this.diagnostics = []
    this.hoveredIssueId = null
    this.selectedIssueId = null
    this.closePopup()
    for(const name of Object.values(highlightNames)) globalThis.CSS?.highlights?.delete(name)
  }

  private disposeReviewer() {
    const reviewer = this.reviewer
    this.reviewer = null
    void reviewer?.then(value => value.dispose()).catch(() => {})
  }

  private setHoveredIssue(id: string | null) {
    if(this.hoveredIssueId === id) return
    this.hoveredIssueId = id
    this.postStatus()
  }

  private updateSelectedIssue() {
    this.selectedIssueId = null
    if(!this.enabled || !this.isEnabled || this.composing) return
    const selection = document.getSelection()
    if(!selection?.rangeCount || !this.diagnostics.length) return
    for(let index = 0; index < selection.rangeCount; index++) {
      const range = selection.getRangeAt(index)
      if(!document.body.contains(range.startContainer) || !document.body.contains(range.endContainer)) continue
      // The live ranges of current diagnostics already follow the DOM, so the
      // selection is compared with them instead of projecting the document.
      // START_TO_END compares the selection's end to the issue's start;
      // END_TO_START compares the selection's start to the issue's end.
      // An issue within one text node cannot hold a caret in another node.
      // Skipping those leaves a handful of point comparisons per caret move
      // instead of one for every diagnostic in the document.
      const caret = range.collapsed ? range.startContainer : null
      const issue = this.diagnostics.find(issue => {
        if(!this.isCurrentDiagnostic(issue)) return false
        if(!caret) return range.compareBoundaryPoints(Range.START_TO_END, issue.range) > 0
          && range.compareBoundaryPoints(Range.END_TO_START, issue.range) < 0
        const start = issue.range.startContainer
        if(start !== caret && start === issue.range.endContainer && start.nodeType === Node.TEXT_NODE) return false
        return issue.range.comparePoint(caret, range.startOffset) === 0
      })
      if(issue) { this.selectedIssueId = issue.id; return }
    }
  }

  private isPopupEvent(event: Event) {
    return Boolean(this.popup && event.composedPath().includes(this.popup))
  }

  private touchTapMoved(event: PointerEvent, tap = this.touchTap) {
    return Boolean(tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 8)
  }

  private issueAtPoint(event: MouseEvent) {
    if(!this.enabled || !this.isEnabled || this.composing || this.editor.isEditingLocked
      || isWidgetShadowInteraction(event, this.editor.schema)) return null
    if(isAppendixInteraction(event)) return null
    this.flushMutations()
    const target = event.composedPath()[0]
    if(!(target instanceof Node)) return null
    const formControl = isFormControlInteraction(event)
    return this.diagnostics.filter(diagnostic => (diagnostic.kind === "accessibility"
      ? diagnostic.element.contains(target) : !formControl && diagnostic.run.parts.some(part => target.contains(part.node)))
      && Array.from(diagnostic.kind === "accessibility" ? diagnostic.element.getClientRects() : diagnostic.range.getClientRects()).some(rect => rect.width > 0 && rect.height > 0
        && event.clientX >= rect.left && event.clientX <= rect.right
        && event.clientY >= rect.top && event.clientY <= rect.bottom + 3
        // Page findings belong to the page outline, not every word inside it.
        && (diagnostic.kind !== "accessibility" || ![document.documentElement, document.body].includes(diagnostic.element as HTMLElement)
          || event.clientX <= rect.left + 3 || event.clientX >= rect.right - 3
          || event.clientY <= rect.top + 3 || event.clientY >= rect.bottom - 3))
      && this.isCurrentDiagnostic(diagnostic))
      .sort((first, second) => first.kind !== "accessibility" ? (second.kind !== "accessibility" ? 0 : -1)
        : second.kind !== "accessibility" ? 1 : first.element === second.element ? 0
        : first.element.contains(second.element) ? 1 : second.element.contains(first.element) ? -1 : 0)[0] ?? null
  }

  private contextMenu(event: MouseEvent) {
    if(event.defaultPrevented) return
    if(!this.enabled || !this.isEnabled || this.composing || this.editor.isEditingLocked) { this.closePopup(); return }
    const issue = this.isPopupEvent(event) && this.popupIssueId
      ? this.resolve(this.popupIssueId) : this.issueAtPoint(event)
    if(!issue) { this.closePopup(); return }
    this.closePopup()
    this.openPopup(issue, event.clientX, event.clientY)
    event.preventDefault()
    event.stopPropagation()
  }

  private closePopup(restoreFocus = false) {
    const focused = this.popup && this.popup.contains(this.editor.appendix.activeElement)
    if(this.popup) this.anchors.release(this.popup)
    if(this.accessibilityOutline) this.anchors.release(this.accessibilityOutline)
    if(this.accessibilityFrame !== null) cancelAnimationFrame(this.accessibilityFrame)
    this.accessibilityFrame = null
    this.accessibilityOutline?.remove()
    this.accessibilityOutline = null
    this.popup?.remove()
    this.popup = null
    if(this.popupStylesheet) {
      this.editor.appendix.adoptedStyleSheets = this.editor.appendix.adoptedStyleSheets.filter(sheet => sheet !== this.popupStylesheet)
      this.popupStylesheet = null
    }
    this.popupIssueId = null
    this.popupSuggestions = ""
    if(restoreFocus && focused) document.body.focus()
  }

  private openPopup(issue: Diagnostic, x: number, y: number) {
    const rects = issue.kind === "accessibility" ? issue.element.getClientRects() : issue.range.getClientRects()
    const anchor = Array.from(rects).find(rect => rect.width > 0 && rect.height > 0
      && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom + 3)
      ?? (issue.kind === "accessibility" ? issue.element.getBoundingClientRect() : issue.range.getBoundingClientRect())
    const popup = document.createElement("aside")
    popup.className = "◆ ◆editor-only ◆proofreading-popup"
    popup.setAttribute("part", "proofreading-popup")
    popup.setAttribute("role", "menu")
    popup.setAttribute("aria-label", `${proofreadingKindLabels[issue.kind]} suggestions`)
    popup.setAttribute("popover", "manual")
    render(renderProofreadingCard({...issue, text: diagnosticText(issue)}, action => {
      if(this.popup !== popup || !popup.isConnected) return
      this.closePopup(true)
      if(action.type === "applyProofreadingSuggestion") this.applySuggestion(action.id, action.index)
      else if(action.type === "addProofreadingWord") this.addWord(action.id)
      else if(action.type === "ignoreProofreadingIssue") this.ignore(action.id)
    }, {popup: true, hovered: true}), popup)
    this.popup = popup
    this.popupIssueId = issue.id
    this.popupSuggestions = JSON.stringify(issue.suggestions)
    this.editor.addAppendix(popup)
    if(issue.kind === "accessibility") {
      this.accessibilityOutline = document.createElement("div")
      this.accessibilityOutline.className = "◆ ◆editor-only"
      this.accessibilityOutline.setAttribute("part", "accessibility-issue-outline")
      this.accessibilityOutline.setAttribute("aria-hidden", "true")
      this.editor.addAppendix(this.accessibilityOutline)
      this.anchors.bind(this.accessibilityOutline, issue.element)
      this.anchors.bind(popup, issue.element,
        popupAnchorCSS(6))
      this.anchors.refresh()
    }
    this.popupStylesheet = createStylesheet(proofreadingCardStyles.cssText)
    adoptStylesheet(this.editor.appendix, this.popupStylesheet)
    popup.showPopover?.()
    if(issue.kind === "accessibility") this.positionAccessibilityOutline()
    else this.positionPopup(anchor)
    popup.querySelector<HTMLElement>("button, a[href]")?.focus()
  }

  private positionPopup(anchor: DOMRect) {
    if(!this.popup) return
    const rect = this.popup.getBoundingClientRect()
    const right = Math.min(innerWidth, document.documentElement.getBoundingClientRect().right || innerWidth) - 6
    this.popup.style.left = `${fixedClientX(Math.max(6, Math.min(anchor.left, right - rect.width)))}px`
    const below = anchor.bottom + 6
    this.popup.style.top = `${below + rect.height <= innerHeight - 6 ? below : Math.max(6, anchor.top - rect.height - 6)}px`
  }

  private readonly positionAccessibilityOutline = () => {
    this.accessibilityFrame = null
    const issue = this.diagnostics.find((issue): issue is AccessibilityDiagnostic => issue.kind === "accessibility"
      && issue.id === this.popupIssueId && this.isCurrentDiagnostic(issue))
    if(!issue || !this.accessibilityOutline || !this.popup) { this.closePopup(); return }
    const media = this.editor.features.media.cropTargetFor(issue.element)
    const crop = media ? getComputedStyle(media).getPropertyValue("object-view-box") : "none"
    const cropped = Boolean(media && crop && crop !== "none")
    const transformed = this.editor.features.transformation.boxTransformed(issue.element)
    if(cropped || transformed) {
      this.anchors.release(this.accessibilityOutline)
      this.anchors.release(this.popup)
      const rect = cropped && media ? this.editor.features.transformation.boxGeometry(media).rect : issue.element.getBoundingClientRect()
      Object.assign(this.accessibilityOutline.style, {left: `${fixedClientX(rect.left)}px`, top: `${rect.top}px`,
        width: `${rect.width}px`, height: `${rect.height}px`})
      this.positionPopup(rect)
      if(this.accessibilityFrame === null) this.accessibilityFrame = requestAnimationFrame(this.positionAccessibilityOutline)
      return
    }
    if(this.accessibilityFrame !== null) cancelAnimationFrame(this.accessibilityFrame)
    this.accessibilityFrame = null
    for(const property of ["left", "top", "width", "height"]) this.accessibilityOutline.style.removeProperty(property)
    this.popup.style.removeProperty("left")
    this.popup.style.removeProperty("top")
    this.anchors.bind(this.accessibilityOutline, issue.element)
    this.anchors.bind(this.popup, issue.element,
      popupAnchorCSS(6))
    this.anchors.refresh()
  }

  async checkNow(reuseUnchanged = false) {
    this.flushMutations()
    clearTimeout(this.timer)
    if(!this.enabled || !this.isEnabled || this.composing) return
    if(!reuseUnchanged) this.checkedRuns = new WeakMap()
    this.requested = true
    if(this.operation) return this.operation
    this.operation = this.checkRuns().finally(() => {
      this.operation = null
      if(this.requested && this.enabled && this.isEnabled && !this.composing) void this.checkNow()
    })
    return this.operation
  }

  private async checkRuns() {
    let generation = this.generation
    let pending: Promise<Proofreader> | null = null
    this.checking = true
    this.error = null
    this.postStatus()
    try {
      if(!this.reader) {
        this.loading = true
        this.ready = false
        this.readerAbort = new AbortController()
        this.reader = createProofreader(this.readerAbort.signal)
        this.postStatus()
      }
      pending = this.reader
      const reader = await pending
      if(pending !== this.reader || !this.enabled || !this.isEnabled) return
      this.loading = false
      this.ready = true
      this.postStatus()
      while(this.requested && this.enabled && this.isEnabled && !this.composing) {
        this.requested = false
        generation = this.generation
        const runs = proofreadingRuns(getDocumentRoot(), this.editor.schema)
        const checkedRuns = this.checkedRuns
        const diagnostics: Diagnostic[] = []
        const previousDiagnostics = indexDiagnostics(this.diagnostics)
        if(runs.length) {
          const pendingRuns = runs.filter(run => {
            const cached = checkedRuns.get(run.parts[0].node)
            return !cached || !sameRun(run, cached.run)
          })
          const pendingIndexes = new Map(pendingRuns.map((run, index) => [run, index]))
          let checked: ProofreadingIssue[][] | null = null
          if(reader.checkBatch) {
            checked = []
            // Yield between bounded batches so edits can supersede old work
            // without waiting for the rest of a large document to be checked.
            for(let index = 0; index < pendingRuns.length; index += 64) {
              this.flushMutations()
              if(generation !== this.generation || !this.enabled || !this.isEnabled) break
              checked.push(...await reader.checkBatch(pendingRuns.slice(index, index + 64), this.dictionary))
            }
          }
          for(const run of runs) {
            if(generation !== this.generation || !this.enabled || !this.isEnabled) break
            const cached = checkedRuns.get(run.parts[0].node)
            const index = pendingIndexes.get(run)
            const issues = index === undefined ? cached!.issues
              : checked ? checked[index] : await reader.check(run.text, run.language, this.dictionary)
            if(generation !== this.generation || !this.enabled || !this.isEnabled) break
            checkedRuns.set(run.parts[0].node, {run, issues})
            for(const issue of issues) {
              const range = runRange(run, issue.start, issue.end)
              if(range && !this.isDictionaryWord(run, issue) && !this.isIgnored(run, issue, range)) {
                const previous = previousDiagnostics.get(run.parts[0].node)?.get(issueSignature(issue))
                  ?.find(diagnostic => sameRun(run, diagnostic.run))
                diagnostics.push({...issue, run, id: previous?.id ?? String(++this.sequence),
                  range: previous && sameRange(previous.range, range) ? previous.range : range, current: true})
              }
            }
          }
        }
        this.flushMutations()
        if(generation !== this.generation || !this.enabled || !this.isEnabled) continue
        // Earlier findings stay as they are unless this check was asked to review.
        let accessibility = this.diagnostics.filter((issue): issue is AccessibilityDiagnostic => issue.kind === "accessibility")
        if(this.reviewRequested) {
          const reviewer = await (this.reviewer ??= createAccessibilityReviewer())
          this.flushMutations()
          if(generation !== this.generation || !this.enabled || !this.isEnabled) continue
          const findings = await reviewer.check(getDocumentRoot(), this.editor.schema)
          this.flushMutations()
          if(generation !== this.generation || !this.enabled || !this.isEnabled) continue
          this.reviewRequested = false
          this.ignoredAccessibility = this.ignoredAccessibility.filter(ignored => ignored.element.isConnected
            && accessibilityContext(ignored.element) === ignored.context
            && findings.some(finding => finding.element === ignored.element && finding.rule === ignored.rule))
          const reviewed = accessibility
          accessibility = []
          for(const finding of findings) {
            if(!finding.element.isConnected || this.ignoredAccessibility.some(ignored => ignored.element === finding.element
              && ignored.rule === finding.rule)) continue
            const previous = reviewed.find(issue => issue.element === finding.element && issue.rule === finding.rule
              && issue.message === finding.message)
            const range = document.createRange()
            if(document.body.contains(finding.element) && finding.element !== document.body) range.selectNode(finding.element)
            else range.selectNodeContents(getDocumentRoot())
            accessibility.push({...finding, kind: "accessibility", id: previous?.id ?? String(++this.sequence),
              start: 0, end: Math.max(1, finding.text.length), suggestions: [], range, current: true})
          }
        }
        diagnostics.push(...accessibility)
        const current = proofreadingRuns(getDocumentRoot(), this.editor.schema)
        const currentRuns = indexRuns(current)
        this.diagnostics = diagnostics.filter(diagnostic => diagnostic.kind === "accessibility" || findSameRun(currentRuns, diagnostic.run)
          && !this.isIgnored(diagnostic.run, diagnostic, diagnostic.range))
        this.paint()
        this.postStatus()
      }
    }
    catch(error) {
      if(pending === this.reader && this.enabled && this.isEnabled) {
        this.requested = false
        clearTimeout(this.timer)
        this.error = error instanceof Error ? error.message : String(error)
        const reader = this.reader
        this.reader = null
        this.readerAbort?.abort()
        this.readerAbort = null
        this.loading = false
        this.ready = false
        this.disposeReviewer()
        void reader?.then(value => value.dispose()).catch(() => {})
        this.postStatus()
      }
    }
    finally {
      this.checking = false
      if(this.isEnabled) this.postStatus()
    }
  }

  private paint() {
    const current = this.diagnostics.filter(issue => this.isCurrentDiagnostic(issue))
    if(this.hoveredIssueId && !current.some(issue => issue.id === this.hoveredIssueId)) this.hoveredIssueId = null
    this.updateSelectedIssue()
    if(this.popupIssueId && !current.some(issue => issue.id === this.popupIssueId
      && JSON.stringify(issue.suggestions) === this.popupSuggestions)) this.closePopup()
    if(this.popupIssueId && this.accessibilityOutline) this.positionAccessibilityOutline()
    if(!globalThis.CSS?.highlights || typeof globalThis.Highlight !== "function") return
    for(const kind of ["spelling", "grammar", "style"] as const) {
      const ranges = new Set(current.filter(diagnostic => diagnostic.kind === kind).map(diagnostic => diagnostic.range))
      const name = highlightNames[kind]
      if(!ranges.size) {
        CSS.highlights.delete(name)
        continue
      }
      let highlight = CSS.highlights.get(name)
      if(!highlight) {
        highlight = new Highlight()
        highlight.type = kind === "spelling" ? "spelling-error" : kind === "grammar" ? "grammar-error" : "highlight"
        CSS.highlights.set(name, highlight)
      }
      for(const range of highlight) if(!ranges.has(range as Range)) highlight.delete(range)
      for(const range of ranges) if(!highlight.has(range)) highlight.add(range)
    }
  }

  /** Mutations must be flushed first: they update what this reads. */
  private isCurrentDiagnostic(issue: Diagnostic) {
    return issue.current && (issue.kind !== "accessibility"
      || issue.element.isConnected && issue.element.ownerDocument === document)
  }

  private resolve(id: string) {
    this.flushMutations()
    const diagnostic = this.diagnostics.find(candidate => candidate.id === id)
    if(!diagnostic || !this.isCurrentDiagnostic(diagnostic)) return null
    return diagnostic
  }

  applySuggestion(id: string, index: number) {
    if(!this.enabled || !this.isEnabled || this.composing || this.editor.isEditingLocked || !Number.isInteger(index) || index < 0) return false
    const diagnostic = this.resolve(id)
    const suggestion = diagnostic?.suggestions[index]
    if(!diagnostic || diagnostic.kind === "accessibility" || !suggestion) return false
    const {run, start, end} = diagnostic
    const range = runRange(run, start, end)
    if(!range) return false
    const last = range.endContainer as Text
    const lastOffset = range.endOffset
    const finish = this.editor.doc.beginUndoGroup()
    try {
      if(suggestion.kind === "insertAfter") {
        last.insertData(lastOffset, suggestion.text)
        range.setStart(last, lastOffset + suggestion.text.length)
      }
      else {
        // Edit only character data. Fully enclosed elements and authored
        // comments survive, including empty formatting and custom attributes.
        const replacement = suggestion.kind === "remove" ? "" : suggestion.text
        const original = run.text.slice(start, end)
        let prefix = 0, suffix = 0
        while(prefix < original.length && prefix < replacement.length && original[prefix] === replacement[prefix]) prefix++
        while(suffix < original.length - prefix && suffix < replacement.length - prefix
          && original[original.length - suffix - 1] === replacement[replacement.length - suffix - 1]) suffix++
        const editStart = start + prefix, editEnd = end - suffix
        const inserted = replacement.slice(prefix, replacement.length - suffix)
        const target = run.parts.find(part => editStart < part.start + part.value.length) ?? run.parts.at(-1)!
        const parts = editStart === editEnd ? [] : run.parts.filter(part => part.start < editEnd && part.start + part.value.length > editStart)
        if(editStart === editEnd) target.node.insertData(editStart - target.start, inserted)
        for(const part of [...parts].reverse()) {
          const offset = Math.max(0, editStart - part.start)
          const length = Math.min(part.value.length, editEnd - part.start) - offset
          part.node.replaceData(offset, length, part.node === target.node ? inserted : "")
        }
        range.setStart(target.node, editStart - target.start + inserted.length)
      }
      range.collapse(true)
      const selection = document.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      this.editor.doc.updateLocalSelection()
    }
    finally { finish() }
    this.invalidate()
    return true
  }

  private isIgnored(run: TextRun, issue: ProofreadingIssue, range: Range) {
    return this.ignored.some(ignored => {
      if(ignored.language !== run.language || ignored.kind !== issue.kind || ignored.message !== issue.message
        || ignored.text !== run.text.slice(issue.start, issue.end)) return false
      // Native ranges track separate DOM edits even when one reconciliation
      // replaces the shared text between them. The end keeps the original
      // occurrence anchored when text is inserted at its starting boundary.
      let matches: boolean
      if(ignored.range.endContainer.isConnected && ignored.range.toString().endsWith(ignored.text)) {
        matches = ignored.range.endContainer === range.endContainer && ignored.range.endOffset === range.endOffset
      }
      else {
        const start = this.editor.doc.domPointFromRelativePosition(ignored.start)
        const end = this.editor.doc.domPointFromRelativePosition(ignored.end)
        matches = start?.node === range.startContainer && start.offset === range.startOffset
          && end?.node === range.endContainer && end.offset === range.endOffset
      }
      if(!matches) return false
      // Refresh both anchors after a check so subsequent DOM or remote edits
      // start from the same occurrence in the reconciled document.
      ignored.range = range.cloneRange()
      ignored.start = this.editor.doc.relativePositionFromDOMPoint(range.startContainer, range.startOffset) ?? ignored.start
      ignored.end = this.editor.doc.relativePositionFromDOMPoint(range.endContainer, range.endOffset) ?? ignored.end
      return true
    })
  }

  private isDictionaryWord(run: TextRun, issue: ProofreadingIssue) {
    return issue.kind === "spelling" && this.dictionary.some(word => word.toLowerCase() === run.text.slice(issue.start, issue.end).toLowerCase())
  }

  setDictionary(words: string[]) {
    if(!Array.isArray(words) || !words.every(word => typeof word === "string")) return false
    const dictionary = normalizeProofreadingDictionary(words)
    if(JSON.stringify(dictionary) === JSON.stringify(this.dictionary)) return true
    this.dictionary = dictionary
    this.generation++
    this.diagnostics = this.diagnostics.filter(issue => issue.kind === "accessibility" || !this.isDictionaryWord(issue.run, issue))
    this.paint()
    this.postStatus()
    if(this.enabled && this.isEnabled) void this.checkNow()
    return true
  }

  addWord(id: string) {
    if(!this.enabled || !this.isEnabled || this.composing || this.editor.isEditingLocked) return false
    const issue = this.resolve(id)
    if(!issue || issue.kind !== "spelling") return false
    const [word] = normalizeProofreadingDictionary([issue.run.text.slice(issue.start, issue.end)])
    if(!word) return false
    this.setDictionary([...this.dictionary, word])
    this.editor.postHostMessage({type: proofreadingDictionaryAddEvent, word})
    return true
  }

  ignore(id: string) {
    if(!this.enabled || !this.isEnabled || this.composing || this.editor.isEditingLocked) return false
    const diagnostic = this.resolve(id)
    if(!diagnostic) return false
    if(diagnostic.kind === "accessibility") {
      this.ignoredAccessibility.push({element: diagnostic.element, rule: diagnostic.rule, context: accessibilityContext(diagnostic.element)})
      this.diagnostics = this.diagnostics.filter(candidate => candidate.id !== id)
      this.paint()
      this.postStatus()
      return true
    }
    // Stable shared positions keep this occurrence ignored as surrounding
    // prose changes, without suppressing the same error elsewhere.
    this.editor.doc.syncFromDOM()
    const start = this.editor.doc.relativePositionFromDOMPoint(diagnostic.range.startContainer, diagnostic.range.startOffset)
    const end = this.editor.doc.relativePositionFromDOMPoint(diagnostic.range.endContainer, diagnostic.range.endOffset)
    if(!start || !end) return false
    this.ignored.push({start, end, range: diagnostic.range.cloneRange(), language: diagnostic.run.language,
      text: diagnostic.run.text.slice(diagnostic.start, diagnostic.end), kind: diagnostic.kind, message: diagnostic.message})
    this.diagnostics = this.diagnostics.filter(candidate => candidate.id !== id)
    this.paint()
    this.postStatus()
    return true
  }

  selectIssue(id: string) {
    if(!this.enabled || !this.isEnabled || this.composing || this.editor.isEditingLocked) return false
    const current = this.resolve(id)
    const range = current && (current.kind === "accessibility" ? current.range : runRange(current.run, current.start, current.end))
    if(!range) return false
    const selection = document.getSelection()
    if(!selection) return false
    $.selectRanges([range])
    this.updateSelectedIssue()
    this.postStatus()
    this.editor.doc.updateLocalSelection()
    const target = current?.kind === "accessibility" ? current.element : range.startContainer.parentElement
    target?.scrollIntoView({block: "nearest"})
    return true
  }
}
