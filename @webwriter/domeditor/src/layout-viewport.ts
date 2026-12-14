/** Client coordinates use viewport CSS pixels. World coordinates use the
 * unzoomed coordinates of the authored editing surface. */
type Point = {x: number, y: number}
type Rect = Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom">

export type LayoutViewportOperation = "zoom-in" | "zoom-out" | "actual-size" | "fit-content"
export type LayoutViewAction = "save-starting-view" | "show-starting-view" | "delete-starting-view"

export interface LayoutViewportContext {
  /** Existing appendix slot, preserving authored light DOM and its editor integration. */
  readonly cameraSlot: HTMLSlotElement
  readonly layer: ShadowRoot
  addControl(element: Element): void
  onChange(): void
  toggleHand(): void
  setPanning(active: boolean): void
  translate(source: string): string
  localize(element: Element, apply: () => void): void
  isAuthoredMutation(record: MutationRecord): boolean
  edit?: {
    allows(permission: "select" | "insert" | "delete" | "move" | "style", element: Element): boolean
    change<T>(apply: () => T): T
    remove(element: Element): void
  }
}

/** The live viewport owns its disposable camera and controls. The editor
 * routes input after arbitration with selection and the active widget. */
export interface LayoutViewport {
  readonly surface: HTMLElement
  readonly active: boolean
  readonly zoom: number
  readonly panSurface?: HTMLElement | null
  clientPoint(clientX: number, clientY: number): Point
  reveal(rect: Rect): void
  panAtEdge(point: Point): boolean
  navigate(operation: LayoutViewportOperation): void
  setHand(active: boolean): void
  startPan(event: PointerEvent): void
  movePan(event: PointerEvent): void
  endPan(event: PointerEvent): void
  stopPan(pointerId?: number): void
  startPinch(event: TouchEvent, ownsStart: boolean): boolean
  movePinch(event: TouchEvent): void
  endPinch(event?: TouchEvent): void
  continuesWheelPan(event: WheelEvent): boolean
  stopWheelPan(): void
  wheel(event: WheelEvent, respectScrollContainers?: boolean): boolean
  setMinimapRefreshPaused?(paused: boolean): void
  runViewAction?(action: LayoutViewAction): boolean
  refresh?(showControls: boolean): void
  destroy(): void
}
