# Element lifecycle

A widget script defines the [custom element](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_custom_elements) for its export. For example, `./widgets/ww-quiz.js` defines `ww-quiz`.

The widget class extends `HTMLElement` or a compatible class such as [`LitElementWw`](lit.md#litelementww).

| Interface | Purpose |
|---|---|
| `constructor()` | Creates shadow DOM and local state. The widget reads authored child content after connection. |
| `connectedCallback()` | Starts observers and external event listeners. The browser can call it more than once. |
| `disconnectedCallback()` | Stops observers and removes external event listeners. |
| `connectedMoveCallback()` | Handles a state-preserving `moveBefore()` in place of disconnecting and reconnecting. |
| `static observedAttributes` | The native list of attribute names to observe. Include `...super.observedAttributes` when extending a base that observes attributes. |
| `attributeChangedCallback(name, oldValue, value)` | Receives local, remote, and undo changes to observed attributes. |
| `isContentEditable` | Indicates whether a user can edit the widget. |
| `delegatesFocus` | Set this option when creating a shadow root to direct focus to its first focusable control. Override the native `focus()` method only for a specific target. See [Handle selection & input](../guides/focus.md). |
| `editorStates` | Optional read-only instance property returning the widget's stable `CustomStateSet`. Opts in to [editor presentation states](#editor-presentation-states). |
| `layoutController` | Optional [layout capabilities](#layout-widgets) for positioning, switching views, [structural editing](#structural-editing) and the [viewport](#viewport-controller). |
| `options` or `get options()` | Instance field or getter for [drawer controls, groups and permissions](options.md). Dispatch `optionschange` after changing the declarations. |
| `signals` | Instance declarations for [published values](connections.md). Keep a stable read-only signal with its metadata, as in `signals = {score: {signal: computed(() => this.#score.get()), shape: "number"}}`. |
| `effects` | Instance field or getter mapping each receiving attribute to a [`connect(source, lifetime)` handler](connections.md) and metadata. |
| `static conversions` | [Conversions between native HTML elements and widgets](../guides/conversions.md), keyed by tag name. |
| `static aggregate` | [Aggregated View](aggregated-view.md) declaration for aggregate views. |
| `static offlineAssets(element)` | [Declare runtime files](#offline-assets) for Offline HTML. |

If your widget provides `widgetRuntime` and can [move without reconnecting](../guides/content.md#keep-state-during-a-move-with-connectedmovecallback), use `withStatePreservingMoves(Base)` from `@webwriter/widget`. The mixin refreshes the inherited language and editing mode before calling the base class's `connectedMoveCallback()`. Ordinary `insertBefore()` moves still disconnect and reconnect the widget.

The authoring tool gives an installed widget a persistent `id` if the widget has none. During editing, the authoring tool adds `contenteditable=""` to widgets that have no `contenteditable` attribute. The authoring tool saves and shares authored values such as `contenteditable="false"`. The authoring tool omits its temporary value from saved and shared HTML.

Use `@media print` for [printing](../guides/printing.md). For scripted changes, listen for `beforeprint` and `afterprint` on the widget's own window.

The authoring tool handles shadow DOM events of the types in `propagateEvents`. The authoring tool also synchronizes changes that the widget makes to the authored DOM.

Declare placement through `content` expressions and `group` membership, and movement and resize rules through `movable` and `resize`, in the [editing configuration](editing-configuration.md).

## Editor presentation states

Expose [`editorStates` on the widget instance](../guides/focus.md#style-editor-selection) with `get editorStates() { return widgetInternals(this).states }`. Import `widgetInternals` from `@webwriter/widget` to share one `ElementInternals` attachment with forms and accessibility. If the base class already attached internals, pass them once as `widgetInternals(this, existing)`. The editor manages these states on widgets that opt in.

| State | When it applies |
|---|---|
| `ww-element-selected` | The editor selects the widget itself, including during capture. |
| `ww-element-capture-selected` | The selected widget captures input. |
| `ww-atomic-range-selected` | A selection includes the entire widget as one unit. This can coincide with `ww-element-selected`. |
| `ww-structural-controls` | The editor targets this widget with its [structural editing](#structural-editing) controls. |
| `ww-miniature` | The editor renders a copy of the widget for a document thumbnail. Only the copy receives this state. |

For example, hide a toolbar in thumbnails with a rule in the widget's shadow stylesheet.

```css
:host(:state(ww-miniature)) .toolbar { display: none; }
```

Changing a state updates CSS without changing an attribute or firing an attribute mutation observer. These states stay out of saved HTML, collaboration and undo history.

## Layout widgets

With **Pages** installed, insert a **Slides** or **Canvas** block alongside ordinary text. Slides always use free positioning. Pages and Branching Scenario use normal text flow. For a full-page presentation, choose **Slides** in the bottom [layout switcher](editing-configuration.md#offer-a-full-page-layout) of an empty document or a document containing only a Slides widget. Double-click empty space on a slide to add text, or insert an item from the ribbon. Use the widget's thumbnails to change slides.

Drag from empty slide space or the grey margin to select whole items. Choose **Group** to move, resize and rotate them together. Click a group to select it and click a member again to edit it individually. In a full-page layout, click empty space to clear the selection. In a block, clicking the background captures the widget so you can move or resize it. Double-click to insert text, or drag to select items within that block.

Drag a ribbon item onto a slide to place it at the pointer. A new paragraph, heading, list or formula stays editable until you leave it. If you leave it blank, the editor removes the empty box.

The full-page widget is the first item in the breadcrumb. Select **Slides** to see the **Theme**, **Document** and **Slides** drawers in that order. Select content inside a slide to return to its Style controls.

Register the card and its SVG preview through [editing configuration](editing-configuration.md#offer-a-full-page-layout). Expose only the capabilities you need on one optional `layoutController` property. The editor reads it on each operation, so you can use a getter for a changing surface or view. No runtime import is required.

```ts
interface LayoutWidget extends HTMLElement {
  readonly layoutController?: LayoutController
}

interface LayoutController {
  readonly surface?: HTMLElement | null
  readonly surfaceOptions?: {
    readonly emptyHint?: string | null
    readonly grid?: {readonly spacing: number, readonly visible: "always" | "drag" | "never"}
    readonly removeEmptyText?: boolean
    readonly resizeHeight?: boolean
  } | null
  readonly structuralEditing?: StructuralEditing | null
  mountViewport?(context: LayoutViewportContext): LayoutViewport | null
  readonly state?: {
    readonly variant?: string
    readonly defaultChild?: HTMLElement
    readonly defaultAttributes?: readonly string[]
    readonly surfaceDefaultAttributes?: readonly string[]
  } | null
}
```

**Editing surface.** Set `surface` to the widget itself or a direct light DOM child widget. Declare editable light DOM through `content` on the host and any child used as a surface. Return `null` for ordinary flow editing or while the surface is unavailable. The editor checks on each operation that the surface is connected, belongs to the widget under the pointer or containing the selection and is outside hidden, inert and explicitly read-only subtrees.

**Surface options.** Set `surfaceOptions` on the controller. A deck can show a hint only on its first page by returning `null` for `emptyHint` elsewhere. The editor shows hints in its shadow appendix. A positive finite `spacing` sets the snap interval in unscaled CSS pixels. With `"drag"` the editor draws dots during movement. With `"always"` the widget draws its own grid. With `"never"` snapping works without a grid. Use `resizeHeight` with a vertical resize capability to enable a bottom handle. Enable `removeEmptyText` to remove an empty paragraph, heading, list or block formula when local selection leaves it. Unrelated or remotely inserted boxes are left alone.

```ts
readonly layoutController = {
  surface: this,
  surfaceOptions: {
    emptyHint: "Drop content here",
    grid: {spacing: 20, visible: "always"},
    removeEmptyText: true,
    resizeHeight: true,
  },
} as const
```

For a bounded presentation, the widget owns navigation, sizing and page actions. Make each slide a positioning container (for example, with `position: relative`), project its children through a slot, and keep the active index local. The editor positions new items in slide coordinates and leaves existing flow content in place. It scopes multi-selection and grouping to direct children of the current surface. Let pointer events on empty margins reach the host so the editor can start a selection there. Keep thumbnail buttons and other private controls interactive inside the shadow root.

**Layout switching.** Omit `state` for a single view with no default attributes. Return `null` to exclude a view from the switcher. Return an object for an eligible view. Set `variant` to the matching layout entry’s variant for an alternate view of the same widget. For flow layouts, `defaultChild` can identify a single empty child widget such as an initial tab. It must be a direct child and does not enable free positioning. List only attributes whose current values are defaults or generated previews. Use `defaultAttributes` for the host, including when it returns itself, and `surfaceDefaultAttributes` only for a separate child surface. The editor checks the live DOM for content, comments, additional children and other settings before replacing a layout. An edited widget can still return to document flow intact.

For example, a presentation widget can use its own `activePage` property to resolve the current slide. A flow widget can omit `surface`.

```ts
get layoutController() {
  return {
    surface: this.activePage ?? null,
    state: {surfaceDefaultAttributes: ["thumbnail"]},
  }
}
```

Keep getters synchronous and free of side effects. An embedded widget retains ordinary editing behavior.

### Structural editing

Declare `structuralEditing: true` in the widget’s editing configuration so the editor can identify structured content before the widget loads. Expose the [StructuralEditing interface](../../../src/structural-editing.ts) as `layoutController.structuralEditing`. Expose `editorStates` from the host’s `ElementInternals.states` to style `:state(ww-structural-controls)` while the controls are active. For actions with `placement: "after"`, give the target an empty `::after` box where the editor can anchor the button. Return an editable scope for the live selection and identify parts by element, label and optional resize axis. Return action descriptors with stable IDs, targets, permissions and an optional control placement. Each `run()` edits the live DOM synchronously and can return a selection target. The editor checks permissions, groups undo and renders controls. Recheck node relationships before each mutation.

Use `inputAction` to match a keyboard or input event to an action ID. Return `"block"` to suppress native editing or `null` to leave the event alone. A `drop` result supplies the parent, insertion reference, indicator rectangle and a synchronous move operation. Keep structural styles, printing and role-specific behavior in the package.

### Viewport controller

For an infinite full-page host, set `layout.viewport` to `"infinite"` and implement [LayoutViewport](../../../src/layout-viewport.ts). The editor calls `layoutController.mountViewport(context)` with the document slot, shadow appendix, localization callbacks, change notification and permission-aware editing hooks. The controller converts client coordinates to surface coordinates, handles pan and zoom, and supplies its controls. Report camera changes through `context.onChange()`. Use `context.edit.change()` for authored changes such as setting a starting view. Keep the live camera state private.

The editor routes input through `handleEvent(event, options)`. With `options?.allowStart === false`, continue active gestures but ignore new gestures and touch contacts. Let scrollable descendants handle new wheel pans unless `options?.respectScrollContainers === false`. Return `true` when consuming wheel input or claiming a new pinch. Implement `cancelGestures(...gestures)` for `"pan"`, `"pinch"` and `"wheel"`. A call without arguments cancels all gestures.

Use `context.signal` for listeners and restore the slot, remove controls and disconnect observers on abort. The signal also aborts if mounting returns `null` or throws.

Initialize the same controller inside the widget's shadow root for standalone reading. Check for an active top-level document and avoid creating a reader while editing or when displayed as a block. Set `layoutController.surface` to the host itself and keep the full-page host transparent with zero padding and visible overflow so negative coordinates remain reachable.

## Undo transactions

Import `transaction` from `@webwriter/widget/transaction` and wrap related changes to attributes, light DOM and scoped data in `transaction(this, change)`. Return the promise from `change` for an asynchronous edit.

The outermost call dispatches one bubbling, composed `CustomEvent` named `ww-transaction` from the host with `detail: {signal}`. The helper aborts this `AbortSignal` when the edit and nested changes finish or fail, or when the host disconnects. Aborting ends the undo group and leaves the changes in place. A synchronous move within the document keeps the transaction open.

Overlapping widget transactions share an undo step. Empty transactions leave history untouched. The editor closes an outstanding group after ten seconds or when its host leaves the document.

## Formatting widget-owned text

Set `static marks = "b i color"` to declare the ribbon controls available for the widget's own selection. Use HTML mark names and the style names `font-family`, `font-size`, `color`, and `background-color`. The default is an empty list. `editingConfig.marks` still governs authored light DOM children.

Listen for the bubbling, cancelable `ww-mark` event on the widget host. Its detail contains `name` and `value`. Toggle an element mark when the value is undefined, set styles and plain link addresses with a string value, and clear them when the value is `null`. Call `preventDefault()` when the widget applies the command. A parent widget can handle a request that bubbles from its child.

When the widget selection or formatting changes, dispatch a bubbling, composed `ww-markstate` event from the host with details such as `{b: true, color: "#c00", a: "https://example.com/"}`. The editor supports plain links and built-in fonts for widget-owned text.

To narrow the host's declared marks, set `data-ww-marks="b i"` on a shadow field or its container. The editor uses the closest declaration to the focused field. An empty value disables all marks. `data-ww-marks="_"` or no declaration allows all marks in `static marks`.

## Offline assets

The optional `offlineAssets` method synchronously returns an array of `{url, mimeType?}` declarations. The tool passes a detached copy of each saved widget, including widgets in templates readers can insert. Read the copy to decide which files the reader can use. Use absolute, versioned HTTP(S) URLs without credentials or fragments.

```js
import {assetURL} from "@webwriter/widget"

const sqliteWasm = "https://cdn.jsdelivr.net/npm/sql.js@1.16.0/dist/sql-wasm-browser.wasm"

class CodeSql extends HTMLElement {
  static offlineAssets(element) {
    return element.hasAttribute("disable-execution") ? []
      : [{url: sqliteWasm, mimeType: "application/wasm"}]
  }

  // Call when the reader clicks Run.
  async loadSQLiteBytes() {
    const response = await fetch(assetURL(sqliteWasm, this.ownerDocument))
    if (!response.ok) throw new Error("Could not load SQLite")
    return response.arrayBuffer()
  }
}
```

The exporter fetches each declared URL once and embeds it in the HTML. When supplied, `mimeType` sets the embedded media type. An asset that cannot be fetched fails the export. `assetURL(url, document?)` returns the original URL in the editor and regular HTML. In Offline HTML it returns an embedded data URL, or throws if the asset was not declared. Resolve the URL in the widget document before passing it to a worker.

## Conversions

Declare synchronous conversions on the class, for example `static conversions = {ul: {from: "loadList", to: "toList"}}`. Use lowercase HTML tag names valid in the document body. The editor reads the class declaration before constructing a widget. Each direction is optional and accepts a method name or a function. The editor calls the handler with the widget as `this` so it can decline a particular conversion.

| Direction | Handler |
|---|---|
| `from` | Receives a detached `DocumentFragment` with a copy of the source. Sets up the new widget. Return `false` to decline, otherwise return `true` or nothing. |
| `to` | Returns a detached element of the declared tag or a detached fragment with one or more such siblings. Comments and formatting whitespace are allowed. Return `null` to decline. |

The authoring tool checks that the replacement fits at the source location. Use `Conversions<Widget>` for the declaration and `ElementImportHandler<Widget>` and `ElementExportHandler<Widget>` for the handlers. Import these types from `@webwriter/widget` or `@webwriter/lit`.

For a file, use an [action](options.md#action-declaration) on an existing widget. A file input supplies `File[]`. An import can return a synchronous function to apply the edit after validation. An export returns a `File`. The [conversion guide](../guides/conversions.md) shows both operations.

## Scoped custom element registries

Widget documents require a browser with native scoped custom element registries. Create the registry with [`new CustomElementRegistry()`](https://developer.mozilla.org/en-US/docs/Web/API/CustomElementRegistry/CustomElementRegistry). Attach the shadow root with `attachShadow({mode: "open", customElementRegistry: registry})`.

Read `shadowRoot.customElementRegistry` and pass it to the owning document's `createElement()`, `createElementNS()` or `importNode()`. For a deep copy, use `ownerDocument.importNode(node, {customElementRegistry, selfOnly: false})`. Use the same native interfaces in standalone widgets and omit `@webcomponents/scoped-custom-element-registry` from imports and dependencies.
