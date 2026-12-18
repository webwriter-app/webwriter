### Scene

<!-- library:lit -->
Scene draws a description of nodes, shapes, paths, text, and images, and reports what the reader does with it. Use it for diagrams, graphs, and circuits where items can be selected, moved, resized, and wired.

Import `SceneController` from `@webwriter/lit/scene`, and `sceneElements` and the event types from `@webwriter/widget/scene`. Register the elements in the widget's scoped registry with `static scopedElements = {...sceneElements}`. For WebGL rendering, register `PixiScene` from `@webwriter/widget/scene/pixi` as `ww-scene`. Only this import bundles `pixi.js`. Use `webglAvailable()` from `@webwriter/widget/scene` to select the renderer.

The controller has `marquee`, `extent()`, `measureText(text, source?)`, `ready`, `toScene(clientX, clientY)`, `toClient(x, y)`, `itemAt(point, {client}?)`, `itemsAt(point, {client}?)`, `endsOf(path)`, `wiresAt(reference)`, `toSVG(options?)`, `toImage(options?)`, `printing`, `restyle()`, and `remeasure()`. `extent()`, `measureText()`, `toSVG()`, and `toImage()` answer for the widget's first `ww-scene`. The options are `can`, `viewport`, `rendered`, `messages`, and `undoHost`.

`can` is a function `(action, item, port?)` or a map from an action to a permission name, such as `{move: "allowMoving"}`. The actions are `select`, `move`, `resize`, and `connect`. For a connection that starts or ends at a port, a function also gets the port element, so that it can refuse one port and not the whole node. `viewport` takes the `core` of a [Viewport](#viewport) for a scene that is the window of a canvas viewport. `undoHost` is the element on which a commit opens its undo step. The editor takes a step only from an event that starts on the widget itself, so a controller in a component inside the widget passes `"outermost"` (the host at the top of the shadow roots above the scene), the widget, or a function that returns it. Without it the step starts on the host of the scene's shadow root.

<!-- /library -->
<!-- library:vanilla -->
Scene draws nodes, shapes, paths, text, and images, and reports what the reader does with them. `SceneCore` and `sceneElements` are in `@webwriter/widget/scene`; the bindings are `useScene`, `useScene`, `sceneStore`, and `injectScene`.

Write `<ww-scene>` with `<ww-node>`, `<ww-shape>`, `<ww-path>`, `<ww-text>`, `<ww-image>`, `<ww-group>`, and `<ww-sprites>` in the shadow root. Register the elements from `sceneElements`. For WebGL rendering, register `PixiScene` from `@webwriter/widget/scene/pixi` as `ww-scene`. Only this import bundles `pixi.js`. Use `webglAvailable()` from `@webwriter/widget/scene` to select the renderer. See [Scene](lit.md#scene).

The core has `marquee` in its snapshot and the methods `extent()`, `measureText(text, source?)`, `toScene(clientX, clientY)`, `toClient(x, y)`, `itemAt(point, {client}?)`, `itemsAt(point, {client}?)`, `endsOf(path)`, `wiresAt(reference)`, `toSVG(options?)`, `toImage(options?)`, `printing`, `restyle()`, and `remeasure()`, and the getter `ready`. The methods that name a scene answer for the widget's first `ww-scene`. The options are `can`, `viewport`, `rendered`, `messages`, and `undoHost`. `@webwriter/widget/scene` also exports the event types `SelectDetail`, `MoveDetail`, `MovingDetail`, `ResizeDetail`, `ResizingDetail`, `ConnectDetail`, `ConnectingDetail`, `ReconnectDetail`, `DisconnectDetail`, `ActivateDetail`, `ContextDetail`, `BackgroundDetail`, `HitDetail`, and `SceneErrorDetail`, and the types `PointerPoint`, `PortEnd`, `SnapshotOptions`, `ImageOptions`, `TextFont`, `TextSize`, `UndoHost`, `SceneItem`, `ScenePath`, `Point`, and `Rect`.

`toSVG(options?)` returns the first scene as a standalone SVG document, or `null` for an empty scene. `toImage(options?)` returns a `Promise<Blob>`, PNG by default. Both work with every renderer, and `printing` is true while the document is printed. A scene prints correctly without code of the widget, also `PixiScene`. See [Picture and print](lit.md#picture-and-print).

`can` is a function `(action, item, port?)` or a map from an action to a permission name, such as `{move: "allowMoving"}`. The actions are `select`, `move`, `resize`, and `connect`. For a connection that starts or ends at a port, a function also gets the port element, so that it can refuse one port and not the whole node. `viewport` takes the `ViewportCore` of a [Viewport](#viewport) for a scene that is the window of a canvas viewport. `undoHost` is the element on which a commit opens its undo step. The editor takes a step only from an event that starts on the widget itself, so a core in a component inside the widget passes `"outermost"` (the host at the top of the shadow roots above the scene), the widget, or a function that returns it. Without it the step starts on the host of the scene's shadow root.

<!-- /library -->
| Element | Attributes | Draws |
|---|---|---|
| `ww-scene` | `select="none\|single\|multiple"`, `grid`, `move-step`, `connect-click`, `background="dots\|lines"`, `background-spacing` | The scene. `grid` snaps moves and resizes to its multiples. `move-step` is how far an arrow key moves an item (five times as far with Shift). Without it the step is the grid, or 1 and 10 without a grid. `connect-click` lets a click on a port pick a wire up. `background` draws a grid below everything that follows the view. |
| `ww-node` | `x`, `y`, `width`, `height`, `resizable`, `keep-ratio`, `outline="rect\|rounded\|circle\|ellipse"`, `radius` | The HTML content of the node at a scene position. `outline` is the shape where a path ends at the whole node. The selection outline follows it. |
| `ww-group` | `x`, `y`, `scale`, `frame`, `padding`, `label`, `radius` | Its children, moved and scaled together. With `frame` it is also drawn as a box around its members. |
| `ww-shape` | `kind="rect\|circle\|polygon"`, `x`, `y`, `width`, `height`, `r`, `points`, `radius`, `rotate`, `resizable` | A shape. A circle is placed by its center. `radius` rounds the corners of a rect. `rotate` turns a rect about its center and a polygon about `x`, `y`. A rect that is `resizable` has handles while it is selected. |
| `ww-path` | `from`, `to`, `route="straight\|step\|curve\|arc\|orthogonal\|avoid"`, `bend`, `loop`, `waypoints`, `marker-start`, `marker-end`, `hit-width`, `rewire` | A line between two ends, each written `node:port` or `node`. A path without `from` and `to` follows its `points` property, relative to its `x` and `y`. |
| `ww-text` | `x`, `y`, `rotate`; as a label also `at`, `along`, `side`, `gap`, `follow` | Its text content. Inside a `ww-path` it is a label of the path. |
| `ww-image` | `x`, `y`, `width`, `height`, `href`, `resizable` | A picture. The `source` property takes an image source such as a canvas. |
| `ww-sprites` | `texture` | A batch of sprites from its `items` property. Pixi renderer only. |

Every element also takes `data-ww-key`, `selected`, `selectable`, `movable`, and `aria-label`, and the [constraints](#constraints) below. A path refers to a node by its key, and the events report keys. Style drawn elements with CSS: they take `stroke`, `fill`, and the font properties from their computed style. `--ww-scene-selection` sets the color of the selection outline and of the handles. A port is an element with `data-ww-port="name"` inside a node. `data-ww-link="kind"` on a port starts a wire. `data-ww-accept="kind …"` on a port accepts wires of these kinds. `data-ww-side="left|right|top|bottom"` sets the side where a path leaves a port. Without it the port faces the nearest edge of its node.

| Event | Meaning |
|---|---|
| `ww-select` | The reader asks for a selection. `detail.keys` and `detail.items`. |
| `ww-move` | The reader moved items. `detail.items` has the key and the new `x` and `y` of each item. `detail.dx` and `detail.dy` give the movement of the lead item. `detail.pointer` is where the pointer was, or null for a move by keyboard. |
| `ww-moving` | A step of a move, and once more when it is over. It informs, writes nothing, and cannot be canceled. `detail` is that of `ww-move` with `state` (`move` or `end`) and `committed`. |
| `ww-resize` | The reader resized a node, or a rect or an image that is `resizable`. `detail` has `key`, `item`, `x`, `y`, `width`, and `height`. |
| `ww-resizing` | A step of a resize, and once more when it is over. It is to a resize what `ww-moving` is to a move, with `state` `resize` or `end`. |
| `ww-connect` | The reader connected two ports, or two whole nodes. `detail` has `from`, `to` (`node:port`, or `node`), `kind`, `source`, `target`, and `pointer`. |
| `ww-reconnect` | The reader took an end of a wire to another port. `detail` has `path`, `end`, the new `from` and `to`, `previous`, `kind`, `source`, `target`, and `pointer`. |
| `ww-disconnect` | The reader let an end of a wire go where no port is, or put a held end down on empty background. `detail` has `path`, `end`, `from`, `to`, `kind`, and `pointer`. |
| `ww-connecting` | A wire is held. `detail` says which port it is over. |
| `ww-activate` | A click, a double click, or Enter or Space on an item, also on one that is selected already. |
| `ww-context` | A context menu, the menu key, or a long press by touch, on an item or on the background. |
| `ww-background` | A click, a double click, or a long press on the background. |
| `ww-ready` | The first layout has settled. |
| `ww-sceneerror` | The scene cannot draw something. `detail.code` is `load`, `unsupported`, or `webgl`. |

All events bubble out of the widget's shadow root. `pointer` is `{x, y, clientX, clientY}`: the scene point and the client point.

<!-- library:lit -->
```ts
import {css, html} from "lit"
import {LitElementWw, type Options} from "@webwriter/lit"
import {SceneController} from "@webwriter/lit/scene"
import {sceneElements, type MoveDetail, type SelectDetail} from "@webwriter/widget/scene"

type Box = {id: string; x: number; y: number}

class WwBoxes extends LitElementWw {
  static scopedElements = {...sceneElements}

  static properties = {
    boxes: {type: Array, reflect: true},
    allowMoving: {type: Boolean, attribute: "allow-moving", reflect: true},
    selection: {state: true},
  }

  options = {
    allowMoving: {type: "checkbox", permission: true, label: {_: "Learners may move the boxes"}},
  } satisfies Options

  static styles = css`
    ww-scene { height: 240px; border: 1px solid #c8c8c8; }
    ww-node { padding: 8px 14px; background: white; border: 1px solid #6b7280; }
    ww-path { stroke: #6b7280; stroke-width: 2px; }
  `

  declare boxes: Box[]
  declare allowMoving: boolean
  declare selection: string[]

  #scene = new SceneController(this, {can: {move: "allowMoving"}})

  constructor() {
    super()
    this.boxes = [{id: "a", x: 20, y: 20}, {id: "b", x: 200, y: 120}]
    this.allowMoving = false
    this.selection = []
  }

  #select(event: CustomEvent<SelectDetail>) {
    this.selection = event.detail.keys
  }

  #move(event: CustomEvent<MoveDetail>) {
    const moved = new Map(event.detail.items.map(item => [item.key, item]))
    this.boxes = this.boxes.map(box => {
      const to = moved.get(box.id)
      return to ? {...box, x: to.x, y: to.y} : box
    })
  }

  render() {
    return html`
      <ww-scene select="single" grid="10" @ww-select=${this.#select} @ww-move=${this.#move}>
        <ww-path from="a" to="b" route="curve"></ww-path>
        ${this.boxes.map(
          box => html`
            <ww-node data-ww-key=${box.id} x=${box.x} y=${box.y} selectable movable ?selected=${this.selection.includes(box.id)}>
              Box ${box.id}
            </ww-node>
          `,
        )}
      </ww-scene>
    `
  }
}

customElements.define("ww-boxes", WwBoxes)
```

- The scene changes no document. Each interaction previews and then ends in one cancelable event that bubbles. The widget applies the change to its model. The event and the render after it form one undo step. `preventDefault()` refuses the change.
- The selection is the widget's. The scene reads the `selected` attribute and asks for a change with `ww-select`.
- The module asks `can` before a selection, move, resize, or connection, during it, and before it commits. An interaction ends when the answer turns false.
- Pointer, touch, and keyboard all work. A node that is `selectable` or `movable` takes focus. Arrow keys move the selection and commit after a short rest. Moves and wires are announced in a live region.
- The undo step of a commit is opened on the host of the scene's shadow root. For a scene in a component inside the widget use the option `undoHost`.
- The scene writes no position or size to its elements. A preview is a Web Animation that ends with the interaction. A `selectable` or `movable` node without a `tabindex` gets `tabindex="0"`. A port that starts a wire gets `tabindex`, `role="button"`, and an `aria-label` where the template sets none, while the reader may connect, and loses them again.
- Drawn elements and `ww-scene` have custom states for CSS: `:state(hover)` on a drawn item, `:state(failed)` on an image that did not load, `:state(rewiring)` on a path whose end is held, and `:state(wiring)` and `:state(marquee)` on the scene. `ww-scene::part(link)` is the pending wire, `ww-scene::part(resize)` the handles of a rect or image, and `ww-node::part(handle)` the handles of a node.
- A scene inside a scrolling `data-ww-viewport` is zoomed from outside. Pass `viewport` only for the canvas form.
- Call `restyle()` after a style change that no observer sees, and `remeasure()` when ports moved without a change of the document. A change of theme is no such change: see [Theme and zoom](#theme-and-zoom).

#### Theme and zoom

**The theme.** A scene reads computed styles when it draws, and the browser reports no change of a computed style. The scene reads its styles again, and measures its ports, after these changes: a class, a style, or `data-theme` on the widget, on the page's root or body, or on an element between them; a change of `prefers-color-scheme`; and the event `ww-themechange`, which the editor sends on the document after the document theme changed (another bundled theme, a stylesheet of the head, or theme properties on the root or the body). A widget needs no `restyle()` for a theme. Style a scene with the [theme tokens](../guides/theming.md#document-theme-properties-and-fallback-values), such as `stroke: var(--ww-border-color)`, and it follows the theme. An exported page has no editor and sends no event.

**Controls that keep their size.** A node is scaled with the view, so a button in it is half the size at half the zoom. Mark a control with `data-ww-control` and the scene draws it larger by the inverse of the zoom while the view is zoomed out, so that it keeps the size it has at 100 %. Design the control for the [target sizes](../guides/focus.md#target-sizes), 24 px at least and 44 px for a primary control on a touch screen.

```ts
html`<ww-node data-ww-key=${id} x=${x} y=${y} selectable movable>
  ${label}
  <button type="button" data-ww-control aria-label="Remove ${label}" @click=${() => this.remove(id)}>×</button>
</ww-node>`
```

- The scene writes two custom properties on its layer, which every node inherits: `--ww-scene-zoom` (the zoom of the view) and `--ww-scene-counter` (1 divided by it). A rule of the scene, with no specificity, gives `[data-ww-control]` a `scale` of `--ww-scene-counter` where that is greater than 1, up to `--ww-control-limit` (6 by default), and `transform-origin: var(--ww-control-origin, center)`. A rule of the widget on the same element wins, so the widget can write its own `scale` from the two properties.
- A control is larger than its box in the layout, so it can cover its neighbors at a small zoom. Put it at a corner of the node, set `--ww-control-origin` to that corner (for example `top right`), and keep the label out of the way.
- Zooming in scales the control with the node, as everything else. A group's own `scale` is not part of it. The counter applies to the view that the scene itself applies, the canvas form with the `viewport` option. A scene in a scrolling `data-ww-viewport` is zoomed from outside, and its controls scale with the world.
- The scene adopts this rule as a constructed stylesheet into the shadow root, or the document, that holds the scene, and takes it away when the last scene there is gone. It writes nothing into the DOM.
- The resize handles that the scene draws on a selected rect or image are 8 px at every zoom.

<!-- /library -->
<!-- library:vanilla -->
```js
import {SceneCore, sceneElements} from "@webwriter/widget/scene"

for (const [tag, constructor] of Object.entries(sceneElements)) {
  if (!customElements.get(tag)) customElements.define(tag, constructor)
}

class WwBoxes extends HTMLElement {
  static observedAttributes = ["boxes"]

  options = {
    allowMoving: {type: "checkbox", permission: true, label: {_: "Learners may move the boxes"}, attribute: "allow-moving"},
  }

  #scene = new SceneCore(this, {can: {move: "allowMoving"}})

  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    root.innerHTML = `
      <style>ww-scene { height: 240px; border: 1px solid #c8c8c8 }</style>
      <ww-scene select="single" grid="10"></ww-scene>
    `
    root.querySelector("ww-scene").addEventListener("ww-move", event => this.#move(event))
  }

  get boxes() {
    return JSON.parse(this.getAttribute("boxes") ?? "[]")
  }

  attributeChangedCallback() {
    this.#render()
  }

  connectedCallback() {
    this.#scene.connect()
    this.#render()
  }

  disconnectedCallback() {
    this.#scene.disconnect()
  }

  // The scene runs the event in one undo step: the attribute is written inside it.
  #move(event) {
    const moved = new Map(event.detail.items.map(item => [item.key, item]))
    const boxes = this.boxes.map(box => (moved.has(box.id) ? {...box, x: moved.get(box.id).x, y: moved.get(box.id).y} : box))
    this.setAttribute("boxes", JSON.stringify(boxes))
  }

  #render() {
    const scene = this.shadowRoot.querySelector("ww-scene")
    for (const box of this.boxes) {
      const node = scene.querySelector(`[data-ww-key="${box.id}"]`) ?? this.#create(scene, box.id)
      node.setAttribute("x", String(box.x))
      node.setAttribute("y", String(box.y))
    }
    this.#scene.refresh()
  }

  #create(scene, id) {
    const node = document.createElement("ww-node")
    node.dataset.wwKey = id
    node.toggleAttribute("movable", true)
    node.textContent = `Box ${id}`
    scene.append(node)
    return node
  }
}

customElements.define("ww-boxes", WwBoxes)
```

- The scene changes no document. Each interaction previews and then ends in one cancelable event that bubbles. The widget applies the change to its model. The event and the render after it form one undo step. `preventDefault()` refuses the change.
- The selection is the widget's. The scene reads the `selected` attribute and asks for a change with `ww-select`.
- The core asks `can` before a selection, move, resize, or connection, during it, and before it commits. An interaction ends when the answer turns false.
- Pointer, touch, and keyboard all work. A node that is `selectable` or `movable` takes focus. Arrow keys move the selection and commit after a short rest. Moves and wires are announced in a live region.
- The scene writes no position or size to its elements. A preview is a Web Animation that ends with the interaction. A `selectable` or `movable` node without a `tabindex` gets `tabindex="0"`.
- Drawn elements and `ww-scene` have custom states for CSS: `:state(hover)` on a drawn item, `:state(failed)` on an image that did not load, `:state(rewiring)` on a path whose end is held, and `:state(wiring)` and `:state(marquee)` on the scene. `ww-scene::part(link)` is the pending wire, `ww-scene::part(resize)` the handles of a rect or image, and `ww-node::part(handle)` the handles of a node.
- A scene inside a scrolling `data-ww-viewport` is zoomed from outside. Pass `viewport` only for the canvas form.
- Call `restyle()` after a style change that no observer sees, and `remeasure()` when ports moved without a change of the document. A change of document theme is not one of them: the scene restyles itself after `ww-themechange`, a change of `prefers-color-scheme`, and a change of class, style, or `data-theme` on the widget or the page.
- Mark a control inside a node with `data-ww-control` and the scene keeps its size on the screen while the view is zoomed out. The scene writes `--ww-scene-zoom` and `--ww-scene-counter` on its layer for this. See [Theme and zoom](lit.md#theme-and-zoom).
- A scene element has a property for each of its attributes `route`, `bend`, `loop`, `waypoints`, `rewire`, `outline`, `scale`, `side`, and `at`. Setting the property writes the attribute, and `null` removes it, so a framework that assigns a prop as a property, as React and Vue do, passes them like any other prop.

<!-- /library -->
#### Paths, markers, and labels

A path ends at a port (`from="a:out"`) or at a whole node (`from="a"`). A node that declares an `outline` is met on that outline, and a node without an `outline` is met at its center. An attached path follows its nodes while they are dragged, moved by keyboard, or resized, and follows the nodes of a group that moves. A path without `from` and `to` is drawn along its `points` property instead.

| Attribute of a `ww-path` | Meaning |
|---|---|
| `route` | `straight` (the default), `step`, `curve`, `arc`, `orthogonal`, or `avoid`. `step` and `curve` leave a whole node on the side that faces the other end. |
| `bend` | A number. The path becomes an arc. The control point of the arc is `bend` times the length of the line between the ends away from its middle, to the left of the way from start to end when `bend` is positive. Two paths between the same nodes, one each way, with the same `bend` stay apart. `route="arc"` without `bend` has 0.25, and `bend="0"` is a line. |
| `loop` | An angle in degrees, 0 up and clockwise. A path from a node to itself becomes a loop that leaves and returns where the outline of the node lets it out. An empty value is 45. |
| `waypoints` | The widget's own route: `x,y` pairs, each from the start end, or from the end with `e:` in front, as in `waypoints="20,0 20,-60 e:-20,-60 e:-20,0"`. The route follows its nodes because the points are relative to the ends. |
| `marker-start`, `marker-end` | `none`, `arrow`, `open-arrow`, `triangle`, `triangle-filled`, `diamond`, `diamond-filled`, `circle`, or `circle-open`. |
| `hit-width` | The width, in pixels, of the band in which the path takes the pointer. The default is 12. |
| `rewire` | Lets the reader take an end to another port. See [Wires](#wires). |

`route="orthogonal"` draws horizontal and vertical segments. Each end leaves at its side. The middle segment runs halfway between the ends if no other node is in the way. Otherwise it runs at the nearest free place beside the nodes in the way, 12 pixels clear, and if there is none, the path goes out, across above or below, and in. The route does not avoid other paths and is laid out again whenever a node moves, so use it for scenes of tens of nodes. For more nodes, compute the route in the widget and pass `waypoints`.

`route="avoid"` also draws horizontal and vertical segments. It searches a grid of lanes around every node, its own two included, 12 pixels clear. Other paths are in the way too: each `avoid` path earlier in template order and every path with another route. Sharing their lanes costs more than a short detour, and crossing them costs more than a bend. Paths may still share the first segment at a port, and a crossing that cannot be avoided remains. A port that is boxed in draws no line. When any node or path changes, every `avoid` path is laid out again, so use it for scenes of tens of nodes. `waypoints`, and `loop` on a path from a node to itself, take precedence. The SVG and Pixi renderers, hit tests, markers, labels, and snapshots use the same route.

A marker has the stroke color of the path and is 8 pixels plus twice the stroke width long. `--ww-scene-marker-size` sets another length. A hollow marker (`triangle`, `diamond`, and `circle-open`) is filled with `--ww-scene-marker-fill`, which is none by default. The path ends at the base of the marker, and an open arrow ends at its tip. A marker shrinks on a path that is too short for it and is never dashed. Markers and labels take the pointer with their path and are part of its selection outline.

A `ww-text` inside a `ww-path` is a label of the path. A path may have several. A label is drawn with the path, takes the pointer with it, and has no tab stop of its own. Label text is not part of the accessible name of the path, so set `aria-label` on a path whose label matters.

| Attribute of a label | Meaning |
|---|---|
| `at` | `start`, `middle` (the default), `end`, or a fraction between 0 and 1 of the length of the path. |
| `along` | Pixels to move along the line, positive towards the end. |
| `side` | `on` the line (the default), or beside it: `left` or `right` of the way, `above`, or `below`. |
| `gap` | Pixels between the line and the box of the label when it is beside the line. The default is 4. |
| `follow` | Turns the label to the direction of the line, upright. `rotate` sets an angle instead. |

The example draws a small state machine. The states are circles, the two transitions between them are arcs with the same `bend`, and a loop leaves the busy state. Each transition has an arrow and a label. The scene shows a dotted background and a framed group, and sizes each state to its name with `measureText()`.

<!-- library:lit -->
```ts
import {css, html} from "lit"
import {ifDefined} from "lit/directives/if-defined.js"
import {LitElementWw} from "@webwriter/lit"
import {SceneController} from "@webwriter/lit/scene"
import {sceneElements, type MoveDetail} from "@webwriter/widget/scene"

type State = {id: string; x: number; y: number}
type Transition = {id: string; from: string; to: string; label: string; bend?: number; loop?: number}

class WwStateMachine extends LitElementWw {
  static scopedElements = {...sceneElements}

  static properties = {
    states: {type: Array, reflect: true},
  }

  static styles = css`
    ww-scene { height: 260px; color: #334155; --ww-scene-grid-color: #94a3b8; }
    ww-node { display: grid; place-items: center; box-sizing: border-box; background: white; border: 2px solid #334155; }
    ww-path { stroke: #334155; stroke-width: 2px; }
    ww-path ww-text { fill: #1e293b; font-size: 13px; white-space: pre-line; background-color: white; padding: 0 4px; }
    ww-group { fill: #f1f5f9; stroke: #94a3b8; stroke-dasharray: 4 3; color: #64748b; }
    ww-text.title { fill: #0f172a; font-size: 14px; stroke: white; stroke-width: 3px; }
  `

  declare states: State[]

  #transitions: Transition[] = [
    {id: "go", from: "idle", to: "busy", label: "start", bend: 0.25},
    {id: "back", from: "busy", to: "idle", label: "stop", bend: 0.25},
    {id: "retry", from: "busy", to: "busy", label: "retry\nlater", loop: 45},
  ]

  #scene = new SceneController(this)

  constructor() {
    super()
    this.states = [{id: "idle", x: 40, y: 80}, {id: "busy", x: 260, y: 80}]
  }

  #move(event: CustomEvent<MoveDetail>) {
    const moved = new Map(event.detail.items.map(item => [item.key, item]))
    this.states = this.states.map(state => {
      const to = moved.get(state.id)
      return to ? {...state, x: to.x, y: to.y} : state
    })
  }

  render() {
    return html`
      <ww-scene select="single" background="dots" background-spacing="20" @ww-move=${this.#move}>
        <ww-group frame label="Machine" padding="16">
          ${this.states.map(state => {
            const width = Math.max(64, this.#scene.measureText(state.id, {fontSize: 14}).width + 24)
            return html`
              <ww-node data-ww-key=${state.id} x=${state.x} y=${state.y} width=${width} height="64" outline="circle" selectable movable>${state.id}</ww-node>
            `
          })}
        </ww-group>
        ${this.#transitions.map(
          transition => html`
            <ww-path
              data-ww-key=${transition.id}
              from=${transition.from}
              to=${transition.to}
              bend=${ifDefined(transition.bend)}
              loop=${ifDefined(transition.loop)}
              marker-end="arrow"
              hit-width="24"
            >
              <ww-text side="above" at="middle">${transition.label}</ww-text>
            </ww-path>
          `,
        )}
        <ww-text class="title" x="8" y="8">States: ${this.states.length}</ww-text>
      </ww-scene>
    `
  }
}

customElements.define("ww-state-machine", WwStateMachine)
```

<!-- /library -->
<!-- library:vanilla -->
```js
import {SceneCore, sceneElements} from "@webwriter/widget/scene"

for (const [tag, element] of Object.entries(sceneElements)) {
  if (!customElements.get(tag)) customElements.define(tag, element)
}

const STATES = [{id: "idle", x: 40, y: 80}, {id: "busy", x: 260, y: 80}]
const TRANSITIONS = [
  {id: "go", from: "idle", to: "busy", label: "start", bend: 0.25},
  {id: "back", from: "busy", to: "idle", label: "stop", bend: 0.25},
  {id: "retry", from: "busy", to: "busy", label: "retry\nlater", loop: 45},
]

class WwStateMachine extends HTMLElement {
  #scene = new SceneCore(this)

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <style>
        ww-scene { display: block; height: 260px; color: #334155; --ww-scene-grid-color: #94a3b8; }
        ww-node { display: grid; place-items: center; box-sizing: border-box; background: white; border: 2px solid #334155; }
        ww-path { stroke: #334155; stroke-width: 2px; }
        ww-path ww-text { fill: #1e293b; font-size: 13px; white-space: pre-line; background-color: white; padding: 0 4px; }
        ww-group { fill: #f1f5f9; stroke: #94a3b8; stroke-dasharray: 4 3; color: #64748b; }
      </style>
      <ww-scene select="single" background="dots" background-spacing="20"></ww-scene>
    `
  }

  connectedCallback() {
    this.#scene.connect()
    this.#render()
  }

  disconnectedCallback() {
    this.#scene.disconnect()
  }

  #render() {
    const scene = this.shadowRoot.querySelector("ww-scene")
    const frame = document.createElement("ww-group")
    frame.toggleAttribute("frame", true)
    frame.setAttribute("label", "Machine")
    frame.setAttribute("padding", "16")
    scene.replaceChildren(frame)
    for (const state of STATES) {
      // Size a state to its name. The size is zero until the scene is connected.
      const width = Math.max(64, this.#scene.measureText(state.id, {fontSize: 14}).width + 24)
      const node = document.createElement("ww-node")
      node.dataset.wwKey = state.id
      node.setAttribute("x", String(state.x))
      node.setAttribute("y", String(state.y))
      node.setAttribute("width", String(width))
      node.setAttribute("height", "64")
      node.setAttribute("outline", "circle")
      node.textContent = state.id
      frame.append(node)
    }
    for (const transition of TRANSITIONS) {
      const path = document.createElement("ww-path")
      path.dataset.wwKey = transition.id
      path.setAttribute("from", transition.from)
      path.setAttribute("to", transition.to)
      if (transition.bend !== undefined) path.setAttribute("bend", String(transition.bend))
      if (transition.loop !== undefined) path.setAttribute("loop", String(transition.loop))
      path.setAttribute("marker-end", "arrow")
      path.setAttribute("hit-width", "24")
      const label = document.createElement("ww-text")
      label.setAttribute("side", "above")
      label.textContent = transition.label
      path.append(label)
      scene.append(path)
    }
    this.#scene.refresh()
  }
}

customElements.define("ww-state-machine", WwStateMachine)
```

<!-- /library -->
#### Shapes, text, groups, and the background

`ww-shape kind="rect"` takes `radius` for rounded corners. `rotate` (degrees, clockwise) turns a rect about its center, and a polygon and a text about their `x`, `y`.

A `ww-text` is a text of one or more lines at `x`, `y`. The scene reads these properties of its style.

- `white-space: pre-line` (also `pre` and `pre-wrap`) keeps the line breaks of its text. Otherwise line breaks are spaces. `line-height` sets the distance of the lines.
- `text-anchor` (`start`, `middle`, `end`) says which end of the lines is at `x`.
- `dominant-baseline` says what `y` is: the top of the text (the default), its middle (`middle` or `central`), its bottom (`text-after-edge`), or the alphabetic baseline of the first line (`alphabetic`). The Pixi renderer puts that baseline about 0.8 em below the top of the line.
- `stroke` and `stroke-width` make a halo under the letters. `background-color`, `padding`, and `border-radius` make a box behind it. A label of a path has them too.

<!-- library:lit -->
`measureText(text, source?)` of the controller (and of `ww-scene`) tells the size a text will have before anything is drawn: `{width, height, lines, lineHeight}` in scene pixels, with the widest line and the height of all lines. `source` is an element whose font is used, such as a `ww-text`, or some entries of a font (`{fontSize: 14}`; the other entries are `fontFamily`, `fontWeight`, `fontStyle`, and `lineHeight`). Without a `source` the font of the scene is used. `\n` breaks lines. Use it to size a node to its label. The result is zero until the scene has been connected. `extent()` includes texts with their padding, the markers and labels of paths, rotated outlines, and the frames of groups.

<!-- /library -->
<!-- library:vanilla -->
`measureText(text, source?)` of the core (and of `ww-scene`) tells the size a text will have before anything is drawn: `{width, height, lines, lineHeight}` in scene pixels, with the widest line and the height of all lines. `source` is an element whose font is used, such as a `ww-text`, or some entries of a font (`{fontSize: 14}`; the other entries are `fontFamily`, `fontWeight`, `fontStyle`, and `lineHeight`). Without a `source` the font of the scene is used. `\n` breaks lines. Use it to size a node to its label. The result is zero until the scene has been connected. `extent()` includes texts with their padding, the markers and labels of paths, rotated outlines, and the frames of groups.

<!-- /library -->
A `ww-group` with `frame` is drawn as a box around its members: nodes, drawn items, and other groups. `padding` is the distance in pixels (8 by default), `radius` rounds the corners, and `label` appears above the box. The box has the `fill`, `stroke`, `stroke-width`, and `stroke-dasharray` of the group and follows its members while they move. An empty group has no box. Where the group is selectable or movable, a press anywhere inside the box moves the group and what it holds.

`background="dots"` or `"lines"` on `ww-scene` draws a grid below everything, with its marks at the multiples of `background-spacing` (or of `grid`, or 20). The grid follows the view, covers the visible part of the scene, and is drawn as one tiled pattern. `--ww-scene-grid-color` and `--ww-scene-grid-size` (the radius of a dot, the width of a line) style it. It takes no pointer and is no part of `extent()`.

#### Reacting while the reader acts

The commit events (`ww-select`, `ww-move`, `ww-resize`, `ww-connect`, `ww-reconnect`, and `ww-disconnect`) are the place to change the model. The other events inform. They write nothing and cannot be canceled, except `ww-connecting` and `ww-context`, which say so. Each is sent on the item it is about. `ww-select`, `ww-background`, and `ww-ready` are sent on the scene.

- **`ww-moving`** comes for every step of a move by pointer or by keyboard, and once more after it. `detail.items` are where the items are shown now: previewed during the move, and where the attributes put them at its end (`state` is `end`, and `committed` says whether the widget took the move). Update what depends on a dragged item from it, such as a readout that follows the item, and keep the result out of the model. A move that is canceled ends with `end` and `committed: false`, and the display returns to the model. Paths that are attached to nodes follow the preview by themselves. `ww-resizing` is the same for a resize.
- **Where the pointer is.** `detail.pointer` of `ww-moving`, `ww-move`, `ww-connect`, and `ww-activate` is `{x, y, clientX, clientY}`, or null for the keyboard. Use the client point for a drop outside the scene, such as `document.elementFromPoint` for a trash can, and the scene point for a drop on something that is in the model.
- **`ww-activate`** comes after every click, also on an item that is selected already (then there is no `ww-select`), with `detail.count` 2 for a double click, and for Enter or Space (`via` is `keyboard`). `detail.item` is the item that a click acts on, as `ww-select` reports it: the nearest of the pressed item and the groups around it that is selectable or movable. `detail.hit` is the item that was pressed, such as a neuron inside a movable layer, `detail.groups` are the groups around it, and `detail.target` is the element that was pressed. `detail` also has `key`, `shiftKey`, `ctrlKey`, `altKey`, and `metaKey`. A click on a control inside a node (a button, a link, a field) is the control's and is not reported.
- **`ww-context`** comes for a context menu, the menu key, and a long press by touch. `detail.kind` is `node`, `path`, `shape`, `text`, `image`, `group`, `sprites`, or `background`. `detail.key`, `detail.hit`, `detail.item`, `detail.groups`, and `detail.target` say what was hit, `detail.point` says where (for the menu key, the middle of the item), and `detail.via` is `pointer`, `keyboard`, or `touch`. Cancel the event to keep the browser's menu away and show the widget's own. Where a long press by touch already means something (it adds to the selection in multiple selection and draws a marquee on the background), it is not a context menu.
- **`ww-background`** comes for a click, a double click, and a long press on the background, with `detail.gesture` of `click`, `dblclick`, or `longpress`, the scene `point`, `pointerType`, and the modifier keys. A drag is not a click. It also comes where nothing can be selected.
- **`ww-ready`** and `ready` say that the first layout has settled: the fonts are loaded, the nodes are measured, and the paths are drawn, so `extent()` is what it will stay. A scene that is not shown settles when it is. Fit a viewport to `extent()` then.

<!-- library:lit -->
The example shows the distance between two stops live while one of them is dragged, adds a stop on a double click on the background, shows the last item that was clicked, and replaces the browser's menu on a node.

```ts
import {css, html, nothing} from "lit"
import {LitElementWw} from "@webwriter/lit"
import {SceneController, type ActivateDetail, type BackgroundDetail, type ContextDetail, type MoveDetail, type MovingDetail} from "@webwriter/lit/scene"
import {sceneElements} from "@webwriter/widget/scene"

type Stop = {id: string; x: number; y: number}

class WwStopMap extends LitElementWw {
  static scopedElements = {...sceneElements}

  static properties = {
    stops: {type: Array, reflect: true},
    live: {state: true},
    active: {state: true},
    menu: {state: true},
  }

  static styles = css`
    :host { position: relative; display: block; }
    ww-scene { height: 240px; border: 1px solid #c8c8c8; }
    ww-node { padding: 6px 12px; background: white; border: 1px solid #475569; }
    ww-path { stroke: #475569; stroke-width: 2px; }
    .menu { position: absolute; padding: 4px; background: white; border: 1px solid #475569; }
  `

  declare stops: Stop[]
  declare live: Record<string, {x: number; y: number}> | null
  declare active: string
  declare menu: {key: string; left: number; top: number} | null

  #scene = new SceneController(this)

  constructor() {
    super()
    this.stops = [{id: "a", x: 30, y: 40}, {id: "b", x: 240, y: 120}]
    this.live = null
    this.active = ""
    this.menu = null
  }

  #moving(event: CustomEvent<MovingDetail>) {
    const {state, items} = event.detail
    this.live = state === "move" ? Object.fromEntries(items.map(item => [item.key, {x: item.x, y: item.y}])) : null
  }

  #move(event: CustomEvent<MoveDetail>) {
    const moved = new Map(event.detail.items.map(item => [item.key, item]))
    this.stops = this.stops.map(stop => {
      const to = moved.get(stop.id)
      return to ? {...stop, x: to.x, y: to.y} : stop
    })
  }

  #background(event: CustomEvent<BackgroundDetail>) {
    if (event.detail.gesture !== "dblclick" && event.detail.gesture !== "longpress") return
    const {x, y} = event.detail.point
    this.stops = [...this.stops, {id: `s${this.stops.length + 1}`, x, y}]
  }

  #activate(event: CustomEvent<ActivateDetail>) {
    this.active = event.detail.key
  }

  #context(event: CustomEvent<ContextDetail>) {
    if (event.detail.kind !== "node") return
    event.preventDefault()
    const box = this.getBoundingClientRect()
    this.menu = {key: event.detail.key, left: event.detail.point.clientX - box.left, top: event.detail.point.clientY - box.top}
  }

  #remove() {
    const key = this.menu?.key
    this.stops = this.stops.filter(stop => stop.id !== key)
    this.menu = null
  }

  render() {
    const place = (stop: Stop) => this.live?.[stop.id] ?? stop
    const [first, second] = this.stops.map(place)
    const distance = first && second ? Math.round(Math.hypot(second.x - first.x, second.y - first.y)) : 0
    return html`
      <ww-scene
        select="single"
        @ww-moving=${this.#moving}
        @ww-move=${this.#move}
        @ww-background=${this.#background}
        @ww-activate=${this.#activate}
        @ww-context=${this.#context}
      >
        ${this.stops.length > 1 ? html`<ww-path from=${this.stops[0].id} to=${this.stops[1].id}></ww-path>` : nothing}
        ${this.stops.map(stop => html`<ww-node data-ww-key=${stop.id} x=${stop.x} y=${stop.y} selectable movable>Stop ${stop.id}</ww-node>`)}
      </ww-scene>
      <output>Distance ${distance}, last clicked ${this.active || "none"}</output>
      ${this.menu ? html`<div class="menu" style="left: ${this.menu.left}px; top: ${this.menu.top}px"><button @click=${this.#remove}>Remove</button></div>` : nothing}
    `
  }
}

customElements.define("ww-stop-map", WwStopMap)
```

<!-- /library -->
#### Wires

A port is an element with `data-ww-port`. It starts a wire with `data-ww-link="kind"` and takes wires with `data-ww-accept="kind …"`. By default a wire is dragged from a port to a port.

<!-- library:lit -->
- **Capacity.** `data-ww-capacity="1"` on a port, or on a node, limits the wires at it. A port that is full starts no wire (also not by keyboard) and is not offered as a target, so the template does not have to take its attributes away. The count includes the paths with `from` or `to` at it. `can` is asked with the port as its third argument, to refuse a port by another rule.
- **Whole nodes.** `data-ww-link` and `data-ww-accept` on the `ww-node` itself make the whole node the place a wire starts and ends. A press anywhere on it draws a wire instead of moving it, so set the attributes only in the mode that draws wires. The wire is written with the bare key: `from="a" to="b"`. The target is the node under the pointer, within its outline. The keyboard starts a wire from a focused node with Enter.
- **Taking a wire from a port.** A `ww-path` with `rewire` (`to`, `from`, or `from to`; an empty value is `to`) lets the reader grab that end of the wire and take it to another port (`ww-reconnect`) or let it go where no port is (`ww-disconnect`). The end is grabbed at its port when the path is selected or that port starts no wire (it has no `data-ww-link`, or it is full), and on the path within 16 pixels of the end. A path with `rewire` takes the pointer in a band like a selectable one. While an end is held the path has `:state(rewiring)`. The kind of the wire is the kind of the end that stays. The widget changes `from` or `to` of the path, or removes it, and `preventDefault()` refuses. A click on the end that does not move it selects the path. With `connect-click` on the scene, such a click on an end of a path that is already selected picks the end up instead. The next click on a port that takes it reconnects the path, and a click on empty background in the scene disconnects it. Escape or any other click puts the end back. A click with Shift, Ctrl, or ⌘ selects as usual.
- **A click on a port.** `connect-click` on the scene lets a click on a port pick the wire up. The wire follows the pointer, a click on a port that takes it connects, and a click elsewhere or Escape cancels. Dragging still works.
- **While a wire is held**, `ww-connecting` is sent on the port it started at. `detail` has `from`, `to`, `kind`, `source`, `target`, `via` (`pointer`, `click`, or `keyboard`), `pointer`, and `state` (`move` for every step, once with `end` when the wire is put down). `from` and `to` are the ends the wire has if it is dropped now, and the end without a port under it is null. `target` is the port the wire is over, or null. For an end of an existing path that is moved, `detail.path` and `detail.end` are set. Use it to preview the result or to mark forbidden targets. The scene has `:state(wiring)`, a candidate port has `data-ww-port-candidate`, and the port under the pointer has `data-ww-port-over`. The pending wire is `part="link"` of the scene, as in `ww-scene::part(link) {stroke: red}`. A widget that draws its own cancels the `move` event, and the scene then draws none.
- **Which ports a wire has.** `endsOf(path)` returns the two ends of an attached path as `{reference, node, port, element}`, so that a click on a wire can tell which port it ends in. `wiresAt("node:port")` returns the paths that end at that port. `wiresAt("node")` returns the paths that end at the node as a whole, without those at its ports.

The example connects a source to two blocks. The source output takes two wires, and each input takes one. Wires can be taken to another input or dropped to remove them, and a click on a port starts a wire. A permission lets learners wire, and `can` refuses one port by its name.

```ts
import {css, html} from "lit"
import {LitElementWw, type Options} from "@webwriter/lit"
import {Permissions} from "@webwriter/lit/permissions"
import {SceneController, type ConnectDetail, type DisconnectDetail, type MoveDetail, type ReconnectDetail} from "@webwriter/lit/scene"
import {sceneElements} from "@webwriter/widget/scene"

type Wire = {id: string; from: string; to: string}

class WwSignalBoard extends LitElementWw {
  static scopedElements = {...sceneElements}

  static properties = {
    wires: {type: Array, reflect: true},
    allowWiring: {type: Boolean, attribute: "allow-wiring", reflect: true},
    places: {state: true},
  }

  options = {
    allowWiring: {type: "checkbox", permission: true, label: {_: "Learners may wire the blocks"}},
  } satisfies Options

  static styles = css`
    ww-scene { height: 220px; border: 1px solid #c8c8c8; --ww-scene-selection: #db2777; }
    ww-node { box-sizing: border-box; padding: 8px; background: white; border: 1px solid #475569; }
    .port { position: absolute; top: 20px; width: 14px; height: 14px; border-radius: 50%; background: #2563eb; }
    .out { right: -7px; }
    .in { left: -7px; background: #16a34a; }
    .port[data-ww-port-candidate] { box-shadow: 0 0 0 3px #facc15; }
    .port[data-ww-port-over] { box-shadow: 0 0 0 3px #ea580c; }
    ww-path { stroke: #475569; stroke-width: 2px; }
    ww-path:state(rewiring) { opacity: 0.3; }
    ww-scene::part(link) { stroke: #dc2626; stroke-width: 3px; }
  `

  declare wires: Wire[]
  declare allowWiring: boolean
  declare places: Record<string, {x: number; y: number}>

  #permissions = new Permissions(this)
  #scene = new SceneController(this, {
    // A connection that starts or ends at a port is asked with that port as the third argument.
    can: (action, _item, port) => {
      if (action !== "connect") return true
      return this.#permissions.can("allowWiring") && !(port instanceof HTMLElement && port.dataset.wwPort === "reserved")
    },
  })

  constructor() {
    super()
    this.wires = [{id: "w1", from: "source:out", to: "gain:in"}]
    this.allowWiring = false
    this.places = {source: {x: 20, y: 30}, gain: {x: 240, y: 30}, sink: {x: 240, y: 130}}
  }

  #move(event: CustomEvent<MoveDetail>) {
    const places = {...this.places}
    for (const {key, x, y} of event.detail.items) places[key] = {x, y}
    this.places = places
  }

  #connect(event: CustomEvent<ConnectDetail>) {
    const {from, to} = event.detail
    this.wires = [...this.wires, {id: `w${Date.now()}`, from, to}]
  }

  #reconnect(event: CustomEvent<ReconnectDetail>) {
    const {path, from, to} = event.detail
    this.wires = this.wires.map(wire => (wire.id === path.getAttribute("data-ww-key") ? {...wire, from, to} : wire))
  }

  #disconnect(event: CustomEvent<DisconnectDetail>) {
    this.wires = this.wires.filter(wire => wire.id !== event.detail.path.getAttribute("data-ww-key"))
  }

  render() {
    const block = (key: string, label: string, ports: unknown) => html`
      <ww-node data-ww-key=${key} x=${this.places[key].x} y=${this.places[key].y} width="110" height="56" selectable movable>${label}${ports}</ww-node>
    `
    return html`
      <ww-scene select="single" connect-click @ww-move=${this.#move} @ww-connect=${this.#connect} @ww-reconnect=${this.#reconnect} @ww-disconnect=${this.#disconnect}>
        ${this.wires.map(wire => html`<ww-path data-ww-key=${wire.id} from=${wire.from} to=${wire.to} route="orthogonal" marker-end="arrow" rewire="from to" hit-width="20" selectable></ww-path>`)}
        ${block("source", "Source", html`<span class="port out" data-ww-port="out" data-ww-link="signal" data-ww-capacity="2"></span>`)}
        ${block("gain", "Gain", html`<span class="port in" data-ww-port="in" data-ww-accept="signal" data-ww-capacity="1"></span>`)}
        ${block("sink", "Sink", html`<span class="port in" data-ww-port="in" data-ww-accept="signal" data-ww-capacity="1"></span>`)}
      </ww-scene>
    `
  }
}

customElements.define("ww-signal-board", WwSignalBoard)
```

<!-- /library -->
<!-- library:vanilla -->
- **Capacity.** `data-ww-capacity="1"` on a port, or on a node, limits the wires at it. A port that is full starts no wire (also not by keyboard) and is not offered as a target, so the template does not have to take its attributes away. The count includes the paths with `from` or `to` at it. `can` is asked with the port as its third argument, to refuse a port by another rule.
- **Whole nodes.** `data-ww-link` and `data-ww-accept` on the `ww-node` itself make the whole node the place a wire starts and ends. A press anywhere on it draws a wire instead of moving it, so set the attributes only in the mode that draws wires. The wire is written with the bare key: `from="a" to="b"`. The target is the node under the pointer, within its outline. The keyboard starts a wire from a focused node with Enter.
- **Taking a wire from a port.** A `ww-path` with `rewire` (`to`, `from`, or `from to`; an empty value is `to`) lets the reader grab that end of the wire and take it to another port (`ww-reconnect`) or let it go where no port is (`ww-disconnect`). The end is grabbed at its port when the path is selected or that port starts no wire (it has no `data-ww-link`, or it is full), and on the path within 16 pixels of the end. A path with `rewire` takes the pointer in a band like a selectable one. While an end is held the path has `:state(rewiring)`. The kind of the wire is the kind of the end that stays. The widget changes `from` or `to` of the path, or removes it, and `preventDefault()` refuses. A click on the end that does not move it selects the path. With `connect-click` on the scene, such a click on an end of a path that is already selected picks the end up instead. The next click on a port that takes it reconnects the path, and a click on empty background in the scene disconnects it. Escape or any other click puts the end back. A click with Shift, Ctrl, or ⌘ selects as usual.
- **A click on a port.** `connect-click` on the scene lets a click on a port pick the wire up. The wire follows the pointer, a click on a port that takes it connects, and a click elsewhere or Escape cancels. Dragging still works.
- **While a wire is held**, `ww-connecting` is sent on the port it started at. `detail` has `from`, `to`, `kind`, `source`, `target`, `via` (`pointer`, `click`, or `keyboard`), `pointer`, and `state` (`move` for every step, once with `end` when the wire is put down). `from` and `to` are the ends the wire has if it is dropped now, and the end without a port under it is null. `target` is the port the wire is over, or null. For an end of an existing path that is moved, `detail.path` and `detail.end` are set. Use it to preview the result or to mark forbidden targets. The scene has `:state(wiring)`, a candidate port has `data-ww-port-candidate`, and the port under the pointer has `data-ww-port-over`. The pending wire is `part="link"` of the scene. A widget that draws its own cancels the `move` event, and the scene then draws none.
- **Which ports a wire has.** `endsOf(path)` returns the two ends of an attached path as `{reference, node, port, element}`, so that a click on a wire can tell which port it ends in. `wiresAt("node:port")` returns the paths that end at that port. `wiresAt("node")` returns the paths that end at the node as a whole, without those at its ports.

The example connects a source to two blocks. The source output takes two wires, and each input takes one. Wires can be taken to another input or dropped to remove them, and a click on a port starts a wire. A permission lets learners wire, and `can` refuses one port by its name. While a block moves, a readout shows where it is.

```js
import {PermissionsCore} from "@webwriter/widget/permissions"
import {SceneCore, sceneElements} from "@webwriter/widget/scene"

for (const [tag, element] of Object.entries(sceneElements)) {
  if (!customElements.get(tag)) customElements.define(tag, element)
}

class WwSignalBoard extends HTMLElement {
  options = {
    allowWiring: {type: "checkbox", permission: true, label: {_: "Learners may wire the blocks"}, attribute: "allow-wiring"},
  }

  #permissions = new PermissionsCore(this)
  #scene = new SceneCore(this, {
    // A connection that starts or ends at a port is asked with that port as the third argument.
    can: (action, item, port) => {
      if (action !== "connect") return true
      return this.#permissions.can("allowWiring") && port?.getAttribute("data-ww-port") !== "reserved"
    },
  })
  #places = {source: {x: 20, y: 30}, gain: {x: 240, y: 30}, sink: {x: 240, y: 130}}
  #wires = [{id: "w1", from: "source:out", to: "gain:in"}]

  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    root.innerHTML = `
      <style>
        ww-scene { display: block; height: 220px; border: 1px solid #c8c8c8; --ww-scene-selection: #db2777; }
        ww-node { box-sizing: border-box; padding: 8px; background: white; border: 1px solid #475569; }
        .port { position: absolute; top: 20px; width: 14px; height: 14px; border-radius: 50%; background: #16a34a; }
        .out { right: -7px; background: #2563eb; }
        .in { left: -7px; }
        .port[data-ww-port-candidate] { box-shadow: 0 0 0 3px #facc15; }
        .port[data-ww-port-over] { box-shadow: 0 0 0 3px #ea580c; }
        ww-path { stroke: #475569; stroke-width: 2px; }
        ww-path:state(rewiring) { opacity: 0.3; }
        ww-scene::part(link) { stroke: #dc2626; stroke-width: 3px; }
      </style>
      <ww-scene select="single" connect-click>
        <ww-node data-ww-key="source" width="110" height="56" selectable movable>
          Source<span class="port out" data-ww-port="out" data-ww-link="signal" data-ww-capacity="2"></span>
        </ww-node>
        <ww-node data-ww-key="gain" width="110" height="56" selectable movable>
          Gain<span class="port in" data-ww-port="in" data-ww-accept="signal" data-ww-capacity="1"></span>
        </ww-node>
        <ww-node data-ww-key="sink" width="110" height="56" selectable movable>
          Sink<span class="port in" data-ww-port="in" data-ww-accept="signal" data-ww-capacity="1"></span>
        </ww-node>
      </ww-scene>
      <output></output>
    `
    const scene = root.querySelector("ww-scene")
    scene.addEventListener("ww-move", event => this.#move(event))
    scene.addEventListener("ww-moving", event => this.#moving(event))
    scene.addEventListener("ww-connect", event => this.#connect(event))
    scene.addEventListener("ww-reconnect", event => this.#reconnect(event))
    scene.addEventListener("ww-disconnect", event => this.#disconnect(event))
    scene.addEventListener("ww-activate", event => this.#activate(event))
  }

  connectedCallback() {
    this.#permissions.connect()
    this.#scene.connect()
    this.#render()
  }

  disconnectedCallback() {
    this.#scene.disconnect()
    this.#permissions.disconnect()
  }

  // Commit events change the model. The scene runs each one in an undo step together with the render.
  #move(event) {
    for (const {key, x, y} of event.detail.items) this.#places[key] = {x, y}
    this.#render()
  }

  #connect(event) {
    const {from, to} = event.detail
    this.#wires.push({id: `w${Date.now()}`, from, to})
    this.#render()
  }

  #reconnect(event) {
    const {path, from, to} = event.detail
    const wire = this.#wires.find(wire => wire.id === path.getAttribute("data-ww-key"))
    if (wire) Object.assign(wire, {from, to})
    this.#render()
  }

  #disconnect(event) {
    this.#wires = this.#wires.filter(wire => wire.id !== event.detail.path.getAttribute("data-ww-key"))
    this.#render()
  }

  // Informing events write nothing: show where the dragged block is while it moves.
  #moving(event) {
    const {state, items} = event.detail
    this.shadowRoot.querySelector("output").textContent =
      state === "move" ? items.map(item => `${item.key} ${Math.round(item.x)}, ${Math.round(item.y)}`).join("; ") : ""
  }

  #activate(event) {
    const {key, count} = event.detail
    if (count === 2) this.shadowRoot.querySelector("output").textContent = `Opened ${key}`
  }

  #render() {
    const scene = this.shadowRoot.querySelector("ww-scene")
    for (const [key, place] of Object.entries(this.#places)) {
      const node = scene.querySelector(`ww-node[data-ww-key="${key}"]`)
      node.setAttribute("x", String(place.x))
      node.setAttribute("y", String(place.y))
    }
    const ids = new Set(this.#wires.map(wire => wire.id))
    for (const path of scene.querySelectorAll("ww-path")) {
      if (!ids.has(path.getAttribute("data-ww-key"))) path.remove()
    }
    for (const wire of this.#wires) {
      let path = scene.querySelector(`ww-path[data-ww-key="${wire.id}"]`)
      if (!path) {
        path = document.createElement("ww-path")
        path.setAttribute("data-ww-key", wire.id)
        path.setAttribute("route", "orthogonal")
        path.setAttribute("marker-end", "arrow")
        path.setAttribute("rewire", "from to")
        path.setAttribute("hit-width", "20")
        path.toggleAttribute("selectable", true)
        scene.prepend(path)
      }
      path.setAttribute("from", wire.from)
      path.setAttribute("to", wire.to)
    }
    this.#scene.refresh()
  }
}

customElements.define("ww-signal-board", WwSignalBoard)
```

<!-- /library -->
#### Constraints

Constraints are attributes of the item, read while it is moved or resized, by pointer and by keyboard. The preview obeys them.

| Attribute | Meaning |
|---|---|
| `axis="x"` or `axis="y"` | The item moves along that axis only. |
| `min-x`, `max-x`, `min-y`, `max-y` | The `x` and `y` of the item stay between these. |
| `bounds="x y width height"` | The whole box of the item stays inside this box, when it moves and when an edge is dragged. |
| `grid` | A snap grid of the item itself, instead of the scene's. |
| `resizable` | Handles of the selected item: all eight without a value, or the ones named, as in `resizable="s"` or `resizable="e w"`. `n`, `e`, `s`, and `w` are the edges, and `ne`, `se`, `sw`, and `nw` the corners. For a node, a rect, and an image. |
| `min-width`, `min-height`, `max-width`, `max-height` | The size limits of a resize. The edge that is dragged stops. A node has a minimum of 16 without them. |
| `keep-ratio` | A node keeps its proportions while it is resized. |

Several items that move together keep every limit of every item. A key that is pressed against a limit does not go on counting. The handles of a rect and an image are in the scene's own tree, and as large on the screen at any zoom. A rect that is turned has none. The scene attribute `move-step` sets the step of the arrow keys. Limits apply to items that are `movable`. A member of a group that moves follows the group.

<!-- library:lit -->
The example moves a task bar along one axis in steps of 20 and resizes it by its side edges, and keeps a marker inside a band.

```ts
import {css, html} from "lit"
import {LitElementWw} from "@webwriter/lit"
import {SceneController, type MoveDetail, type ResizeDetail} from "@webwriter/lit/scene"
import {sceneElements} from "@webwriter/widget/scene"

type Box = {x: number; y: number; width: number; height: number}

class WwSchedule extends LitElementWw {
  static scopedElements = {...sceneElements}

  static properties = {
    task: {state: true},
    marker: {state: true},
  }

  static styles = css`
    ww-scene { height: 160px; border: 1px solid #c8c8c8; }
    ww-node { box-sizing: border-box; background: #dbeafe; border: 1px solid #2563eb; }
    ww-shape { fill: #fde68a; stroke: #b45309; }
  `

  declare task: Box
  declare marker: Box

  #scene = new SceneController(this)

  constructor() {
    super()
    this.task = {x: 40, y: 20, width: 120, height: 32}
    this.marker = {x: 40, y: 80, width: 24, height: 40}
  }

  #move(event: CustomEvent<MoveDetail>) {
    for (const {key, x, y} of event.detail.items) {
      if (key === "task") this.task = {...this.task, x, y}
      if (key === "marker") this.marker = {...this.marker, x, y}
    }
  }

  #resize(event: CustomEvent<ResizeDetail>) {
    const {key, ...box} = event.detail
    if (key === "task") this.task = {x: box.x, y: box.y, width: box.width, height: box.height}
    if (key === "marker") this.marker = {x: box.x, y: box.y, width: box.width, height: box.height}
  }

  render() {
    return html`
      <ww-scene select="single" move-step="10" @ww-move=${this.#move} @ww-resize=${this.#resize}>
        <ww-node
          data-ww-key="task"
          x=${this.task.x}
          y=${this.task.y}
          width=${this.task.width}
          height=${this.task.height}
          axis="x"
          min-x="0"
          max-x="400"
          grid="20"
          resizable="e w"
          min-width="40"
          max-width="240"
          selectable
          movable
        >Build</ww-node>
        <ww-shape
          data-ww-key="marker"
          kind="rect"
          x=${this.marker.x}
          y=${this.marker.y}
          width=${this.marker.width}
          height=${this.marker.height}
          bounds="0 70 400 80"
          resizable="n s"
          min-height="20"
          selectable
          movable
        ></ww-shape>
      </ww-scene>
    `
  }
}

customElements.define("ww-schedule", WwSchedule)
```

<!-- /library -->
<!-- library:vanilla -->
The example moves a task bar along one axis in steps of 20 and resizes it by its side edges, and keeps a marker inside a band. The widget keeps the committed geometry in the attributes of the items.

```js
import {SceneCore, sceneElements} from "@webwriter/widget/scene"

for (const [tag, element] of Object.entries(sceneElements)) {
  if (!customElements.get(tag)) customElements.define(tag, element)
}

class WwSchedule extends HTMLElement {
  #scene = new SceneCore(this)

  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    root.innerHTML = `
      <style>
        ww-scene { display: block; height: 160px; border: 1px solid #c8c8c8; }
        ww-node { box-sizing: border-box; background: #dbeafe; border: 1px solid #2563eb; }
        ww-shape { fill: #fde68a; stroke: #b45309; }
      </style>
      <ww-scene select="single" move-step="10">
        <ww-node data-ww-key="task" x="40" y="20" width="120" height="32"
                 axis="x" min-x="0" max-x="400" grid="20"
                 resizable="e w" min-width="40" max-width="240" selectable movable>Build</ww-node>
        <ww-shape data-ww-key="marker" kind="rect" x="40" y="80" width="24" height="40"
                  bounds="0 70 400 80" resizable="n s" min-height="20" selectable movable></ww-shape>
      </ww-scene>
    `
    const scene = root.querySelector("ww-scene")
    scene.addEventListener("ww-move", event => this.#move(event))
    scene.addEventListener("ww-resize", event => this.#resize(event))
  }

  connectedCallback() {
    this.#scene.connect()
    this.#scene.refresh()
  }

  disconnectedCallback() {
    this.#scene.disconnect()
  }

  #move(event) {
    for (const {key, x, y} of event.detail.items) {
      const item = this.shadowRoot.querySelector(`[data-ww-key="${key}"]`)
      item.setAttribute("x", String(x))
      item.setAttribute("y", String(y))
    }
  }

  #resize(event) {
    const {item, x, y, width, height} = event.detail
    for (const [name, value] of Object.entries({x, y, width, height})) item.setAttribute(name, String(value))
  }
}

customElements.define("ww-schedule", WwSchedule)
```

<!-- /library -->
#### Hit testing

`itemAt(point)` returns the topmost item at a point, or null for the background. `itemsAt(point)` returns all items there, the topmost first. The point is in scene coordinates, or in client coordinates with `{client: true}`. `toScene(clientX, clientY)` and `toClient(x, y)` convert between the two through the view.

The answer comes from geometry and works for any point, also where no pointer is. A node counts inside its outline, a path in its hit band and on its markers and labels, and a shape, a text, or an image anywhere inside it, filled or not. A group counts only in its frame. Nodes are above everything that is drawn, and drawn items count from the last in the template to the first. An item with `pointer-events: none` is left out.

<!-- library:lit -->
#### Picture and print

**A picture of the scene.** `toSVG(options?)` returns the scene as a standalone SVG document, a string, or `null` for an empty scene. `toImage(options?)` returns a `Promise<Blob>` of the scene as a picture. It is PNG by default. It rejects for an empty scene. Use them to export a diagram, to put it in a report, or to give a printout a picture. Both work with the default renderer and with `PixiScene`: the picture is made from the drawings that the renderer draws and not from its output, so the two renderers give the same markup for the same model. Nothing in the picture is estimated: a text is written with its font, and the scene measures it in that font.

| Option | Applies to | Meaning |
|---|---|---|
| `padding` | both | Space around everything in the scene, in scene pixels. 8 by default. The picture covers `extent()` plus the padding, with no view applied. |
| `nodes` | both | `false` leaves out the HTML content of `ww-node` elements. By default each node is a `<foreignObject>` with its computed styles written inline. |
| `background` | both | A color for a rectangle below everything. Without it the picture is transparent. |
| `scale` | `toImage` | Pixels per scene pixel. 2 by default. A picture that would be larger than a browser can make, 16 384 pixels on a side or about 120 million in all, is made smaller. |
| `type` | `toImage` | A MIME type that `canvas.toBlob` supports: `image/png` (default), `image/jpeg`, or `image/webp`. A type without transparency is painted on white. |
| `quality` | `toImage` | 0 to 1, for `image/jpeg` and `image/webp`. |
| `fonts` | `toImage` | `false` does not embed the page's web fonts. A rasterized SVG cannot load fonts by itself, so `toImage` embeds the `@font-face` files that the picture uses. A font that cannot be fetched is replaced by the fallback. |

```ts
const svg = this.#scene.toSVG()                     // string | null
const png = await this.#scene.toImage({scale: 3})   // Blob
const link = Object.assign(document.createElement("a"), {href: URL.createObjectURL(png), download: "diagram.png"})
link.click()
URL.revokeObjectURL(link.href)
```

- The picture contains drawn items, texts, paths with their markers and labels, images, framed groups, and nodes. A `background` grid is left out, and so is the tint of a sprite. Selection outlines, handles, and the pending wire are never in it.
- An image from another origin that a script cannot read keeps its address in the SVG, and an SVG that is turned into a picture cannot load it. Give such an image a CORS header, or leave `nodes` out of a rasterized picture that holds one.
- A browser may refuse a picture whose SVG holds a node with a cross-origin resource. `toImage` then rejects with a message.

**Printing.** A scene follows `beforeprint` and `afterprint` on its own window. It also checks the `print` media query when it connects and when the query changes. This covers previews that emulate print media. `scene.printing` is true during the print event cycle or while the query matches. The controller exposes the same value.

- The default renderer is SVG and HTML, which print as vectors and text. It reads its styles again when the `print` media query changes, so a style that is written for `@media print` applies.
- `PixiScene` draws on a WebGL canvas, which prints blank or stale at 96 pixels per inch. While the document is printed it draws the scene again at 300 pixels per inch, within the limits of the browser (8 192 pixels on a side), copies the result to a 2D canvas, and shows that in place of the WebGL canvas. The canvas has `part="print"`. The WebGL canvas is hidden meanwhile and comes back at screen resolution when printing ends. The picture keeps its proportions in the box that the page gives the scene.
- A `PixiScene` that is off screen has given its WebGL context back to the page, so it prints the last picture it showed, at the resolution of the screen.
- A widget needs `printing` only to adapt something else, such as the nodes. Style the paper with `@media print` as in [Support printing](../guides/printing.md).

<!-- /library -->
