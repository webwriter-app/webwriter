import {ShapeKeyboard} from "./components/shape-keyboard"
import {MathKeyboard} from "./components/math-keyboard"
import {LinkKeyboard} from "./components/link-keyboard"
import {mathKeyboardTabEvent, shapeKeyboardInputEvent} from "./editor-bridge"
import {isGraphicShapeType, type GraphicMode, type GraphicShapePaint} from "./graphic"
import {isLinkEdit, type AttachmentSource, type AttachmentMediaPreview} from "./links"
import {t} from "./site-language"
import {$} from "./utility"
import type {DistributionReaderContext} from "./distribution-reader"

/** Use the editor's input panes locally, without a host window or command bridge. */
export function installReaderKeyboards(context: DistributionReaderContext) {
  const editor = context.editor!
  const {graphic, math, selection, mark} = editor.features
  const pane = document.createElement("div")
  pane.className = "◆reader-keyboard"
  pane.contentEditable = "false"
  pane.hidden = true
  const reopen = document.createElement("button")
  reopen.type = "button"
  // Applying a draft can replace its input during keydown. Keep Enter in
  // the pane even after the original event target has been disconnected.
  pane.addEventListener("keydown", event => event.stopPropagation())
  editor.addAppendix(pane)
  let keyboard: ShapeKeyboard | MathKeyboard | LinkKeyboard | undefined
  let owner: Element | null = null
  let linkRange: Range | undefined

  const active = () => {
    if(!editor.allowsSelection("edit") || editor.isEditingLocked || selection.isInDragSelection) return null
    const capture = selection.captureSelectedElement
    if(capture?.localName === "svg") return capture
    const formula = math.activeMath
    if(formula && (formula.getAttribute("display") !== "block" || capture === formula) && editor.allows("edit", formula)) return formula
    // A new link has a draft and a selection before there is an anchor in the DOM.
    const current = document.getSelection()
    if(!current?.rangeCount) return null
    const kind = mark.getAttachmentState() ? "attachment" : mark.getLinkState()?.kind
    if(!kind || !mark.readerMarks?.().has(kind)) return null
    const node = current.getRangeAt(0).commonAncestorContainer
    const target = node instanceof Element ? node : node.parentElement
    return target && editor.allows("edit", target) ? target : null
  }
  const refresh = () => {
    // Typing into the URL field temporarily moves the native selection out of the link.
    if(keyboard instanceof LinkKeyboard && editor.appendix.activeElement === keyboard
      && !selection.captureSelectedElement && editor.allows("edit", owner)) return
    const target = active()
    if(target !== owner) {
      keyboard?.remove()
      keyboard = undefined
      linkRange = undefined
      owner = target
      reopen.hidden = true
    }
    pane.hidden = !target
    if(!target) return
    if(target.localName === "svg") {
      const state = graphic.getState()
      if(!state?.capture) { pane.hidden = true; return }
      const shapes = keyboard instanceof ShapeKeyboard ? keyboard : new ShapeKeyboard()
      shapes.mode = state.mode ?? "select"
      shapes.insertionDisabled = mark.isSVGTextSelection
      shapes.canDeleteSelection = !!state.canDeleteSelection && !shapes.insertionDisabled
      keyboard = shapes
      reopen.textContent = t("Show shape keyboard")
    }
    else if(target === math.activeMath) {
      const keys = keyboard instanceof MathKeyboard ? keyboard : new MathKeyboard()
      keys.display = math.getState()!.display
      keyboard = keys
      reopen.textContent = t("Show formula keyboard")
    }
    else {
      const attachment = mark.getAttachmentState()
      const state = attachment ? null : mark.getLinkState()
      if(!state && !attachment) { pane.hidden = true; return }
      const link = keyboard instanceof LinkKeyboard ? keyboard : new LinkKeyboard()
      linkRange = document.getSelection()?.getRangeAt(0).cloneRange()
      link.attachment = attachment
      link.state = state
      keyboard = link
      reopen.textContent = t("Show link keyboard")
    }
    if(!keyboard.isConnected) pane.replaceChildren(keyboard, reopen)
  }

  const restoreLinkSelection = () => {
    if(!linkRange || !owner?.contains(linkRange.commonAncestorContainer) || !editor.allows("edit", owner)) return
    $.selectRange(linkRange.startContainer, linkRange.startOffset, linkRange.endContainer, linkRange.endOffset)
  }
  const show = (open: boolean) => {
    const current = keyboard
    if(!current) return
    if(!open && keyboard instanceof ShapeKeyboard) keyboard.cancelInput()
    if(!open && keyboard instanceof LinkKeyboard) {
      const field = keyboard.shadowRoot?.activeElement
      if(field instanceof HTMLElement) field.blur()
      restoreLinkSelection()
      const identity = keyboard.state?.identity
      if(identity) mark.actions.cancelLinkKindDraft({type: "cancelLinkKindDraft", identity})
    }
    // Cancelling a draft may synchronously remove or replace this keyboard.
    if(keyboard !== current) return
    current.hidden = !open
    reopen.hidden = open
  }
  reopen.onpointerdown = event => event.preventDefault()
  reopen.onclick = () => show(true)
  for(const name of ["shape", "math", "link"]) pane.addEventListener(name + "-keyboard-close", () => show(false))
  type Commands = {
    "shape-keyboard-command": Omit<Parameters<typeof graphic.actions.addGraphicShape>[0], "type">
    "shape-keyboard-preview": Omit<Parameters<typeof graphic.actions.setGraphicShapePreview>[0], "type">
    "shape-paint-change": {paint: GraphicShapePaint}
    "shape-brush-preview": {paint: GraphicShapePaint | null, mode: GraphicMode}
    "ribbon-button-click": {label: string}
    "math-keyboard-command": {command: string}
    "attachment-command": AttachmentSource & {identity: string}
    "attachment-media-preview": AttachmentMediaPreview
    "link-keyboard-command": unknown
  }
  const onCommand = <K extends keyof Commands>(type: K, run: (detail: Commands[K]) => void) => {
    pane.addEventListener(type, event => {
      if(event.target !== keyboard || keyboard?.hidden || !owner) return
      if(keyboard instanceof LinkKeyboard) restoreLinkSelection()
      if(owner === active()) run((event as CustomEvent<Commands[K]>).detail)
    })
  }
  onCommand("shape-keyboard-command", detail => {
    if(isGraphicShapeType(detail.shape)) graphic.actions.addGraphicShape({...detail, type: "addGraphicShape"})
  })
  onCommand("shape-keyboard-preview", detail => graphic.actions.setGraphicShapePreview({...detail, type: "setGraphicShapePreview"}))
  onCommand("shape-paint-change", ({paint}) => graphic.actions.setGraphicDrawPaint({type: "setGraphicDrawPaint", paint}))
  onCommand("shape-brush-preview", ({paint, mode}) => {
    if(!(keyboard instanceof ShapeKeyboard)) return
    if(paint && keyboard.mode !== mode) graphic.actions.setGraphicMode({type: "setGraphicMode", mode, paint})
    else graphic.actions.setGraphicDrawPaint({type: "setGraphicDrawPaint", paint: paint ?? keyboard.paint})
  })
  onCommand("ribbon-button-click", ({label}) => {
    if(!(keyboard instanceof ShapeKeyboard)) return
    if(label === "delete-graphic-shapes") graphic.actions.deleteGraphicShapes({type: "deleteGraphicShapes"})
    else if(label.startsWith("graphic-mode:")) graphic.actions.setGraphicMode({
      type: "setGraphicMode", mode: label.slice("graphic-mode:".length) as GraphicMode, paint: keyboard.paint,
    })
  })
  onCommand("math-keyboard-command", ({command}) => math.actions.editMath({type: "editMath", command: "keyboard:" + command}))
  onCommand("attachment-media-preview", ({identity, mediaId}) =>
    mark.actions.previewAttachmentMedia({type: "previewAttachmentMedia", identity, mediaId}))
  onCommand("attachment-command", async source => {
    const link = keyboard
    if(!(link instanceof LinkKeyboard) || link.attachmentBusy || link.attachment?.identity !== source.identity) return
    link.attachmentBusy = true
    link.error = ""
    try { await mark.attach(source.identity, source) }
    catch(error) { link.error = String(error) }
    finally { link.attachmentBusy = false; refresh() }
  })
  onCommand("link-keyboard-command", edit => {
    if(!(keyboard instanceof LinkKeyboard) || !isLinkEdit(edit)) return
    try {
      mark.editLink(edit)
      keyboard.error = ""
    }
    catch(error) { keyboard.error = String(error) }
  })
  context.listen(editor.appendix, shapeKeyboardInputEvent, event => {
    if(keyboard instanceof ShapeKeyboard && !keyboard.hidden && owner === active()) keyboard.handleInput((event as CustomEvent).detail)
  })
  context.listen(editor.appendix, mathKeyboardTabEvent, event => {
    if(keyboard instanceof MathKeyboard && !keyboard.hidden && owner === active()) keyboard.cycleLayout((event as CustomEvent).detail.backward)
  })
  context.listen(window, "blur", () => { if(keyboard instanceof ShapeKeyboard) keyboard.cancelInput() })
  context.listen(window, "webwriter-distribution-selection", refresh)
  context.listen(window, "webwriter-distribution-marks", refresh)
  refresh()
  return () => {
    refresh()
    if(keyboard instanceof LinkKeyboard && !pane.hidden) {
      show(true)
      void keyboard.focusInput()
    }
  }
}
