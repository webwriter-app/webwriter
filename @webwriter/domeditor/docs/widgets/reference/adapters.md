<!-- library:vanilla -->
# @webwriter/widget

A widget can use a native custom element. The optional `@webwriter/widget` package adds the shared runtime for observing the authored DOM and participating in live sessions.

## `withWidgetRuntime(Base)`

Apply the mixin to your element class before registration. It adds `widgetRuntime`. Extend `observedAttributes` to include authored attributes in the snapshot.

```js
import {withWidgetRuntime} from "@webwriter/widget"

class WwLabel extends withWidgetRuntime(HTMLElement) {
  static get observedAttributes() { return [...super.observedAttributes, "label"] }

  #label = document.createElement("span")
  #unsubscribe

  constructor() {
    super()
    this.attachShadow({mode: "open"}).append(document.createElement("slot"), this.#label)
  }

  connectedCallback() {
    super.connectedCallback()
    const {getSnapshot, subscribe} = this.widgetRuntime
    const render = () => { this.#label.textContent = getSnapshot().attributes.label ?? "" }
    this.#unsubscribe = subscribe(render)
    render()
  }

  disconnectedCallback() {
    this.#unsubscribe?.()
    super.disconnectedCallback()
  }
}

customElements.define("ww-label", WwLabel)
```

## Modules

Import `orderingAggregate`, `spatialAggregate` or `distanceMapAggregate` from `@webwriter/widget/aggregate` to register a [custom aggregate renderer](aggregated-view.md#optional-renderers).

For HTML and JavaScript previews, import `renderSandbox` from `@webwriter/widget/sandbox`. This helper creates a self-contained iframe document in an opaque script sandbox, without a server or editor runtime dependency. See [Run HTML in an isolated preview](../guides/libraries.md#run-html-in-an-isolated-preview) for CSP authorization, standalone exports, and supported execution behavior.

A [module](#module-declarations) is a class with the suffix `Core`. Import each module from its own path, such as `@webwriter/widget/drag`. Create the module for the host. Call `connect()` and `disconnect()` in the lifecycle callbacks. Call `refresh()` after the widget changes its shadow DOM. Read the state with `getSnapshot()` and follow it with `subscribe()`, which returns the function that stops following. Pass `rendered` to a core when the widget renders asynchronously. The function returns a promise that settles after the next render. Pass `root` when the shadow root is not `host.shadowRoot`.

| Module | Import path | Core |
|---|---|---|
| [Permissions](#permissions) | `@webwriter/widget/permissions` | `PermissionsCore` |
| [Settings](#settings) | `@webwriter/widget/settings` | `SettingsCore` |
| [Shortcuts](#shortcuts) | `@webwriter/widget/shortcuts` | `ShortcutsCore` |
| [Drag](#drag) | `@webwriter/widget/drag` | `DragCore` |
| [Viewport](#viewport) | `@webwriter/widget/viewport` | `ViewportCore` |
| [Help](#help) | `@webwriter/widget/help` | `HelpCore` |
| [Print note](#print-note) | `@webwriter/widget/print` | `PrintNoteCore`, `documentAddress` |
| [Scene](#scene) | `@webwriter/widget/scene` | `SceneCore`, `sceneElements` |
| [Playback](#playback) | `@webwriter/widget/playback` | `PlaybackCore` |
| [Data block](#data-block-jsondata) | `@webwriter/widget/data` | `JsonDataCore` |
| [Localization](#localization-localizer-widgetmsg) | `@webwriter/widget/localize` | `LocalizeCore` |
| [Exercise](#exercise) | `@webwriter/widget/exercise` | `ExerciseCore`, `withExercise(Base)` |
| [Helpers](#helpers-transaction-and-whilevisible) | `@webwriter/widget/transaction`, `@webwriter/widget/visible` | `transaction`, `whileVisible` |

A core that depends on another takes it as an option. Pass the `ViewportCore` as `viewport` to `DragCore` for a target in world coordinates, and to `SceneCore` for a scene that is the window of a canvas viewport. For dynamic controls, use [instance getters and `optionschange`](options.md#dynamic-declarations).

The examples show the three most used modules. Permissions hides a control and gates an interaction.

```js
import {PermissionsCore} from "@webwriter/widget/permissions"

class WwHintCard extends HTMLElement {
  options = {
    allowHint: {type: "checkbox", permission: true, label: {_: "Learners may reveal the hint in this widget"}, attribute: "allow-hint"},
  }

  #permissions = new PermissionsCore(this)

  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    root.innerHTML = `
      <slot></slot>
      <div data-ww-can="allowHint">
        <button>Hint</button>
        <div id="hint" hidden><slot name="hint"></slot></div>
      </div>
    `
    const hint = root.getElementById("hint")
    root.querySelector("button").addEventListener("click", () => (hint.hidden = !hint.hidden))
  }

  connectedCallback() {
    this.#permissions.connect()
  }

  disconnectedCallback() {
    this.#permissions.disconnect()
  }
}

customElements.define("ww-hint-card", WwHintCard)
```

Settings stores each setting as an attribute and binds the controls marked `data-ww-setting`. `defineProperties()` gives the host one property per setting.

```js
import {SettingsCore} from "@webwriter/widget/settings"

class WwSimulation extends HTMLElement {
  static settings = {
    population: {type: "number", default: 200, min: 10, max: 2000, step: 10, label: {_: "Population"}},
    showChart: {type: "checkbox", default: true, label: {_: "Show chart"}},
  }

  #settings = new SettingsCore(this)
  #unsubscribe

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <p></p>
      <label><span data-ww-setting-label="population"></span> <input type="number" data-ww-setting="population"></label>
      <label><input type="checkbox" data-ww-setting="showChart"> Chart</label>
    `
    this.#settings.defineProperties()
  }

  get options() {
    return this.#settings.editorOptions()
  }

  connectedCallback() {
    this.#settings.connect()
    this.#unsubscribe = this.#settings.subscribe(() => this.#render())
    this.#render()
  }

  disconnectedCallback() {
    this.#unsubscribe?.()
    this.#settings.disconnect()
  }

  #render() {
    const chart = this.#settings.get("showChart") ? ", with chart" : ""
    this.shadowRoot.querySelector("p").textContent = `${this.#settings.get("population")} people${chart}`
  }
}

customElements.define("ww-simulation", WwSimulation)
```

Drag moves authored children. A move changes the authored DOM, so `can` decides who may do it.

```js
import {DragCore} from "@webwriter/widget/drag"
import {PermissionsCore} from "@webwriter/widget/permissions"

class WwSortList extends HTMLElement {
  options = {
    allowReordering: {type: "checkbox", permission: true, label: {_: "Learners may reorder the items"}, attribute: "allow-reordering"},
  }

  #permissions = new PermissionsCore(this)
  #drag = new DragCore(this, {can: () => this.#permissions.can("allowReordering")})

  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    root.innerHTML = `
      <div data-ww-drop="item" data-ww-drop-position="index">
        <slot data-ww-drag="item" data-ww-drag-via="pointer keyboard"></slot>
      </div>
      <output></output>
    `
    let moves = 0
    root.addEventListener("ww-dragcommit", () => (root.querySelector("output").textContent = `${++moves} moves`))
  }

  connectedCallback() {
    this.#permissions.connect()
    this.#drag.connect()
  }

  disconnectedCallback() {
    this.#drag.disconnect()
    this.#permissions.disconnect()
  }
}

customElements.define("ww-sort-list", WwSortList)
```

[Module declarations](#module-declarations) has an example of each other module.

<!-- /library -->

<!-- library:react -->
# @webwriter/react

`@webwriter/react` mounts a React component in a widget's shadow root and exposes a hook for reading its authored DOM and live-session data. It supports React 19.

## `createReactWidget(Component, shadowOptions?)`

The factory returns a custom element class. It passes the widget element to the React component as the `host` prop. Optional shadow root options such as `delegatesFocus` apply when the host is created.

The adapter keeps the React tree during a synchronous DOM move. It unmounts the tree if the host stays detached.

## `useWidget(host)`

Read the shared runtime snapshot in a React component. The hook subscribes to changes so the view updates when the editor, another participant, or the widget changes the DOM.

```jsx
import {createReactWidget, useWidget} from "@webwriter/react"

function Label({host}) {
  const {attributes} = useWidget(host)
  return <>
    <slot />
    <span>{attributes.label ?? ""}</span>
  </>
}

class WwLabel extends createReactWidget(Label) {
  static get observedAttributes() { return [...super.observedAttributes, "label"] }
}

customElements.define("ww-label", WwLabel)
```

See the [React Ghost Disco source](../examples/disco/react/08-disco-dependencies.jsx) for an interactive widget.

## Modules

Each [module](#module-declarations) has a hook on its own path, such as `@webwriter/react/drag`. Pass the `host` prop as the first argument. The hook creates the module on first render, connects it after the commit, refreshes it after every commit, and disconnects it on unmount.

| Module | Import path | Hook |
|---|---|---|
| [Permissions](#permissions) | `@webwriter/react/permissions` | `usePermissions(host, options?)`, `useWidgetPermissions(host)` |
| [Settings](#settings) | `@webwriter/react/settings` | `useSettings(host, declarations?, options?)` |
| [Shortcuts](#shortcuts) | `@webwriter/react/shortcuts` | `useShortcuts(host, handlers?, options?)` |
| [Drag](#drag) | `@webwriter/react/drag` | `useDrag(host, options?)` |
| [Viewport](#viewport) | `@webwriter/react/viewport` | `useViewport(host, options?)` |
| [Help](#help) | `@webwriter/react/help` | `useHelp(host, options?)` |
| [Print note](#print-note) | `@webwriter/react/print` | `usePrintNote(host, options?)` |
| [Scene](#scene) | `@webwriter/react/scene` | `useScene(host, options?)`, `sceneElements` |
| [Playback](#playback) | `@webwriter/react/playback` | `usePlayback(host, options?)` |
| [Data block](#data-block-jsondata) | `@webwriter/react/data` | `useJsonData(host, options)` |
| [Localization](#localization-localizer-widgetmsg) | `@webwriter/react/localize` | `useLocalize(host, options)`, `useWidgetMsg(host)` |
| [Exercise](#exercise) | `@webwriter/react/exercise` | `useExercise(host, options)`, `withExercise(Base)` |
| [Helpers](#helpers-transaction-and-whilevisible) | `@webwriter/widget/transaction`, `@webwriter/widget/visible` | `transaction`, `whileVisible` |

The examples show the three most used modules. [Module declarations](#module-declarations) has an example of each other module as a plain custom element. Permissions hides a control and gates an interaction.

```jsx
import {useState} from "react"
import {createReactWidget} from "@webwriter/react"
import {usePermissions} from "@webwriter/react/permissions"

function HintCard({host}) {
  const {can} = usePermissions(host)
  const [open, setOpen] = useState(false)
  return <>
    <slot />
    <button data-ww-can="allowHint" onClick={() => setOpen(!open)}>Hint</button>
    {open && can("allowHint") && <slot name="hint" />}
  </>
}

class WwHintCard extends createReactWidget(HintCard) {
  options = {
    allowHint: {type: "checkbox", permission: true, label: {_: "Learners may reveal the hint in this widget"}, attribute: "allow-hint"},
  }
}

customElements.define("ww-hint-card", WwHintCard)
```

Settings stores each setting as an attribute and binds the controls marked `data-ww-setting`.

```jsx
import {createReactWidget} from "@webwriter/react"
import {useSettings} from "@webwriter/react/settings"

const settings = {
  population: {type: "number", default: 200, min: 10, max: 2000, step: 10, label: {_: "Population"}},
  showChart: {type: "checkbox", default: true, label: {_: "Show chart"}},
}

function Simulation({host}) {
  const {values} = useSettings(host, settings)
  return <>
    <p>{values.population} people{values.showChart ? ", with chart" : ""}</p>
    <label><span data-ww-setting-label="population" /> <input type="number" data-ww-setting="population" /></label>
    <label><input type="checkbox" data-ww-setting="showChart" /> Chart</label>
  </>
}

class WwSimulation extends createReactWidget(Simulation) {}

customElements.define("ww-simulation", WwSimulation)
```

Drag moves authored children and reports each move.

```jsx
import {useState} from "react"
import {createReactWidget} from "@webwriter/react"
import {useEvent} from "@webwriter/react/base"
import {useDrag} from "@webwriter/react/drag"
import {usePermissions} from "@webwriter/react/permissions"

function SortList({host}) {
  const {can} = usePermissions(host)
  const [moves, setMoves] = useState(0)
  const allowed = can("allowReordering")
  useDrag(host, {can: () => allowed})
  useEvent(host, "ww-dragcommit", () => setMoves(count => count + 1))
  return <>
    <div data-ww-drop="item" data-ww-drop-position="index">
      <slot data-ww-drag={allowed ? "item" : undefined} data-ww-drag-via="pointer keyboard" />
    </div>
    <output>{moves} moves</output>
  </>
}

class WwSortList extends createReactWidget(SortList) {
  options = {
    allowReordering: {type: "checkbox", permission: true, label: {_: "Learners may reorder the items"}, attribute: "allow-reordering"},
  }
}

customElements.define("ww-sort-list", WwSortList)
```

Listen for `ww-*` events with `useEvent(target, type, handler)`. Write a boolean marker with an empty value, such as `data-ww-drag-handle=""`. Leave a control that a module fills uncontrolled. Supply the methods for buttons declared in `options` with `useActions(host, handlers)`.

### Viewport and dropping into it

`useViewport(host, options?)` returns `core`, the view (`x`, `y`, `scale`, `min`, `max`, `width`, and `height`), and the methods `toWorld`, `toClient`, `zoomBy`, `zoomTo`, `panBy`, `fit(call?)`, `fitted()`, `centerOn(point, scale?, motion?)`, `setView(view, motion?)`, `autoPan(clientX, clientY)`, `autoPanWhile(source)`, and `contentChanged()`. `fit`, `fitted`, `centerOn`, and `setView` return promises. The options are those of [Viewport](#viewport), including `wheel`, `start`, `fit`, and `resize`. The types `ViewportFitCall`, `ViewportFitDetail`, `ViewportFitOptions`, `ViewportFollow`, `ViewportInsets`, `ViewportMotion`, `ViewportPointerSource`, `ViewportStart`, and `ViewportWheel` come from `@webwriter/react/viewport`.

The values of the result are those of the last render, so a handler that runs after `await viewport.setView(...)` sees the new `scale` after the next render. Read `viewport.core.getSnapshot()` for the live view. Pass `viewport.core` as the `viewport` option of `useDrag` and `useScene`. The type `DragViewport` comes from `@webwriter/react/drag`.

The example takes a chip from a sidebar and places it on a board at the world point under it. The wheel zooms, the fit leaves some room around the content, and two buttons glide to a view.

```jsx
import {useRef, useState} from "react"
import {createReactWidget} from "@webwriter/react"
import {useEvent} from "@webwriter/react/base"
import {useDrag} from "@webwriter/react/drag"
import {useViewport} from "@webwriter/react/viewport"

const STYLES = `
  :host { display: block; }
  .board { position: relative; height: 260px; overflow: hidden; border: 1px solid #c8c8c8; background: #f4f4f5; }
  .world { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; }
  .chip { position: absolute; width: 60px; height: 30px; box-sizing: border-box; border: 1px solid #555; background: #bfdbfe; }
  [data-ww-viewport-controls] { position: absolute; right: 6px; top: 6px; }
`

function ChipBoard({host}) {
  const [chips, setChips] = useState([])
  const board = useRef(null)
  const viewport = useViewport(host, {
    bounds: () => ({x: 0, y: 0, width: 1200, height: 800}),
    wheel: "zoom",
    fit: {padding: 24, maxScale: 1},
  })
  useDrag(host, {viewport: viewport.core})
  useEvent(board, "ww-dragcommit", ({detail: {x, y}}) => {
    if (x === null || y === null) return
    setChips(list => [...list, {id: `chip-${list.length}`, x, y}])
  })
  const {x, y, scale} = viewport
  return <>
    <style>{STYLES}</style>
    <div data-ww-drag="chip" data-ww-drag-effect="copy" data-ww-key="and" data-ww-label="AND gate" tabIndex={0}>AND</div>
    <div
      ref={board}
      className="board"
      data-ww-viewport="canvas"
      data-ww-drop="chip"
      data-ww-drop-position="point"
      data-ww-drop-space="world"
      data-ww-drop-grid="20"
      aria-label="Board"
    >
      <div className="world" style={{transform: `translate(${x}px, ${y}px) scale(${scale})`}}>
        {chips.map(chip => <div key={chip.id} className="chip" style={{left: chip.x, top: chip.y}} />)}
      </div>
      <span data-ww-viewport-controls="" />
    </div>
    <button onClick={() => void viewport.fit({animate: true})}>Whole board</button>
    <button onClick={() => void viewport.centerOn({x: 600, y: 400}, 1, {animate: true})}>Centre</button>
  </>
}

class WwChipBoard extends createReactWidget(ChipBoard) {}

customElements.define("ww-chip-board", WwChipBoard)
```

### Scene

`useScene(host, options?)` returns `marquee`, `ready`, `extent()`, `measureText(text, source?)`, `toScene(clientX, clientY)`, `toClient(x, y)`, `itemAt(point, options?)`, `itemsAt(point, options?)`, `endsOf(path)`, `wiresAt(reference)`, `toSVG(options?)`, `toImage(options?)`, `printing`, `restyle()`, and `remeasure()`. The options are those of [Scene](#scene): `can`, `viewport`, `undoHost`, and `messages`. `rendered` defaults to a promise that settles after the next commit of React. The event and detail types are exported from `@webwriter/react/scene`.

Register the elements once with `sceneElements` from `@webwriter/react/scene`, and write the scene in the JSX. `ready` and `printing` are getters: read `scene.ready` where the promise is needed, because `const {ready} = useScene(...)` reads it once at that render. Every event of the scene has its detail type in `useEvent`.

The example draws two blocks and a wire. A click on a port starts a wire, an end of a wire can be taken to another port or dropped to remove it, and a port named `reserved` refuses wires.

```jsx
import {useRef, useState} from "react"
import {createReactWidget} from "@webwriter/react"
import {useEvent} from "@webwriter/react/base"
import {sceneElements, useScene} from "@webwriter/react/scene"

for (const [tag, element] of Object.entries(sceneElements)) {
  if (!customElements.get(tag)) customElements.define(tag, element)
}

function SignalBoard({host}) {
  const scene = useScene(host, {
    undoHost: "outermost",
    can: (action, _item, port) => action !== "connect" || port?.getAttribute("data-ww-port") !== "reserved",
  })
  const board = useRef(null)
  const [places, setPlaces] = useState({source: {x: 20, y: 30}, gain: {x: 240, y: 30}})
  const [wires, setWires] = useState([{id: "w1", from: "source:out", to: "gain:in"}])
  useEvent(board, "ww-move", ({detail: {items}}) => {
    setPlaces(current => ({...current, ...Object.fromEntries(items.map(({key, x, y}) => [key, {x, y}]))}))
  })
  useEvent(board, "ww-connect", ({detail: {from, to}}) => {
    setWires(list => [...list, {id: `w${list.length + 1}`, from, to}])
  })
  useEvent(board, "ww-disconnect", ({detail: {path}}) => {
    const id = path.getAttribute("data-ww-key")
    setWires(list => list.filter(wire => wire.id !== id))
  })
  const width = Math.max(90, scene.measureText("Source", {fontSize: 14}).width + 24)
  return <ww-scene ref={board} select="single" connect-click="">
    {wires.map(wire => (
      <ww-path key={wire.id} data-ww-key={wire.id} from={wire.from} to={wire.to} route="orthogonal" rewire="from to" marker-end="arrow" selectable="">
        <ww-text side="above">signal</ww-text>
      </ww-path>
    ))}
    <ww-node data-ww-key="source" x={places.source.x} y={places.source.y} width={width} height="56" outline="rounded" radius="8" selectable="" movable="">
      Source<span data-ww-port="out" data-ww-link="signal" data-ww-capacity="2" />
    </ww-node>
    <ww-node data-ww-key="gain" x={places.gain.x} y={places.gain.y} width="90" height="56" outline="rounded" radius="8" selectable="" movable="">
      Gain<span data-ww-port="in" data-ww-accept="signal" data-ww-capacity="1" />
    </ww-node>
  </ww-scene>
}

class WwSignalBoard extends createReactWidget(SignalBoard) {}

customElements.define("ww-signal-board", WwSignalBoard)
```

### Dynamic drawer entries

Use `get options()` on the class from `createReactWidget()`. Return the current labels and availability. Dispatch a bubbling `optionschange` event from the host when a result changes. See [Dynamic declarations](options.md#dynamic-declarations).

Without a custom getter, `useSettings` and `useExercise` merge their controls with the instance’s `options` field while mounted. If you supply a getter, include all the controls you need in its result. The [Settings](#settings) helper can compute its own labels from a catalog.

### A widget inside a widget

A component that `createReactWidget()` made and that sits in the shadow tree of another widget has no editing state or language of its own. `useWidgetPermissions(host)` returns `{can, editing}` of the surrounding widget and renders again when its permissions change. `useWidgetMsg(host)` returns a function `(id, source, values?)` that answers in the language of the surrounding widget. A component in the same React tree as the widget uses `usePermissions(host)` and `useLocalize(host, options)` of that one host.

A handler that `useShortcuts(host, handlers)` or `useActions(host, handlers)` supplies for an action may return `false` to decline the key. See [Shortcuts](#shortcuts).

<!-- /library -->

<!-- library:vue -->
# @webwriter/vue

`@webwriter/vue` wraps Vue's custom element API and provides a composable for following the authored DOM and live-session data. It supports Vue 3.5 and later within Vue 3.

## `createVueWidget(component, options?)`

The factory returns a custom element class with an open shadow root. Pass a Vue component and any custom element options such as `styles` or `shadowRootOptions`. For single-file components, use your build tool's custom element mode to include the styles in the shadow root.

**`ww-label.js`**

```js
import {createVueWidget} from "@webwriter/vue"
import Label from "./Label.ce.vue"

class WwLabel extends createVueWidget(Label) {
  static get observedAttributes() { return [...super.observedAttributes, "label"] }
}

customElements.define("ww-label", WwLabel)
```

## `useWidget(host?)`

Call the composable in component setup. It returns a readonly ref and uses Vue's current custom element host when you omit the argument. Vue disposes of the subscription with the component.

**`Label.ce.vue`**

```vue
<script setup>
import {useWidget} from "@webwriter/vue"

const widget = useWidget()
</script>

<template>
  <slot></slot>
  <span>{{ widget.attributes.label ?? "" }}</span>
</template>
```

See the [Vue Ghost Disco source](../examples/disco/vue/08-disco-dependencies.vue) for an interactive widget.

## Modules

Each [module](#module-declarations) has a composable on its own path, such as `@webwriter/vue/drag`. Call it in the setup of the widget's component. In a child component, pass the widget as `host`.

| Module | Import path | Composable |
|---|---|---|
| [Permissions](#permissions) | `@webwriter/vue/permissions` | `usePermissions(options?)` |
| [Settings](#settings) | `@webwriter/vue/settings` | `useSettings({declarations?, …})` |
| [Shortcuts](#shortcuts) | `@webwriter/vue/shortcuts` | `useShortcuts(options?)` |
| [Drag](#drag) | `@webwriter/vue/drag` | `useDrag(options?)` |
| [Viewport](#viewport) | `@webwriter/vue/viewport` | `useViewport(options?)` |
| [Help](#help) | `@webwriter/vue/help` | `useHelp(options?)` |
| [Print note](#print-note) | `@webwriter/vue/print` | `usePrintNote(options?)` |
| [Scene](#scene) | `@webwriter/vue/scene` | `useScene(options?)`, `defineSceneElements()` |
| [Playback](#playback) | `@webwriter/vue/playback` | `usePlayback(options?)` |
| [Data block](#data-block-jsondata) | `@webwriter/vue/data` | `useJsonData(options)` |
| [Localization](#localization-localizer-widgetmsg) | `@webwriter/vue/localize` | `useLocalize(options)` |
| [Exercise](#exercise) | `@webwriter/vue/exercise` | `useExercise(options)`, `withExercise(Base)` |
| [Helpers](#helpers-transaction-and-whilevisible) | `@webwriter/widget/transaction`, `@webwriter/widget/visible` | `transaction`, `whileVisible` |

The examples show the three most used modules. [Module declarations](#module-declarations) has an example of each other module as a plain custom element. Permissions hides a control and gates an interaction.

**`ww-hint-card.js`**

```js
import {createVueWidget} from "@webwriter/vue"
import HintCard from "./HintCard.ce.vue"

class WwHintCard extends createVueWidget(HintCard) {
  options = {
    allowHint: {type: "checkbox", permission: true, label: {_: "Learners may reveal the hint in this widget"}, attribute: "allow-hint"},
  }
}

customElements.define("ww-hint-card", WwHintCard)
```

**`HintCard.ce.vue`**

```vue
{{fw/HintCard.ce.vue}}
```

Settings stores each setting as an attribute and binds the controls marked `data-ww-setting`.

**`ww-simulation.js`**

```js
import {createVueWidget} from "@webwriter/vue"
import Simulation from "./Simulation.ce.vue"

customElements.define("ww-simulation", createVueWidget(Simulation))
```

**`Simulation.ce.vue`**

```vue
{{fw/Simulation.ce.vue}}
```

Drag moves authored children and reports each move.

**`ww-sort-list.js`**

```js
import {createVueWidget} from "@webwriter/vue"
import SortList from "./SortList.ce.vue"

class WwSortList extends createVueWidget(SortList) {
  options = {
    allowReordering: {type: "checkbox", permission: true, label: {_: "Learners may reorder the items"}, attribute: "allow-reordering"},
  }
}

customElements.define("ww-sort-list", WwSortList)
```

**`SortList.ce.vue`**

```vue
{{fw/SortList.ce.vue}}
```

Declare `options` as a field or getter on the class from `createVueWidget()`. Declare settings with the `declarations` option of `useSettings`, or as `static settings` on the class. Expose action methods with `defineExpose()`. A method that returns `false` declines the key of its action. Call `defineSceneElements()` before a template uses the Scene elements. Wrap the class with `withExercise(Base)` for `useExercise`. Leave `value`, `disabled`, and `aria-*` unbound on a control that a module fills.

### Viewport and dropping into it

`useViewport(options?)` returns `core`, the view (`x`, `y`, `scale`, `min`, `max`, `width`, and `height`), and the methods `toWorld`, `toClient`, `zoomBy`, `zoomTo`, `panBy`, `fit(call?)`, `fitted()`, `centerOn(point, scale?, motion?)`, `setView(view, motion?)`, `autoPan(clientX, clientY)`, `autoPanWhile(source)`, and `contentChanged()`. `fit`, `fitted`, `centerOn`, and `setView` return promises. The options are those of [Viewport](#viewport), including `wheel`, `start`, `fit`, and `resize`. The view is reactive per member, so a template that reads only `scale` does not render again when the view pans. The types `ViewportFitCall`, `ViewportFitDetail`, `ViewportFitOptions`, `ViewportFollow`, `ViewportInsets`, `ViewportMotion`, `ViewportPointerSource`, `ViewportStart`, and `ViewportWheel` come from `@webwriter/vue/viewport`.

Pass `viewport.core` as the `viewport` option of `useDrag` and `useScene`. The type `DragViewport` comes from `@webwriter/vue/drag`. The example takes a chip from a sidebar and places it on a board at the world point under it. The wheel zooms, the fit leaves some room around the content, and two buttons glide to a view.

**`ww-chip-board.js`**

```js
import {createVueWidget} from "@webwriter/vue"
import ChipBoard from "./ChipBoard.ce.vue"

customElements.define("ww-chip-board", class WwChipBoard extends createVueWidget(ChipBoard) {})
```

**`ChipBoard.ce.vue`**

```vue
<script setup lang="ts">
import {ref} from "vue"
import {useDrag, type DragCommitDetail} from "@webwriter/vue/drag"
import {useViewport} from "@webwriter/vue/viewport"

const chips = ref<{id: string; x: number; y: number}[]>([])
const viewport = useViewport({
  bounds: () => ({x: 0, y: 0, width: 1200, height: 800}),
  wheel: "zoom",
  fit: {padding: 24, maxScale: 1},
})
useDrag({viewport: viewport.core})

function drop(event: CustomEvent<DragCommitDetail>) {
  const {x, y} = event.detail
  if (x === null || y === null) return
  chips.value.push({id: `chip-${chips.value.length}`, x, y})
}
</script>

<template>
  <div data-ww-drag="chip" data-ww-drag-effect="copy" data-ww-key="and" data-ww-label="AND gate" tabindex="0">AND</div>
  <div
    class="board"
    data-ww-viewport="canvas"
    data-ww-drop="chip"
    data-ww-drop-position="point"
    data-ww-drop-space="world"
    data-ww-drop-grid="20"
    aria-label="Board"
    @ww-dragcommit="drop"
  >
    <div class="world" :style="{transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})`}">
      <div v-for="chip in chips" :key="chip.id" class="chip" :style="{left: `${chip.x}px`, top: `${chip.y}px`}"></div>
    </div>
    <span data-ww-viewport-controls></span>
  </div>
  <button @click="viewport.fit({animate: true})">Whole board</button>
  <button @click="viewport.centerOn({x: 600, y: 400}, 1, {animate: true})">Centre</button>
</template>

<style>
:host { display: block; }
.board { position: relative; height: 260px; overflow: hidden; border: 1px solid #c8c8c8; background: #f4f4f5; }
.world { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; }
.chip { position: absolute; width: 60px; height: 30px; box-sizing: border-box; border: 1px solid #555; background: #bfdbfe; }
[data-ww-viewport-controls] { position: absolute; right: 6px; top: 6px; }
</style>
```

### Scene

`useScene(options?)` returns `core`, `marquee`, `ready`, `extent()`, `measureText(text, source?)`, `toScene(clientX, clientY)`, `toClient(x, y)`, `itemAt(point, options?)`, `itemsAt(point, options?)`, `endsOf(path)`, `wiresAt(reference)`, `toSVG(options?)`, `toImage(options?)`, `printing`, `restyle()`, and `remeasure()`. The options are those of [Scene](#scene): `can`, `viewport`, `undoHost`, `rendered`, and `messages`. The event and detail types are exported from `@webwriter/vue/scene`.

Call `defineSceneElements()` once, and tell the template compiler that tags that start with `ww-` are custom elements, with its `isCustomElement` option. Listen with `@ww-move`, `@ww-connect`, and the like. The example draws two blocks and a wire. A click on a port starts a wire, an end of a wire can be taken to another port or dropped to remove it, and a port named `reserved` refuses wires.

**`ww-signal-board.js`**

```js
import {createVueWidget} from "@webwriter/vue"
import {defineSceneElements} from "@webwriter/vue/scene"
import SignalBoard from "./SignalBoard.ce.vue"

defineSceneElements()

customElements.define("ww-signal-board", class WwSignalBoard extends createVueWidget(SignalBoard) {})
```

**`SignalBoard.ce.vue`**

```vue
<script setup lang="ts">
import {reactive, ref} from "vue"
import {useScene, type ConnectDetail, type DisconnectDetail, type MoveDetail} from "@webwriter/vue/scene"

type Wire = {id: string; from: string; to: string}

const scene = useScene({
  undoHost: "outermost",
  can: (action, _item, port) => action !== "connect" || port?.getAttribute("data-ww-port") !== "reserved",
})
const places = reactive<Record<string, {x: number; y: number}>>({source: {x: 20, y: 30}, gain: {x: 240, y: 30}})
const wires = ref<Wire[]>([{id: "w1", from: "source:out", to: "gain:in"}])

function move(event: CustomEvent<MoveDetail>) {
  for (const {key, x, y} of event.detail.items) places[key] = {x, y}
}
function connect(event: CustomEvent<ConnectDetail>) {
  const {from, to} = event.detail
  wires.value.push({id: `w${wires.value.length + 1}`, from, to})
}
function disconnect(event: CustomEvent<DisconnectDetail>) {
  const id = event.detail.path.getAttribute("data-ww-key")
  wires.value = wires.value.filter(wire => wire.id !== id)
}
const width = () => Math.max(90, scene.measureText("Source", {fontSize: 14}).width + 24)
</script>

<template>
  <ww-scene select="single" connect-click @ww-move="move" @ww-connect="connect" @ww-disconnect="disconnect">
    <ww-path
      v-for="wire in wires"
      :key="wire.id"
      :data-ww-key="wire.id"
      :from="wire.from"
      :to="wire.to"
      route="orthogonal"
      rewire="from to"
      marker-end="arrow"
      selectable
    >
      <ww-text side="above">signal</ww-text>
    </ww-path>
    <ww-node data-ww-key="source" :x="places.source.x" :y="places.source.y" :width="width()" height="56" outline="rounded" radius="8" selectable movable>
      Source<span data-ww-port="out" data-ww-link="signal" data-ww-capacity="2"></span>
    </ww-node>
    <ww-node data-ww-key="gain" :x="places.gain.x" :y="places.gain.y" width="90" height="56" outline="rounded" radius="8" selectable movable>
      Gain<span data-ww-port="in" data-ww-accept="signal" data-ww-capacity="1"></span>
    </ww-node>
  </ww-scene>
</template>

<style>
ww-scene { height: 200px; border: 1px solid #c8c8c8; }
ww-node { box-sizing: border-box; display: grid; place-items: center; background: white; border: 1px solid #475569; }
ww-path { stroke: #475569; stroke-width: 2px; }
</style>
```

### Dynamic drawer entries

Use `get options()` on the class from `createVueWidget()`. Return the current labels and availability. Dispatch a bubbling `optionschange` event from the host when a result changes. See [Dynamic declarations](options.md#dynamic-declarations).

Without a custom getter, `useSettings` and `useExercise` merge their controls with the instance’s `options` field while mounted. If you supply a getter, include all the controls you need in its result. The [Settings](#settings) helper can compute its own labels from a catalog.

<!-- /library -->

<!-- library:angular -->
# @webwriter/angular

`@webwriter/angular` renders a standalone Angular component inside a widget's shadow root. It supports Angular 22.2 and later within Angular 22.

## `createAngularWidget(Component, options?)`

Await the factory to get a custom element class. The adapter shares an Angular application across widgets by default. Pass an existing `ApplicationRef` as `options.application` to use its providers. Pass the widget's shadow CSS as `options.styles`.

The Angular component renders inside the widget's existing shadow root. Use a native `<slot>` in its template to display the authored children. The adapter keeps the Angular view during a synchronous DOM move and releases it when the host stays detached.

## `injectWidget()` and `injectWidgetHost()`

Call these functions from an Angular injection context such as a component field initializer. `injectWidget()` returns a readonly signal for the shared snapshot. `injectWidgetHost()` returns the widget element, which exposes `widgetRuntime` for writes.

```ts
import "@angular/compiler"
import {Component} from "@angular/core"
import {createAngularWidget, injectWidget} from "@webwriter/angular"

@Component({
  selector: "ww-label-view",
  standalone: true,
  template: `
    <slot></slot>
    <span>{{ widget().attributes.label ?? "" }}</span>
  `,
})
class Label {
  readonly widget = injectWidget()
}

const LabelElement = await createAngularWidget(Label)

class WwLabel extends LabelElement {
  static get observedAttributes() { return [...super.observedAttributes, "label"] }
}

customElements.define("ww-label", WwLabel)
```

The [Angular Ghost Disco source](../examples/disco/angular/08-disco-dependencies.ts) uses `@angular/compiler` with its build to compile its template in the browser.

## Modules

Each [module](#module-declarations) has an inject function on its own path, such as `@webwriter/angular/drag`. Call it from an injection context.

| Module | Import path | Function |
|---|---|---|
| [Permissions](#permissions) | `@webwriter/angular/permissions` | `injectPermissions(options?)`, `injectWidgetPermissions()` |
| [Settings](#settings) | `@webwriter/angular/settings` | `injectSettings(options?)` |
| [Shortcuts](#shortcuts) | `@webwriter/angular/shortcuts` | `injectShortcuts(options?)` |
| [Drag](#drag) | `@webwriter/angular/drag` | `injectDrag(options?)` |
| [Viewport](#viewport) | `@webwriter/angular/viewport` | `injectViewport(options?)` |
| [Help](#help) | `@webwriter/angular/help` | `injectHelp(options?)` |
| [Print note](#print-note) | `@webwriter/angular/print` | `injectPrintNote(options?)` |
| [Scene](#scene) | `@webwriter/angular/scene` | `injectScene(options?)` |
| [Playback](#playback) | `@webwriter/angular/playback` | `injectPlayback(options?)` |
| [Data block](#data-block-jsondata) | `@webwriter/angular/data` | `injectJsonData(options)` |
| [Localization](#localization-localizer-widgetmsg) | `@webwriter/angular/localize` | `injectLocalize(options)`, `injectWidgetMsg()` |
| [Exercise](#exercise) | `@webwriter/angular/exercise` | `injectExercise(options)`, `withExercise(Base)` |
| [Helpers](#helpers-transaction-and-whilevisible) | `@webwriter/widget/transaction`, `@webwriter/widget/visible` | `transaction`, `whileVisible` |

The examples show the three most used modules. [Module declarations](#module-declarations) has an example of each other module as a plain custom element. Permissions hides a control and gates an interaction.

```ts
import "@angular/compiler"
import {Component, signal} from "@angular/core"
import {createAngularWidget} from "@webwriter/angular"
import {injectPermissions} from "@webwriter/angular/permissions"

@Component({
  selector: "ww-hint-card-view",
  standalone: true,
  template: `
    <slot></slot>
    <button data-ww-can="allowHint" (click)="open.set(!open())">Hint</button>
    @if (open() && permissions.can("allowHint")) {
      <slot name="hint"></slot>
    }
  `,
})
class HintCard {
  readonly permissions = injectPermissions()
  readonly open = signal(false)
}

const HintCardElement = await createAngularWidget(HintCard)

class WwHintCard extends HintCardElement {
  options = {
    allowHint: {type: "checkbox", permission: true, label: {_: "Learners may reveal the hint in this widget"}, attribute: "allow-hint"},
  }
}

customElements.define("ww-hint-card", WwHintCard)
```

Settings stores each setting as an attribute and binds the controls marked `data-ww-setting`. The settings are declared as `static settings` on the element class.

```ts
import "@angular/compiler"
import {Component} from "@angular/core"
import {createAngularWidget} from "@webwriter/angular"
import {injectSettings} from "@webwriter/angular/settings"

@Component({
  selector: "ww-simulation-view",
  standalone: true,
  template: `
    <p>{{ settings.value("population") }} people{{ settings.value("showChart") ? ", with chart" : "" }}</p>
    <label><span data-ww-setting-label="population"></span> <input type="number" data-ww-setting="population"></label>
    <label><input type="checkbox" data-ww-setting="showChart"> Chart</label>
  `,
})
class Simulation {
  readonly settings = injectSettings()
}

const SimulationElement = await createAngularWidget(Simulation)

class WwSimulation extends SimulationElement {
  static settings = {
    population: {type: "number", default: 200, min: 10, max: 2000, step: 10, label: {_: "Population"}},
    showChart: {type: "checkbox", default: true, label: {_: "Show chart"}},
  }
}

customElements.define("ww-simulation", WwSimulation)
```

Drag moves authored children and reports each move.

```ts
import "@angular/compiler"
import {Component, signal} from "@angular/core"
import {createAngularWidget} from "@webwriter/angular"
import {injectDrag} from "@webwriter/angular/drag"
import {injectPermissions} from "@webwriter/angular/permissions"

@Component({
  selector: "ww-sort-list-view",
  standalone: true,
  template: `
    <div data-ww-drop="item" data-ww-drop-position="index" (ww-dragcommit)="moves.update(count => count + 1)">
      <slot [attr.data-ww-drag]="permissions.can('allowReordering') ? 'item' : null" data-ww-drag-via="pointer keyboard"></slot>
    </div>
    <output>{{ moves() }} moves</output>
  `,
})
class SortList {
  readonly permissions = injectPermissions()
  readonly drag = injectDrag({can: () => this.permissions.can("allowReordering")})
  readonly moves = signal(0)
}

const SortListElement = await createAngularWidget(SortList)

class WwSortList extends SortListElement {
  options = {
    allowReordering: {type: "checkbox", permission: true, label: {_: "Learners may reorder the items"}, attribute: "allow-reordering"},
  }
}

customElements.define("ww-sort-list", WwSortList)
```

Declare an `options` field or getter and `static settings` on the class from `createAngularWidget()`. Supply the action methods with `injectActions(handlers)` from `@webwriter/angular/base`. A handler that returns `false` declines the key of its action. Keep the component's default view encapsulation.

### Viewport and dropping into it

`injectViewport(options?)` returns `core`, `snapshot`, the view as signals (`x`, `y`, `scale`, `min`, `max`, `width`, and `height`), and the methods `toWorld`, `toClient`, `zoomBy`, `zoomTo`, `panBy`, `fit(call?)`, `fitted()`, `centerOn(point, scale?, motion?)`, `setView(view, motion?)`, `autoPan(clientX, clientY)`, `autoPanWhile(source)`, and `contentChanged()`. `fit`, `fitted`, `centerOn`, and `setView` return promises. The options are those of [Viewport](#viewport), including `wheel`, `start`, `fit`, and `resize`. Each member of the view is a signal of its own, so a template that reads `scale()` does not render again when the view pans. The types `ViewportFitCall`, `ViewportFitDetail`, `ViewportFitOptions`, `ViewportFollow`, `ViewportInsets`, `ViewportMotion`, `ViewportPointerSource`, `ViewportStart`, and `ViewportWheel` come from `@webwriter/angular/viewport`.

Pass `viewport.core` as the `viewport` option of `injectDrag` and `injectScene`. The type `DragViewport` comes from `@webwriter/angular/drag`. Angular's emulated view encapsulation writes styles to the document, so pass the widget's layout CSS as `options.styles`. The example takes a chip from a sidebar and places it on a board at the world point under it. The wheel zooms, the fit leaves some room around the content, and two buttons glide to a view.

```ts
import "@angular/compiler"
import {Component, computed, signal} from "@angular/core"
import {createAngularWidget} from "@webwriter/angular"
import {injectDrag, type DragCommitDetail} from "@webwriter/angular/drag"
import {injectViewport} from "@webwriter/angular/viewport"

type Chip = {id: string; x: number; y: number}

const STYLES = `
  :host { display: block; }
  .board { position: relative; height: 260px; overflow: hidden; border: 1px solid #c8c8c8; background: #f4f4f5; }
  .world { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; }
  .chip { position: absolute; width: 60px; height: 30px; box-sizing: border-box; border: 1px solid #555; background: #bfdbfe; }
  [data-ww-viewport-controls] { position: absolute; right: 6px; top: 6px; }
`

@Component({
  selector: "ww-chip-board-view",
  standalone: true,
  template: `
    <div data-ww-drag="chip" data-ww-drag-effect="copy" data-ww-key="and" data-ww-label="AND gate" tabindex="0">AND</div>
    <div
      class="board"
      data-ww-viewport="canvas"
      data-ww-drop="chip"
      data-ww-drop-position="point"
      data-ww-drop-space="world"
      data-ww-drop-grid="20"
      aria-label="Board"
      (ww-dragcommit)="drop($event)"
    >
      <div class="world" [style.transform]="transform()">
        @for (chip of chips(); track chip.id) {
          <div class="chip" [style.left.px]="chip.x" [style.top.px]="chip.y"></div>
        }
      </div>
      <span data-ww-viewport-controls></span>
    </div>
    <button (click)="viewport.fit({animate: true})">Whole board</button>
    <button (click)="viewport.centerOn({x: 600, y: 400}, 1, {animate: true})">Centre</button>
  `,
})
class ChipBoard {
  readonly chips = signal<Chip[]>([])
  readonly viewport = injectViewport({
    bounds: () => ({x: 0, y: 0, width: 1200, height: 800}),
    wheel: "zoom",
    fit: {padding: 24, maxScale: 1},
  })
  readonly drag = injectDrag({viewport: this.viewport.core})
  readonly transform = computed(() => `translate(${this.viewport.x()}px, ${this.viewport.y()}px) scale(${this.viewport.scale()})`)

  drop(event: CustomEvent<DragCommitDetail>) {
    const {x, y} = event.detail
    if (x === null || y === null) return
    this.chips.update(list => [...list, {id: `chip-${list.length}`, x, y}])
  }
}

const ChipBoardElement = await createAngularWidget(ChipBoard, {styles: STYLES})

customElements.define("ww-chip-board", class WwChipBoard extends ChipBoardElement {})
```

### Scene

`injectScene(options?)` returns `core`, `snapshot`, `marquee` as a signal, `ready`, `extent()`, `measureText(text, source?)`, `toScene(clientX, clientY)`, `toClient(x, y)`, `itemAt(point, options?)`, `itemsAt(point, options?)`, `endsOf(path)`, `wiresAt(reference)`, `toSVG(options?)`, `toImage(options?)`, `printing`, `restyle()`, and `remeasure()`. The options are those of [Scene](#scene): `can`, `viewport`, `undoHost`, `rendered`, and `messages`. The event and detail types are exported from `@webwriter/angular/scene`.

Register the elements once with `sceneElements` from `@webwriter/widget/scene`, and list `CUSTOM_ELEMENTS_SCHEMA` in the component's `schemas`. Listen with `(ww-move)="move($event)"` and the like. Write bound values with `[attr.x]`, which sets an attribute. The example draws two blocks and a wire. A click on a port starts a wire, an end of a wire can be taken to another port or dropped to remove it, and a port named `reserved` refuses wires.

```ts
import "@angular/compiler"
import {Component, CUSTOM_ELEMENTS_SCHEMA, signal} from "@angular/core"
import {createAngularWidget} from "@webwriter/angular"
import {injectScene, type ConnectDetail, type DisconnectDetail, type MoveDetail} from "@webwriter/angular/scene"
import {sceneElements} from "@webwriter/widget/scene"

for (const [tag, element] of Object.entries(sceneElements)) {
  if (!customElements.get(tag)) customElements.define(tag, element)
}

type Wire = {id: string; from: string; to: string}

const STYLES = `
  ww-scene { height: 200px; border: 1px solid #c8c8c8; }
  ww-node { box-sizing: border-box; display: grid; place-items: center; background: white; border: 1px solid #475569; }
  ww-path { stroke: #475569; stroke-width: 2px; }
`

@Component({
  selector: "ww-signal-board-view",
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  template: `
    <ww-scene select="single" connect-click (ww-move)="move($event)" (ww-connect)="connect($event)" (ww-disconnect)="disconnect($event)">
      @for (wire of wires(); track wire.id) {
        <ww-path [attr.data-ww-key]="wire.id" [attr.from]="wire.from" [attr.to]="wire.to" route="orthogonal" marker-end="arrow" rewire="from to" selectable>
          <ww-text side="above">signal</ww-text>
        </ww-path>
      }
      <ww-node data-ww-key="source" [attr.x]="places().source.x" [attr.y]="places().source.y" [attr.width]="width()" height="56" outline="rounded" radius="8" selectable movable>
        Source<span data-ww-port="out" data-ww-link="signal" data-ww-capacity="2"></span>
      </ww-node>
      <ww-node data-ww-key="gain" [attr.x]="places().gain.x" [attr.y]="places().gain.y" width="90" height="56" outline="rounded" radius="8" selectable movable>
        Gain<span data-ww-port="in" data-ww-accept="signal" data-ww-capacity="1"></span>
      </ww-node>
    </ww-scene>
  `,
})
class SignalBoard {
  readonly scene = injectScene({
    undoHost: "outermost",
    can: (action, _item, port) => action !== "connect" || port?.getAttribute("data-ww-port") !== "reserved",
  })
  readonly places = signal<Record<string, {x: number; y: number}>>({source: {x: 20, y: 30}, gain: {x: 240, y: 30}})
  readonly wires = signal<Wire[]>([{id: "w1", from: "source:out", to: "gain:in"}])

  width() {
    return Math.max(90, this.scene.measureText("Source", {fontSize: 14}).width + 24)
  }

  move(event: CustomEvent<MoveDetail>) {
    this.places.update(places => ({...places, ...Object.fromEntries(event.detail.items.map(({key, x, y}) => [key, {x, y}]))}))
  }

  connect(event: CustomEvent<ConnectDetail>) {
    const {from, to} = event.detail
    this.wires.update(list => [...list, {id: `w${list.length + 1}`, from, to}])
  }

  disconnect(event: CustomEvent<DisconnectDetail>) {
    const id = event.detail.path.getAttribute("data-ww-key")
    this.wires.update(list => list.filter(wire => wire.id !== id))
  }
}

const SignalBoardElement = await createAngularWidget(SignalBoard, {styles: STYLES})

customElements.define("ww-signal-board", class WwSignalBoard extends SignalBoardElement {})
```

### Dynamic drawer entries

Use `get options()` on the class from `createAngularWidget()`. Return the current labels and availability. Dispatch a bubbling `optionschange` event from the host when a result changes. See [Dynamic declarations](options.md#dynamic-declarations).

Without a custom getter, `injectSettings` and `injectExercise` merge their controls with the instance’s `options` field while mounted. If you supply a getter, include all the controls you need in its result. The [Settings](#settings) helper can compute its own labels from a catalog.

### A widget inside a widget

A child component of the widget does not bind a module of its own. `injectWidgetPermissions()` returns `{can, editing}` of the widget that holds it, and `injectWidgetMsg()` returns a function `(id, fallback, ...values)` that answers in the language of that widget. `injectWidgetMsg()` renders the component again when the language changes. `injectWidgetPermissions()` follows a change of the permissions when the widget itself binds Permissions, and otherwise answers at the time of the render.

<!-- /library -->

<!-- library:svelte -->
# @webwriter/svelte

`@webwriter/svelte` adds the shared widget runtime to a compiled Svelte 5 custom element.

## `withWidgetRuntime(Base)`

Use the mixin in the Svelte compiler's `customElement.extend` option. It adds `widgetRuntime` to the generated element. Extend the native `observedAttributes` getter to include authored attributes in the snapshot.

## `widgetStore(host)`

Pass `$host()` to the store helper. Read the current snapshot with Svelte's `$store` syntax. Svelte releases the subscription when the component unmounts.

```svelte
<script module>
import {withWidgetRuntime, widgetStore} from "@webwriter/svelte"
</script>

<svelte:options customElement={{
  tag: "ww-label",
  extend: Base => class extends withWidgetRuntime(Base) {
    static get observedAttributes() { return [...super.observedAttributes, "label"] }
  },
}} />

<script>
  const widget = widgetStore($host())
</script>

<slot></slot>
<span>{$widget.attributes.label ?? ""}</span>
```

See the [Svelte Ghost Disco source](../examples/disco/svelte/08-disco-dependencies.svelte) for an interactive widget.

## Modules

Each [module](#module-declarations) has a store on its own path, such as `@webwriter/svelte/drag`. Pass `$host()` as the first argument.

| Module | Import path | Store |
|---|---|---|
| [Permissions](#permissions) | `@webwriter/svelte/permissions` | `permissionsStore(host, options?)`, `widgetPermissions(host)` |
| [Settings](#settings) | `@webwriter/svelte/settings` | `settingsStore(host)`, `withSettings(Base, declarations, options?)` |
| [Shortcuts](#shortcuts) | `@webwriter/svelte/shortcuts` | `shortcutsStore(host, options?)` |
| [Drag](#drag) | `@webwriter/svelte/drag` | `dragStore(host, options?)` |
| [Viewport](#viewport) | `@webwriter/svelte/viewport` | `viewportStore(host, options?)` |
| [Help](#help) | `@webwriter/svelte/help` | `helpStore(host, options?)` |
| [Print note](#print-note) | `@webwriter/svelte/print` | `printNoteStore(host, options?)` |
| [Scene](#scene) | `@webwriter/svelte/scene` | `sceneStore(host, options?)` |
| [Playback](#playback) | `@webwriter/svelte/playback` | `playbackStore(host, options?)` |
| [Data block](#data-block-jsondata) | `@webwriter/svelte/data` | `jsonDataStore(host, options)` |
| [Localization](#localization-localizer-widgetmsg) | `@webwriter/svelte/localize` | `localizeStore(host, options)` |
| [Exercise](#exercise) | `@webwriter/svelte/exercise` | `exerciseStore(host, options)`, `withExercise(Base)` |
| [Helpers](#helpers-transaction-and-whilevisible) | `@webwriter/widget/transaction`, `@webwriter/widget/visible` | `transaction`, `whileVisible` |

The examples show the three most used modules. [Module declarations](#module-declarations) has an example of each other module as a plain custom element. Permissions hides a control and gates an interaction.

```svelte
<script module>
  import {withWidgetRuntime} from "@webwriter/svelte"
</script>

<svelte:options customElement={{
  tag: "ww-hint-card",
  extend: Base => class extends withWidgetRuntime(Base) {
    options = {
      allowHint: {type: "checkbox", permission: true, label: {_: "Learners may reveal the hint in this widget"}, attribute: "allow-hint"},
    }
  },
}} />

<script>
  import {permissionsStore} from "@webwriter/svelte/permissions"

  const permissions = permissionsStore($host())
  let open = $state(false)
</script>

<slot></slot>
<button data-ww-can="allowHint" onclick={() => (open = !open)}>Hint</button>
{#if open && $permissions.can("allowHint")}
  <slot name="hint"></slot>
{/if}
```

Settings stores each setting as an attribute and binds the controls marked `data-ww-setting`. `withSettings(Base, declarations)` declares the settings in `customElement.extend`.

```svelte
<script module>
  import {withWidgetRuntime} from "@webwriter/svelte"
  import {withSettings} from "@webwriter/svelte/settings"
</script>

<svelte:options customElement={{
  tag: "ww-simulation",
  extend: Base => class extends withSettings(withWidgetRuntime(Base), {
    population: {type: "number", default: 200, min: 10, max: 2000, step: 10, label: {_: "Population"}},
    showChart: {type: "checkbox", default: true, label: {_: "Show chart"}},
  }) {},
}} />

<script>
  import {settingsStore} from "@webwriter/svelte/settings"

  const settings = settingsStore($host())
</script>

<p>{$settings.values.population} people{$settings.values.showChart ? ", with chart" : ""}</p>
<label><span data-ww-setting-label="population"></span> <input type="number" data-ww-setting="population"></label>
<label><input type="checkbox" data-ww-setting="showChart"> Chart</label>
```

Drag moves authored children and reports each move.

```svelte
<script module>
  import {withWidgetRuntime} from "@webwriter/svelte"
</script>

<svelte:options customElement={{
  tag: "ww-sort-list",
  extend: Base => class extends withWidgetRuntime(Base) {
    options = {
      allowReordering: {type: "checkbox", permission: true, label: {_: "Learners may reorder the items"}, attribute: "allow-reordering"},
    }
  },
}} />

<script>
  import {dragStore} from "@webwriter/svelte/drag"
  import {permissionsStore} from "@webwriter/svelte/permissions"

  const permissions = permissionsStore($host())
  dragStore($host(), {can: () => permissions.can("allowReordering")})
  let moves = $state(0)
</script>

<div data-ww-drop="item" data-ww-drop-position="index" onww-dragcommit={() => moves++}>
  <svelte:element this={"slot"} data-ww-drag={$permissions.can("allowReordering") ? "item" : undefined} data-ww-drag-via="pointer keyboard" />
</div>
<output>{moves} moves</output>
```

Svelte removes attributes from `<slot>`. Use `<svelte:element this={"slot"}>` for a marked slot. Declare `options` in the `customElement.extend` class. Apply `withSettings(Base, declarations)` and `withExercise(Base)` there for `settingsStore` and `exerciseStore`. A method of that class that returns `false` declines the key of its action.

A store is a Svelte store of the module's snapshot with `core`, `refresh()`, and the methods of the core. `playbackStore` also has the live members `paused`, `ended`, `duration`, `currentStep`, and `steps`, and `playbackRate` and `currentTime`, which can be written.

### Viewport and dropping into it

`viewportStore(host, options?)` has `$viewport` with `x`, `y`, `scale`, `min`, `max`, `width`, and `height`, `core`, and the methods `toWorld`, `toClient`, `zoomBy`, `zoomTo`, `panBy`, `fit(call?)`, `fitted()`, `centerOn(point, scale?, motion?)`, `setView(view, motion?)`, `autoPan(clientX, clientY)`, `autoPanWhile(source)`, and `contentChanged()`. `fit`, `fitted`, `centerOn`, and `setView` return promises. The options are those of [Viewport](#viewport), including `wheel`, `start`, `fit`, and `resize`. The types `ViewportFitCall`, `ViewportFitDetail`, `ViewportFitOptions`, `ViewportFollow`, `ViewportInsets`, `ViewportMotion`, `ViewportPointerSource`, `ViewportStart`, and `ViewportWheel` come from `@webwriter/svelte/viewport`.

Pass `viewport.core` as the `viewport` option of `dragStore` and `sceneStore`. The type `DragViewport` comes from `@webwriter/svelte/drag`. Svelte reads only what the template uses, so a template that reads `$viewport.scale` is evaluated again for a zoom only. The example takes a chip from a sidebar and places it on a board at the world point under it. The wheel zooms, the fit leaves some room around the content, and two buttons glide to a view.

```svelte
<script module lang="ts">
  import {withWidgetRuntime} from "@webwriter/svelte"
</script>

<svelte:options customElement={{tag: "ww-chip-board", extend: Base => withWidgetRuntime(Base)}} />

<script lang="ts">
  import {dragStore, type DragCommitDetail} from "@webwriter/svelte/drag"
  import {viewportStore} from "@webwriter/svelte/viewport"

  const host = $host()
  let chips = $state<{id: string; x: number; y: number}[]>([])

  const viewport = viewportStore(host, {
    bounds: () => ({x: 0, y: 0, width: 1200, height: 800}),
    wheel: "zoom",
    fit: {padding: 24, maxScale: 1},
  })
  dragStore(host, {viewport: viewport.core})

  function drop(event: CustomEvent<DragCommitDetail>) {
    const {x, y} = event.detail
    if (x === null || y === null) return
    chips.push({id: `chip-${chips.length}`, x, y})
  }
</script>

<div data-ww-drag="chip" data-ww-drag-effect="copy" data-ww-key="and" data-ww-label="AND gate" role="button" tabindex="0">AND</div>
<div
  class="board"
  data-ww-viewport="canvas"
  data-ww-drop="chip"
  data-ww-drop-position="point"
  data-ww-drop-space="world"
  data-ww-drop-grid="20"
  aria-label="Board"
  onww-dragcommit={drop}
>
  <div class="world" style:transform="translate({$viewport.x}px, {$viewport.y}px) scale({$viewport.scale})">
    {#each chips as chip (chip.id)}
      <div class="chip" style:left="{chip.x}px" style:top="{chip.y}px"></div>
    {/each}
  </div>
  <span data-ww-viewport-controls></span>
</div>
<button onclick={() => void viewport.fit({animate: true})}>Whole board</button>
<button onclick={() => void viewport.centerOn({x: 600, y: 400}, 1, {animate: true})}>Centre</button>

<style>
  :host { display: block; }
  .board { position: relative; height: 260px; overflow: hidden; border: 1px solid #c8c8c8; background: #f4f4f5; }
  .world { position: absolute; left: 0; top: 0; width: 0; height: 0; transform-origin: 0 0; }
  .chip { position: absolute; width: 60px; height: 30px; box-sizing: border-box; border: 1px solid #555; background: #bfdbfe; }
  [data-ww-viewport-controls] { position: absolute; right: 6px; top: 6px; }
</style>
```

### Scene

`sceneStore(host, options?)` has `$scene.marquee`, `core`, `ready`, and the methods `extent()`, `measureText(text, source?)`, `toScene(clientX, clientY)`, `toClient(x, y)`, `itemAt(point, options?)`, `itemsAt(point, options?)`, `endsOf(path)`, `wiresAt(reference)`, `toSVG(options?)`, `toImage(options?)`, `printing`, `restyle()`, and `remeasure()`. The options are those of [Scene](#scene): `can`, `viewport`, `undoHost`, `rendered`, and `messages`. The event and detail types are exported from `@webwriter/svelte/scene`. `ready` and `printing` are getters of the store.

A Svelte shadow root has no scoped registry of its own, so register the elements once on the page with `sceneElements` from `@webwriter/widget/scene`. Listen with `onww-move={handler}` and the like. The example draws two blocks and a wire. A click on a port starts a wire, an end of a wire can be taken to another port or dropped to remove it, and a port named `reserved` refuses wires.

```svelte
<script module lang="ts">
  import {withWidgetRuntime} from "@webwriter/svelte"
  import {sceneElements} from "@webwriter/widget/scene"

  for (const [tag, element] of Object.entries(sceneElements)) {
    if (!customElements.get(tag)) customElements.define(tag, element)
  }
</script>

<svelte:options customElement={{tag: "ww-signal-board", extend: Base => withWidgetRuntime(Base)}} />

<script lang="ts">
  import {sceneStore, type ConnectDetail, type DisconnectDetail, type MoveDetail} from "@webwriter/svelte/scene"

  const scene = sceneStore($host(), {
    undoHost: "outermost",
    can: (action, _item, port) => action !== "connect" || port?.getAttribute("data-ww-port") !== "reserved",
  })

  let places = $state<Record<string, {x: number; y: number}>>({source: {x: 20, y: 30}, gain: {x: 240, y: 30}})
  let wires = $state([{id: "w1", from: "source:out", to: "gain:in"}])

  function move(event: CustomEvent<MoveDetail>) {
    for (const {key, x, y} of event.detail.items) places[key] = {x, y}
  }
  function connect(event: CustomEvent<ConnectDetail>) {
    const {from, to} = event.detail
    wires.push({id: `w${wires.length + 1}`, from, to})
  }
  function disconnect(event: CustomEvent<DisconnectDetail>) {
    const id = event.detail.path.getAttribute("data-ww-key")
    wires = wires.filter(wire => wire.id !== id)
  }
  const width = () => Math.max(90, scene.measureText("Source", {fontSize: 14}).width + 24)
</script>

<ww-scene select="single" connect-click onww-move={move} onww-connect={connect} onww-disconnect={disconnect}>
  {#each wires as wire (wire.id)}
    <ww-path data-ww-key={wire.id} from={wire.from} to={wire.to} route="orthogonal" marker-end="arrow" rewire="from to" selectable>
      <ww-text side="above">signal</ww-text>
    </ww-path>
  {/each}
  <ww-node data-ww-key="source" x={places.source.x} y={places.source.y} width={width()} height="56" outline="rounded" radius="8" selectable movable>
    Source<span data-ww-port="out" data-ww-link="signal" data-ww-capacity="2"></span>
  </ww-node>
  <ww-node data-ww-key="gain" x={places.gain.x} y={places.gain.y} width="90" height="56" outline="rounded" radius="8" selectable movable>
    Gain<span data-ww-port="in" data-ww-accept="signal" data-ww-capacity="1"></span>
  </ww-node>
</ww-scene>

<style>
  ww-scene { height: 200px; border: 1px solid #c8c8c8; }
  ww-node { box-sizing: border-box; display: grid; place-items: center; background: white; border: 1px solid #475569; }
  ww-path { stroke: #475569; stroke-width: 2px; }
</style>
```

### Dynamic drawer entries

Use `get options()` in the `customElement.extend` class. Include `...super.options` for controls from `withSettings` and `withExercise`. Dispatch a bubbling `optionschange` event from the host when a result changes. See [Dynamic declarations](options.md#dynamic-declarations).

```svelte
<svelte:options customElement={{
  tag: "ww-card",
  extend: Base => class Card extends withSettings(withWidgetRuntime(Base), settings) {
    subject = "the card"
    get options() {
      return {
        ...super.options,
        note: {type: "text", label: {_: `Note on ${this.subject}`}},
        allowReset: {type: "checkbox", permission: true, label: {_: `Reset ${this.subject}`}},
      }
    }
  },
}} />

<script module>
  import {withWidgetRuntime} from "@webwriter/svelte"
  import {withSettings} from "@webwriter/svelte/settings"

  const settings = {
    speed: {type: "number", default: 1, min: 0, max: 10, label: widget => ({_: `Speed of ${widget.subject}`})},
    mode: {
      type: "select",
      default: "calm",
      options: [{value: "calm", label: widget => ({_: `${widget.subject} calm`})}, {value: "busy", label: {_: "Busy"}}],
    },
  }
</script>
```

### A widget inside a widget

`widgetPermissions(host)` from `@webwriter/svelte/permissions` is a store with `{can, editing}` of the widget that holds a component that has no editing state of its own. It follows the permissions of that widget.

<!-- /library -->

## Shared widget state

The snapshot describes the current DOM. Declare authored names with `static get observedAttributes() { return [...super.observedAttributes, "label"] }`. The browser reads the list at registration. Values are strings or `null` when an attribute is absent. Set an authored attribute on the host to persist a setting in the document.

| Snapshot fields | Purpose |
| --- | --- |
| `editable`, `lang` | The host’s editing mode and effective language. |
| `attributes` | Values for the authored attributes added by the widget. The runtime excludes its own `lang`, `contenteditable`, `data-scope` and `id` and attributes observed by the underlying framework. |
| `data`, `dataBlock` | The text and direct inert script element, or `null` when absent. Read the MIME type and slot from `dataBlock.type` and `dataBlock.slot`. |
| `dataMode` | The current scope. One of `individual`, `all`, `group`, or `local`. |
| `scopeId`, `participantId`, `members` | The scope, local participant and group roster when provided by the connection. |
| `dataReady`, `dataError` | Whether the data scope accepts writes, and the latest error if present. |

Use `host.widgetRuntime.setData(type, text, attrs?)` to write to the data block from an interaction. It updates an existing block in place and rejects writes while a managed scope is pending. For live-session data, use a direct JSON script with `slot="data"` and set `sharedData: true` in the editing configuration. Standalone documents can use the same block as local data. [Data and events](data.md)

A widget that renders from the snapshot can read it once and subscribe while connected. Framework bindings manage this subscription for you. In a native custom element, store the unsubscribe function and call it in `disconnectedCallback()`.

```js
const render = () => {
  const {dataReady, dataError, data} = host.widgetRuntime.getSnapshot()
  output.textContent = dataError?.message ?? (dataReady ? data ?? "" : "Loading…")
}
const unsubscribe = host.widgetRuntime.subscribe(render)
render()
```

Use `widgetInternals(host)` for a single `ElementInternals` shared by [editor states](../guides/focus.md#style-editor-selection), accessibility and forms. If the base class already attached internals, pass them once as the second argument. For questions, wrap the element class with `withExercise(Base)` from the adapter’s `/exercise` module before registration. It wires native form callbacks to the exercise controller, including disabled state received before the view mounts.

Use `withStatePreservingMoves(Base)` from the adapter root to refresh inherited language and editing mode on [state-preserving moves](../guides/content.md#keep-state-during-a-move-with-connectedmovecallback). Add it only to an SDK element that can stay mounted under a new parent.

Declare controls in an `options` field or getter and put the corresponding methods on the custom element. Mark a boolean option with `permission: true` to show it in the Edit toolbox. Other options and actions appear in the Widget drawer. The runtime and adapters export the corresponding TypeScript declaration types. [Options](options.md)

Declare HTML conversions with native tag names, for example `static conversions = {ul: {from: "loadList", to: "toList"}} satisfies Conversions`. The libraries re-export `Conversions` from `@webwriter/widget`. For [file import and export](../guides/conversions.md#add-file-actions), declare actions on the widget. File inputs pass an array of files to the method. Returning a `File` starts a download.

A widget publishes values in its `signals` field or getter and receives them through `effects`. Each named declaration holds the read-only `signal` and its optional `shape`, `label` and `description`. Every library re-exports the shape types and guards of `@webwriter/widget`, such as `isTable`. A widget without Lit imports `signal`, `computed` and `watchSignal` from `@webwriter/widget/signals`. [Make data reactive](../guides/reactivity.md)

## Module declarations

A module supplies one common widget behavior. A widget bundles only the modules that it imports. Mark elements in the shadow root with `data-ww-*` attributes and listen for the module's `ww-*` events. The module handles pointer, touch, and keyboard input. It also handles announcements and cleanup. The sections below name each module's core and declarations. [`@webwriter/lit`](lit.md#modules) describes every module in full, with its options, events, and rules. The rules hold for every library.

A binding of a library has the same name as the module on its own path, such as `@webwriter/react/drag`. The core is the class of `@webwriter/widget`, which a widget can also use directly. The examples in this section are plain custom elements on the cores. Each library's **Modules** section lists its bindings and shows Permissions, Settings, and Drag in that library.

A module option named `can` is a function. The module calls it before and during an interaction. The module cancels the interaction when the function returns false. A module that changes the document wraps the change and the next render in one [undo transaction](runtime.md#undo-transactions). Modules show and speak their own text in the widget's language. Each language loads on first use. Pass `messages` to a module to replace a text.

<!-- include:.shared/permissions.md -->
<!-- include:.shared/settings.md -->
<!-- include:.shared/shortcuts.md -->
<!-- include:.shared/drag.md -->
<!-- include:.shared/viewport.md -->
<!-- include:.shared/help.md -->
<!-- include:.shared/scene.md -->
<!-- include:.shared/print-note.md -->
<!-- include:.shared/playback.md -->
<!-- include:.shared/data-block.md -->
<!-- include:.shared/localization.md -->
<!-- include:.shared/exercise.md -->
<!-- include:.shared/helpers.md -->
