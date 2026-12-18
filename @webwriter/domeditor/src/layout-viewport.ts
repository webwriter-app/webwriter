/** Client coordinates use viewport CSS pixels. World coordinates use the
 * unzoomed coordinates of the authored editing surface. */
type Point = {x: number, y: number}
type Rect = Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom">

export type LayoutViewportOperation = "zoom-in" | "zoom-out" | "actual-size" | "fit-content"
export type LayoutViewAction = "save-starting-view" | "show-starting-view" | "delete-starting-view"

export interface LayoutViewportContext {
  /** Aborts when this mount ends, including if mounting is declined or throws. */
  readonly signal: AbortSignal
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

export interface LayoutViewportEventOptions {
  /** Whether a new gesture or touch contact may begin. Active gestures may continue. */
  allowStart?: boolean
  /** Leave a new wheel pan to a scrollable descendant, unless set to false. */
  respectScrollContainers?: boolean
}

export type LayoutViewportGesture = "pan" | "pinch" | "wheel"

/** The live viewport owns its camera and controls for the context's lifetime.
 * The editor routes input after arbitration with selection and the active widget. */
export interface LayoutViewport extends EventListenerObject {
  readonly surface: HTMLElement
  readonly active: boolean
  readonly zoom: number
  readonly panSurface?: HTMLElement | null
  clientPoint(clientX: number, clientY: number): Point
  reveal(rect: Rect): void
  panAtEdge(point: Point): boolean
  navigate(operation: LayoutViewportOperation): void
  setHand(active: boolean): void
  /** Returns true when it consumes wheel input or claims a new pinch. */
  handleEvent(event: Event, options?: LayoutViewportEventOptions): boolean
  /** Cancel particular gestures or, with no arguments, all gestures. */
  cancelGestures(...gestures: LayoutViewportGesture[]): void
  setMinimapRefreshPaused?(paused: boolean): void
  runViewAction?(action: LayoutViewAction): boolean
  refresh?(showControls: boolean): void
}
