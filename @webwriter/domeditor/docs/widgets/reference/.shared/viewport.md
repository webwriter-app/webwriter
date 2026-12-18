### Viewport

<!-- library:lit -->
Viewport zooms and pans one window onto content that is larger than the widget. Use it for a diagram, a map, a floor plan, or a canvas.

Import `Viewport` from `@webwriter/lit/viewport`. The controller has `x`, `y`, `scale`, `min`, `max`, `width`, and `height`. The methods are `zoomBy(factor, about?)`, `zoomTo(scale, about?)`, `panBy(dx, dy)`, `fit(call?)`, `fitted()`, `centerOn(point, scale?, motion?)`, `setView(view, motion?)`, `autoPan(clientX, clientY)`, `autoPanWhile(source)`, `toWorld(clientX, clientY)`, `toClient(worldX, worldY)`, and `contentChanged()`. A world point `w` is drawn at `w * scale + (x, y)` in CSS pixels from the top-left corner of the window. The module also exports the types `ViewportFitCall`, `ViewportFitDetail`, `ViewportFitOptions`, `ViewportFollow`, `ViewportMotion`, `ViewportSnapshot`, `ViewportStart`, `ViewportWheel`, and `WorldBox`.

<!-- /library -->
<!-- library:vanilla -->
Viewport zooms and pans one window onto larger content. `ViewportCore` is in `@webwriter/widget/viewport`; the bindings are `useViewport`, `useViewport`, `viewportStore`, and `injectViewport`.

Mark the window with `data-ww-viewport`, `data-ww-viewport="canvas"`, or `data-ww-viewport="external"`. Add `data-ww-viewport-controls` for the zoom buttons and `data-ww-viewport-save="name"` to keep the view in an attribute. See [Viewport](lit.md#viewport).

The core has `getSnapshot()` with `x`, `y`, `scale`, `min`, `max`, `width`, and `height`. A world point `w` is drawn at `w * scale + (x, y)` in CSS pixels from the top-left corner of the window. The methods are `zoomBy(factor, about?)`, `zoomTo(scale, about?)`, `panBy(dx, dy)`, `fit(call?)`, `fitted()`, `centerOn(point, scale?, motion?)`, `setView(view, motion?)`, `autoPan(clientX, clientY)`, `autoPanWhile(source)`, `toWorld(clientX, clientY)`, `toClient(worldX, worldY)`, and `contentChanged()`. The module also exports the types `ViewportFitCall`, `ViewportFitDetail`, `ViewportFitOptions`, `ViewportFollow`, `ViewportInsets`, `ViewportMotion`, `ViewportPointerSource`, `ViewportSnapshot`, `ViewportStart`, `ViewportWheel`, and `WorldBox`.

<!-- /library -->
| Declaration | Meaning |
|---|---|
<!-- library:lit -->
| `data-ww-viewport` | The window. A widget has one. By default it is a scroll container: panning is its scroll position, and zoom is the CSS `zoom` of its first child. |
| `data-ww-viewport="canvas"` | The window is a surface that the widget draws. A `<canvas data-ww-viewport>` is the same. The module keeps `x`, `y`, and `scale`, and the widget applies them. |
<!-- /library -->
<!-- library:vanilla -->
| `data-ww-viewport` | The window. By default it is a scroll container: panning is its scroll position, and zoom is the CSS `zoom` of its first child. |
| `data-ww-viewport="canvas"` | The window is a surface that the widget draws. The core keeps `x`, `y`, and `scale`, and the widget applies them. |
<!-- /library -->
| `data-ww-viewport="external"` | A library owns the view. Pass `adapter` so that the buttons and keys can drive it. |
| `data-ww-viewport-zoom="min max"` | The zoom limits. The default is `0.25 4`. |
| `data-ww-viewport-fit="content\|width\|none"` | What fit shows. The default is `content`. |
| `data-ww-viewport-pan="x\|y"` | Restricts input panning to one axis. |
| `data-ww-viewport-save="name"` | The widget attribute that keeps the view as `x y scale`, the world point in the center of the window and the scale. |
<!-- library:lit -->
| `data-ww-viewport-controls` | An element that receives four buttons: zoom out, zoom in, the current percent (which resets to 100 %), and fit. |

The attributes in the subsections below refine the wheel, the first view, the fit, and drops. Each of them has an option, and an attribute on the window wins over its option.

The options are `can`, `canSave`, `bounds`, `margin`, `adapter`, `rendered`, `messages`, and the options behind the attributes below: `wheel`, `start`, `resize`, and `fit`. `bounds` returns the extent of the content in world coordinates for the canvas form. Fit shows it, and panning stays within it. `margin` is how far in CSS pixels the content can be panned past each edge of `bounds`.

```ts
import {LitElementWw, type Options} from "@webwriter/lit"
import {Permissions} from "@webwriter/lit/permissions"
import {Viewport} from "@webwriter/lit/viewport"
import {html} from "lit"

class WwFloorPlan extends LitElementWw {
  static properties = {
    src: {type: String, reflect: true},
    allowPanning: {type: Boolean, attribute: "allow-panning", reflect: true},
  }

  options = {
    allowPanning: {type: "checkbox", permission: true, label: {_: "Learners may pan and zoom the plan"}},
  } satisfies Options

  declare src: string
  declare allowPanning: boolean

  #permissions = new Permissions(this)
  #viewport = new Viewport(this, {
    can: () => this.#permissions.can("allowPanning"),
    canSave: () => this.#permissions.editing,
  })

  constructor() {
    super()
    this.src = ""
    this.allowPanning = false
  }

  render() {
    return html`
      <div style="height: 300px" data-ww-viewport data-ww-viewport-zoom="0.5 4" data-ww-viewport-save="view" aria-label="Floor plan">
        <img src=${this.src} width="1200" height="800" alt="" />
      </div>
      <div data-ww-viewport-controls></div>
      <output>${Math.round(this.#viewport.scale * 100)} %</output>
    `
  }
}

customElements.define("ww-floor-plan", WwFloorPlan)
```

- Wheel, drag, pinch, keys, and buttons change the view. `Ctrl` or `⌘` with the wheel zooms. In the scroll form the wheel pans natively. The keys are the arrow keys, `+`, `-`, and `0`. While the window has focus, holding Space turns a drag into panning. The middle button does the same.
- `can` gates input and locks the view when it returns false. The methods of the controller are the widget's own code and always work.
- The view is saved to the `data-ww-viewport-save` attribute after it has been still for 200 ms, as one undo step. A fitted view removes the attribute. The module saves in every mode. Pass `canSave: () => permissions.editing` to save the authors' view only.
- A saved view that changes from outside, through undo or another participant, is shown.
- The module adds `tabindex="0"`, `role="group"`, and an `aria-label` to the window where the template has none. Buttons that can do nothing get `aria-disabled`.
- The scroll form writes its zoom into the module's own style sheet, not into the template.
- The controller renders the widget again when the scale changes, and in the canvas form also when the position or size changes.

The next example is a map in the canvas form. It zooms with the plain wheel, opens on a chosen place, fits with some room around the content, glides to a site on a button, and shows why the view was last fitted. The subsections explain each part.

```ts
import {css, html} from "lit"
import {LitElementWw} from "@webwriter/lit"
import {Viewport, type ViewportFitDetail} from "@webwriter/lit/viewport"

type Site = {id: string; name: string; x: number; y: number}

const SITES: Site[] = [
  {id: "gate", name: "Gate", x: 140, y: 120},
  {id: "hall", name: "Hall", x: 520, y: 360},
  {id: "tower", name: "Tower", x: 980, y: 640},
]
const BOARD = {x: 0, y: 0, width: 1200, height: 800}

class WwSiteMap extends LitElementWw {
  static properties = {
    reason: {state: true},
  }

  static styles = css`
    .board { position: relative; height: 280px; overflow: hidden; border: 1px solid #c8c8c8; background: #f4f4f5; }
    .world { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; }
    .site { position: absolute; padding: 2px 8px; border: 1px solid #475569; background: white; white-space: nowrap; }
    [data-ww-viewport-controls] { position: absolute; right: 6px; top: 6px; }
  `

  declare reason: string

  #viewport = new Viewport(this, {
    bounds: () => BOARD,
    wheel: "zoom",
    start: () => ({centre: SITES[0], scale: 1.5}),
    fit: {padding: 24, maxScale: 1},
  })

  constructor() {
    super()
    this.reason = ""
    this.addEventListener("ww-viewportfit", (event: Event) => {
      this.reason = (event as CustomEvent<ViewportFitDetail>).detail.reason
    })
  }

  render() {
    const {x, y, scale} = this.#viewport
    return html`
      <div class="board" data-ww-viewport="canvas" data-ww-viewport-zoom="0.25 4" aria-label="Site map">
        <div class="world" style="transform: translate(${x}px, ${y}px) scale(${scale})">
          ${SITES.map(site => html`<span class="site" style="left: ${site.x}px; top: ${site.y}px">${site.name}</span>`)}
        </div>
        <span data-ww-viewport-controls></span>
      </div>
      ${SITES.map(site => html`<button @click=${() => this.#viewport.centerOn(site, 2, {animate: true})}>${site.name}</button>`)}
      <button @click=${() => this.#viewport.fit({animate: true})}>Whole map</button>
      <output>${this.reason}</output>
    `
  }
}

customElements.define("ww-site-map", WwSiteMap)
```

<!-- /library -->
<!-- library:vanilla -->
| `data-ww-viewport-controls` | An element that receives four buttons: zoom out, zoom in, the current percent, and fit. |

The options are `can`, `canSave`, `bounds`, `margin`, `adapter`, `rendered`, `messages`, and the options behind the attributes of the subsections below: `wheel`, `start`, `resize`, and `fit`. An attribute on the window wins over its option. `bounds` returns the extent of the content in world coordinates for the canvas form. Fit shows it, and panning stays within it. `margin` is how far in CSS pixels the content can be panned past each edge of `bounds`. Call `contentChanged()` when the answer of `bounds` changes without a render.

<!-- /library -->
#### Wheel

`data-ww-viewport-wheel` (option `wheel`) says what the plain wheel does over the window. `Ctrl` or `⌘` with the wheel and a pinch on a trackpad zoom in every mode.

| Value | The plain wheel |
|---|---|
| `pan` | Pans. This is the default. |
| `zoom` | Zooms about the pointer. A sideways wheel (one with only `deltaX`) still pans. |
| `page` | Is left to the page, so that the page scrolls over the window. This applies to the canvas form. A scroll container scrolls natively anyway. |

<!-- library:lit -->
At the limit of the view a panning wheel goes on to the page. Use `zoom` for a surface that fills the screen, such as a diagram editor, and `page` for a window that sits inside a longer page.

<!-- /library -->
<!-- library:vanilla -->
Use `zoom` for a surface that fills the screen, such as a diagram editor, and `page` for a window that sits inside a longer page.

<!-- /library -->
#### Start view and centering

The first view of a window is applied once, when the window first has a size. The order is a view carried over from a replaced window, the saved view, the start view, and then the fit. A saved view always wins over the start view.

<!-- library:lit -->
`data-ww-viewport-start` takes `fit` or `x y scale`. The numbers are the world point in the center of the window and the scale, as in `data-ww-viewport-save`. The scale is optional and defaults to 1. The option `start` takes a value or a function that the module asks once.

<!-- /library -->
<!-- library:vanilla -->
`data-ww-viewport-start` takes `fit` or `x y scale`. The numbers are the world point in the center of the window and the scale, as in `data-ww-viewport-save`. The scale is optional and defaults to 1. The option `start` takes a value or a function that the core asks once.

<!-- /library -->
| `start` value | First view |
|---|---|
| `"fit"` | The fitted view, as if there were no start view. |
| `{centre, scale?}` | A world point in the center of the window. |
| `{x, y, scale?}` | The position of the world's origin, in CSS pixels from the corner of the window. |
| `{box}` | A box of the world, fitted once. The view stays there until something changes it. |

`centerOn(point, scale?, motion?)` puts a world point in the center of the window and optionally sets the scale. `setView({x, y, scale?})` sets where the world's origin is drawn, and `setView({scale})` sets the scale about the center. Both return a promise that resolves when the view is there. `{animate: true}` glides for 350 ms, and a number is the duration in milliseconds. The animation never runs for a reader who prefers reduced motion, and any other change of the view ends it, which also settles the promise. A call before the window has a size is applied when the window opens. After either call the view is no longer a fitted view.

#### Fitting

A fit shows the content in the window. The content is the box that `fit.target` returns, or else the box that `bounds` returns, in the canvas form, and the first child of the window in the scroll form. A view counts as fitted from its first view, when there is no saved or start view, and after `fit()`, the fit button, and the `0` key. It stays fitted until something else changes it: a zoom, a pan, `zoomTo`, `zoomBy`, `panBy`, `setView`, `centerOn`, or a start or saved view.

| Attribute | Option `fit` | Meaning |
|---|---|---|
| `data-ww-viewport-fit-padding="px"` | `padding` | Room kept free around the content (canvas form). |
| `data-ww-viewport-fit-max="scale"` | `maxScale` | The largest scale a fit chooses, so that small content is not enlarged. |
| `data-ww-viewport-fit-inset="top right bottom left"` | `inset` | A part of the window that something else covers, such as a drawer. One to four numbers, as CSS margins. The option takes a number or `{top, right, bottom, left}` (canvas form). |
| `data-ww-viewport-follow="all\|window\|none"` | `follow` | When a fitted view fits again by itself. |
| | `target` | A function that returns the box to fit instead of `bounds`, such as the gates instead of the whole board. The fit button and the `0` key use it too (canvas form). |

<!-- library:lit -->
`fit` may also be a function, which the module asks at every fit.

`follow` takes these values.

<!-- /library -->
<!-- library:vanilla -->
`fit` may also be a function, which the core asks at every fit. `follow` takes these values.

<!-- /library -->
- `all` (the default) fits again when the window or the content changes size.
- `window` fits again only when the window changes size.
- `none` never fits again: the view is fitted once and then left alone.

A view that is not fitted keeps its place when the window resizes. `data-ww-viewport-resize="offset|centre"` (option `resize`) says what stays still: the screen offset of the world (the default), or the world point in the center of the window.

<!-- library:lit -->
`fit(call?)` returns a promise with the snapshot of the view (`x`, `y`, `scale`, `min`, `max`, `width`, `height`). The call takes `animate`, which works as for `centerOn()` and applies to the canvas form only, a `follow` for this fit alone, and `box`, a box of the world to fit instead of the content (canvas form). `fit({follow: "none"})` fits once and leaves the view alone, and `fit({box})` does the same for a chosen box. In the external form the library fits and ignores the options.

`fitted()` returns a promise that resolves when the view is a fitted one that is up to date: at once if it is, and otherwise after the next fit. It rejects with an `AbortError` when the widget disconnects first. Await it before code that needs the view, such as a first measurement.

After every fit the host dispatches `ww-viewportfit`. Its `detail` is the snapshot and a `reason`: `open` for the first view, `request` for `fit()`, the fit button, or the `0` key, and `follow` for a fit that the module made because the window or the content changed size.

<!-- /library -->
<!-- library:vanilla -->
`fit(call?)` returns a promise with the snapshot of the view. The call takes `animate`, which works as for `centerOn()` and applies to the canvas form only, a `follow` for this fit alone, and `box`, a box of the world to fit instead of the content (canvas form). `fit({follow: "none"})` fits once and leaves the view alone, and `fit({box})` does the same for a chosen box. In the external form the library fits and ignores the options.

`fitted()` returns a promise that resolves when the view is a fitted one that is up to date: at once if it is, and otherwise after the next fit. It rejects with an `AbortError` when the core disconnects first. Await it before code that needs the view, such as a first measurement.

After every fit the host dispatches `ww-viewportfit`. Its `detail` is the snapshot and a `reason`: `open` for the first view, `request` for `fit()`, the fit button, or the `0` key, and `follow` for a fit that the core made because the window or the content changed size.

<!-- /library -->
#### Panning at the edge

`autoPan(clientX, clientY)` is one step of panning for a pointer in a band at the edge of the window. The band is 64 pixels wide, or a quarter of the window when that is smaller. The view moves towards what lies beyond, up to 16 pixels per call and faster the closer the pointer is to the edge. The method returns whether the view moved, does nothing for a pointer outside the window, and stops at the limits of the view.

<!-- library:lit -->
Call it once per animation frame during a drag that began elsewhere. `autoPanWhile(source)` does that for you until the gesture ends. `source` is any object with `last.clientX`, `last.clientY`, and an `ended` abort signal, such as a `PointerGesture` from `@webwriter/widget/gesture`. [Drag](#drag) calls `autoPan` by itself for a target in world coordinates.

<!-- /library -->
<!-- library:vanilla -->
Call it once per animation frame during a drag that began elsewhere. `autoPanWhile(source)` does that until the gesture ends. `source` is any object with `last.clientX`, `last.clientY`, and an `ended` abort signal, such as a `PointerGesture` from `@webwriter/widget/gesture`. [Drag](#drag) calls `autoPan` by itself for a target in world coordinates.

<!-- /library -->
#### Dropping into a viewport

<!-- library:lit -->
A drag that ends on the window of a canvas viewport gives the point in the world, under the pan and zoom of the view. Mark the window as a point target in world coordinates with `data-ww-drop-space="world"` and pass the viewport's `core` as the `viewport` option of [Drag](#drag).

```html
<div data-ww-viewport="canvas" data-ww-drop="chip" data-ww-drop-position="point" data-ww-drop-space="world" data-ww-drop-grid="20"></div>
```

`ww-dragcommit` then reports `x` and `y` as the world point under the top-left corner of the lifted item. `data-ww-drop-grid` is in world units. The arrow keys move a keyboard drop by one grid cell, or by 10 world units without a grid and 1 with Shift. The view pans while the pointer is held at the edge of the window. Without the `viewport` option the target is measured as an ordinary point target, and the widget warns in development.

The example takes a chip from a sidebar and places it on the board. The sidebar can cover the left side of the window, so the fit leaves that part free with `data-ww-viewport-fit-inset`.

```ts
import {css, html} from "lit"
import {repeat} from "lit/directives/repeat.js"
import {LitElementWw} from "@webwriter/lit"
import {Drag, type DragCommitDetail} from "@webwriter/lit/drag"
import {Viewport} from "@webwriter/lit/viewport"

type Chip = {id: string; x: number; y: number}

class WwChipBoard extends LitElementWw {
  static properties = {
    chips: {state: true},
    drawer: {type: Boolean},
  }

  static styles = css`
    :host { display: flex; height: 260px; }
    .side { width: 100px; padding: 6px; border: 1px solid #c8c8c8; }
    .source { padding: 4px; border: 1px solid #555; background: white; cursor: grab; touch-action: none; }
    .board { position: relative; flex: 1; min-width: 0; overflow: hidden; border: 1px solid #c8c8c8; background: #f4f4f5; }
    .world { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; }
    .chip { position: absolute; width: 60px; height: 30px; box-sizing: border-box; border: 1px solid #555; background: #bfdbfe; }
    [data-ww-drop-over] { background-color: #e0f2fe; }
  `

  declare chips: Chip[]
  declare drawer: boolean

  #viewport = new Viewport(this, {bounds: () => ({x: 0, y: 0, width: 1200, height: 800})})
  #drag = new Drag(this, {viewport: this.#viewport.core})

  constructor() {
    super()
    this.chips = []
    this.drawer = false
  }

  #drop(event: CustomEvent<DragCommitDetail>) {
    const {x, y} = event.detail
    if (x === null || y === null) return
    this.chips = [...this.chips, {id: `chip-${this.chips.length}`, x, y}]
  }

  render() {
    const {x, y, scale} = this.#viewport
    return html`
      <div class="side">
        <div class="source" data-ww-drag="chip" data-ww-drag-effect="copy" data-ww-key="and" data-ww-label="AND gate" tabindex="0">AND</div>
      </div>
      <div
        class="board"
        data-ww-viewport="canvas"
        data-ww-viewport-fit-inset=${this.drawer ? "0 0 0 100" : "0"}
        data-ww-drop="chip"
        data-ww-drop-position="point"
        data-ww-drop-space="world"
        data-ww-drop-grid="20"
        aria-label="Board"
        @ww-dragcommit=${this.#drop}
      >
        <div class="world" style="transform: translate(${x}px, ${y}px) scale(${scale})">
          ${repeat(this.chips, chip => chip.id, chip => html`<div class="chip" style="left: ${chip.x}px; top: ${chip.y}px"></div>`)}
        </div>
        <span data-ww-viewport-controls></span>
      </div>
    `
  }
}

customElements.define("ww-chip-board", WwChipBoard)
```

<!-- /library -->
<!-- library:vanilla -->
A drag that ends on the window of a canvas viewport gives the point in the world, under the pan and zoom of the view. Mark the window as a point target in world coordinates with `data-ww-drop-space="world"` and pass the `ViewportCore` as the `viewport` option of the `DragCore`.

`ww-dragcommit` then reports `x` and `y` as the world point under the top-left corner of the lifted item. `data-ww-drop-grid` is in world units. The arrow keys move a keyboard drop by one grid cell, or by 10 world units without a grid and 1 with Shift. The view pans while the pointer is held at the edge of the window. Without the `viewport` option the target is measured as an ordinary point target, and the core warns in development.

The example takes a chip from a sidebar and places it on the board. The wheel zooms, the first view is centered on a point, and the fit leaves some room around the content.

```js
import {DragCore} from "@webwriter/widget/drag"
import {ViewportCore} from "@webwriter/widget/viewport"

class WwChipBoard extends HTMLElement {
  #viewport = new ViewportCore(this, {
    bounds: () => ({x: 0, y: 0, width: 1200, height: 800}),
    wheel: "zoom",
    start: {centre: {x: 200, y: 150}, scale: 1},
    fit: {padding: 24, maxScale: 1},
  })
  // The target is a point target in world coordinates: Drag asks this viewport where a drop lands.
  #drag = new DragCore(this, {viewport: this.#viewport})
  #world
  #unsubscribe
  #chips = 0

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <style>
        .board { position: relative; height: 260px; overflow: hidden; border: 1px solid #c8c8c8; background: #f4f4f5; }
        .world { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; }
        .chip { position: absolute; width: 60px; height: 30px; box-sizing: border-box; border: 1px solid #555; background: #bfdbfe; }
        [data-ww-viewport-controls] { position: absolute; right: 6px; top: 6px; }
      </style>
      <div data-ww-drag="chip" data-ww-drag-effect="copy" data-ww-key="and" data-ww-label="AND gate" tabindex="0">AND</div>
      <div class="board" data-ww-viewport="canvas" data-ww-drop="chip" data-ww-drop-position="point"
           data-ww-drop-space="world" data-ww-drop-grid="20" aria-label="Board">
        <div class="world"></div>
        <span data-ww-viewport-controls></span>
      </div>
      <button>Whole board</button>
      <output></output>
    `
    const root = this.shadowRoot
    this.#world = root.querySelector("div.world")
    root.querySelector(".board").addEventListener("ww-dragcommit", event => this.#place(event))
    root.querySelector("button").addEventListener("click", () => this.#viewport.fit({animate: true}))
    this.addEventListener("ww-viewportfit", event => this.#fitted(event))
  }

  connectedCallback() {
    this.#viewport.connect()
    this.#drag.connect()
    this.#unsubscribe = this.#viewport.subscribe(() => this.#show())
    this.#viewport.refresh()
    this.#show()
  }

  disconnectedCallback() {
    this.#unsubscribe?.()
    this.#drag.disconnect()
    this.#viewport.disconnect()
  }

  #place(event) {
    const {x, y} = event.detail
    if (x === null || y === null) return
    const chip = document.createElement("div")
    chip.className = "chip"
    chip.id = `chip-${this.#chips++}`
    chip.style.left = `${x}px`
    chip.style.top = `${y}px`
    this.#world.append(chip)
  }

  #fitted(event) {
    this.shadowRoot.querySelector("output").textContent = event.detail.reason
  }

  #show() {
    const {x, y, scale} = this.#viewport.getSnapshot()
    this.#world.style.transform = `translate(${x}px, ${y}px) scale(${scale})`
  }
}

customElements.define("ww-chip-board", WwChipBoard)
```

```js
import {ViewportCore} from "@webwriter/widget/viewport"

class WwFloorPlan extends HTMLElement {
  static observedAttributes = ["src"]

  #viewport = new ViewportCore(this)

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <div style="height: 300px" data-ww-viewport data-ww-viewport-zoom="0.5 4" data-ww-viewport-save="view" aria-label="Floor plan">
        <img width="1200" height="800" alt="">
      </div>
      <div data-ww-viewport-controls></div>
    `
  }

  attributeChangedCallback(name, before, value) {
    this.shadowRoot.querySelector("img").src = value ?? ""
  }

  connectedCallback() {
    this.#viewport.connect()
    this.#viewport.refresh()
  }

  disconnectedCallback() {
    this.#viewport.disconnect()
  }
}

customElements.define("ww-floor-plan", WwFloorPlan)
```

<!-- /library -->
