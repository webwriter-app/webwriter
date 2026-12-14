/** Synchronous, light-DOM editing supplied by a widget. The editor owns UI,
 * the permission check, selection changes and the undo group. */
export interface StructuralEditing {
  label: string
  scope(node: Node | null): HTMLElement | null
  part(node: Node | null): StructuralPart | null
  presentation?(element: Element): {name: string, icon: string} | null
  /** Optional structural constraints on a proposed light-DOM child sequence. */
  allowsChildren?(parent: Element, nodes: readonly Node[], complete: boolean): boolean | null
  actions(context: StructuralContext): readonly StructuralAction[]
  inputAction?(event: KeyboardEvent | InputEvent, context: StructuralContext): string | "block" | null
  drop?(source: HTMLElement, point: {x: number, y: number}, context: StructuralContext): StructuralDrop | null
}

export type StructuralPermission = "insert" | "select" | "move" | "edit" | "delete" | "style"

export interface StructuralContext {
  readonly target: Node | null
  readonly range: Range | null
  /** Editor computes this from the live selection for deletion commands. */
  atBoundary(scope: Element, direction: "backward" | "forward"): boolean
  /** Confirms the editor can extend or extract the current range. */
  canEditRange(range: Range): boolean
  allows(permission: StructuralPermission, target: Element): boolean
}

export interface StructuralPart {
  element: HTMLElement
  label: string
  /** Resizing on the flow axis of the part. */
  resize?: "inline" | "block"
  selectOnBackground?: boolean
}

export interface StructuralSelection {
  element: HTMLElement
  /** Omit for the first editable position. */
  offset?: number
}

export interface StructuralAction {
  id: string
  label: string
  text?: string
  target: HTMLElement
  permission: StructuralPermission
  /** Buttons can be anchored to the target or one of its pseudo-elements. */
  placement?: "after" | "controls" | "toolbar"
  icon?: string
  run(): StructuralSelection | null
}

export interface StructuralDrop {
  parent: HTMLElement
  before: Node | null
  indicator: {left: number, top: number, width: number, height: number}
  run(): boolean
}

let structuralChildren: ((parent: Element, nodes: readonly Node[], complete: boolean) => boolean | null) | undefined
export function setStructuralChildrenResolver(resolve?: typeof structuralChildren) { structuralChildren = resolve }
export function allowsStructuralChildren(parent: Element, nodes: readonly Node[], complete: boolean) {
  return structuralChildren?.(parent, nodes, complete) ?? null
}
