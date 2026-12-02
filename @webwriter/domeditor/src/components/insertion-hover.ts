export type InsertionHoverSource = "pointer" | "focus"

type HoverSources = {pointer: boolean, focus: boolean, active: boolean}

export function showsInsertionHover(action: string) {
  return action !== "element:math" && !action.startsWith("insert-math:") && !action.startsWith("list-style:")
}

/** Tracks overlapping pointer and focus events for the rows of one control. */
export class InsertionHover {
  private readonly sources = new WeakMap<Element, HoverSources>()
  private activeTarget: Element | null = null

  constructor(private readonly owner: Element) {}

  update(target: Element, source: InsertionHoverSource, hovered: boolean, eligible: boolean, tag: string | null) {
    const state = this.sources.get(target) ?? {pointer: false, focus: false, active: false}
    state[source] = hovered
    this.sources.set(target, state)
    const active = eligible && (state.pointer || state.focus)
    if(active === state.active) return
    if(active && this.activeTarget && this.activeTarget !== target) {
      this.resetSources(this.activeTarget)
      this.emit(false)
    }
    state.active = active
    if(active) this.activeTarget = target
    else if(this.activeTarget === target) this.activeTarget = null
    this.emit(active, active ? tag : null)
  }

  clear(target = this.activeTarget) {
    if(!target) return
    this.resetSources(target)
    if(this.activeTarget !== target) return
    this.activeTarget = null
    this.emit(false)
  }

  clearDisconnected() {
    if(this.activeTarget && !this.activeTarget.isConnected) this.clear()
  }

  private resetSources(target: Element) {
    const state = this.sources.get(target)
    if(state) state.pointer = state.focus = state.active = false
  }

  private emit(hovered: boolean, tag?: string | null) {
    this.owner.dispatchEvent(new CustomEvent<{hovered: boolean, tag?: string}>("insertion-hover-change", {
      detail: {hovered, ...(tag ? {tag} : {})}, bubbles: true, composed: true,
    }))
  }
}
