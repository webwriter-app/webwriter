export type RibbonInputEventDetail = {
  input: HTMLElement
  relatedTarget?: EventTarget | null
  relatedTargetIsInput?: boolean
}

export const isRibbonInput = (target: EventTarget | null): target is HTMLElement => {
  if(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return true
  }
  return target instanceof HTMLElement && (
    // designMode reports even drawer icons as editable. Only actual fields take focus.
    target.isContentEditable && target.ownerDocument.designMode !== "on" ||
    target.getAttribute("contenteditable") !== null && target.getAttribute("contenteditable") !== "false" ||
    target.getAttribute("role") === "textbox"
  )
}

export const ribbonInputFromEvent = (event: Event) => event.composedPath().find(isRibbonInput)

export function preserveEditorFocusOnPointerDown(host: HTMLElement, event: MouseEvent, usesNativeInteraction = () => false) {
  if(event.button !== 0) return

  const input = ribbonInputFromEvent(event)
  if(input) {
    host.dispatchEvent(new CustomEvent<RibbonInputEventDetail>("ribbon-input-pointerdown", {
      detail: {input},
      bubbles: true,
      composed: true,
    }))
    return
  }

  if(usesNativeInteraction()) return

  // Keep the editor iframe as the active element while the ribbon is used
  // with a pointer. The click event still performs the ribbon action.
  event.preventDefault()
}
