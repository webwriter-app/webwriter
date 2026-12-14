type Point = {x: number, y: number}
type Rect = {left: number, top: number, right: number, bottom: number}
type Translate = (source: string) => string
type BindCopy = (element: Element, apply: () => void) => void
type Snapdom = typeof import("@zumer/snapdom").snapdom
export type LoadSnapdom = () => Snapdom | Promise<Snapdom>
export type CanvasStartingViewBounds = Point & {width: number, height: number}
type StartingViewEditing = {
  add(): boolean
  remove(): boolean
  canAdd(): boolean
  canRemove(frame: HTMLDivElement): boolean
  canSelect(frame: HTMLDivElement): boolean
  canMove(frame: HTMLDivElement): boolean
  canResize(frame: HTMLDivElement): boolean
  move(frame: HTMLDivElement, offset: Point): void
  resize(frame: HTMLDivElement, bounds: CanvasStartingViewBounds): void
}
export const canvasFallbackId: string
export const canvasGridSize: number
export const canvasIcons: {hand: string, fit: string, reset: string, zoomIn: string, zoomOut: string}
export function groupCanvasZoomPresets(reset: HTMLButtonElement, fit: HTMLButtonElement, t?: Translate, bind?: BindCopy): HTMLElement
export function updateCanvasZoomControls(controls: HTMLElement | null, zoom: number): void
export type CanvasNavigation = "zoom-in" | "zoom-out" | "actual-size" | "fit-content"
export function canvasStartingView(body?: HTMLElement): HTMLDivElement | null
export function isCanvasStartingView(element: Element): element is HTMLDivElement
export function createCanvasBackground(): HTMLCanvasElement
export function createCanvasPanSurface(): HTMLDivElement
export function edgePanDelta(position: number, start: number, end: number): number
/** The JavaScript module is also embedded verbatim in exports. */
export class CanvasViewer {
  constructor(slot: HTMLSlotElement, background: HTMLCanvasElement, controls: HTMLElement, panSurface?: HTMLElement | null, onChange?: () => void, loadSnapdom?: LoadSnapdom, isAuthoredMutation?: (record: MutationRecord) => boolean, t?: Translate, bind?: BindCopy)
  readonly surface: HTMLElement
  readonly zoom: number
  readonly active: boolean
  items(): Element[]
  clientPoint(x: number, y: number): Point
  mountMinimap(toolbar: HTMLElement, editStartingView?: StartingViewEditing): void
  updateStartingView(): void
  setMinimapRefreshPaused(paused: boolean): void
  zoomAt(zoom: number, point?: Point): void
  fit(): void
  startView(): boolean
  reveal(rect: Rect): void
  revealFragment(): void
  panAtEdge(point: Point): boolean
  applyCamera(): void
  startPan(event: PointerEvent): void
  movePan(event: PointerEvent): void
  endPan(event: PointerEvent): void
  stopPan(pointerId?: number): void
  startPinch(event: TouchEvent, ownsStart: boolean): boolean
  movePinch(event: TouchEvent): void
  endPinch(event?: TouchEvent): void
  updatePanSurface(): void
  continuesWheelPan(event: WheelEvent): boolean
  stopWheelPan(): void
  wheel(event: WheelEvent, respectScrollContainers?: boolean): boolean
  navigate(operation: CanvasNavigation): void
  destroy(): void
}
export const canvasControlsStyles: string
export const canvasViewportStyles: string
export const canvasReaderCopy: readonly string[]
export function mountCanvasReader(loadSnapdom?: LoadSnapdom, translations?: Record<string, string>): {viewer: CanvasViewer, destroy(): void} | null
