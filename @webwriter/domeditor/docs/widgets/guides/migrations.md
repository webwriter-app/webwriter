# Migrate widget content

A migration updates saved widget markup when an author pastes it, drops it, or inserts a snippet. It can change old attributes or elements and keep the authored content. This lets authors use content from earlier [package versions](https://docs.npmjs.com/about-semantic-versioning/).

![The old lang-code attribute becomes term-lang while child content is preserved](../../images/widgets/migrations.svg)

<!-- live-example: Migrate an old glossary -->

```js vanilla
document.addEventListener("migrate", event => {
  const widget = event.target
  if(widget.localName !== "ww-glossary" || !widget.hasAttribute("lang-code")) return
  if(!widget.hasAttribute("term-lang")) {
    widget.setAttribute("term-lang", widget.getAttribute("lang-code"))
  }
  widget.removeAttribute("lang-code")
})

class GlossaryWidget extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <slot></slot>
      <button type="button">Migrate content</button>`
    this.shadowRoot.querySelector("button").addEventListener("click", () => {
      this.dispatchEvent(new Event("migrate", {bubbles: true}))
    })
  }
}

customElements.define("ww-glossary", GlossaryWidget)
```

```html
<ww-glossary lang-code="nl">
  <p><strong>fiets</strong> — a bicycle</p>
</ww-glossary>
```

<!-- /live-example -->

Export `./migrate.js` to supply a migration. The migration runs in a sandbox outside the live document.

For example, a glossary widget can change the name of its language attribute and keep the authored definition.

```js
document.addEventListener("migrate", event => {
  const widget = event.target
  if(widget.localName !== "ww-glossary" || !widget.hasAttribute("lang-code")) return
  if(!widget.hasAttribute("term-lang")) {
    widget.setAttribute("term-lang", widget.getAttribute("lang-code"))
  }
  widget.removeAttribute("lang-code")
})
```

This example changes one attribute and keeps all other content. On a second run, the old attribute is absent and the migration makes no changes.

[`event.detail`](https://developer.mozilla.org/en-US/docs/Web/API/CustomEvent/detail) contains `{packageName, version}` for the installed package. Examine the input element to identify its format. Complete the migration within three seconds. Use only data that is available in the sandbox.

Test old, current, and unusual valid HTML. Keep unrelated attributes, namespaces, child nodes, and comments. See the [package manifest reference](../reference/distribution.md).

## Compare migration results with `isEqualNode()`

In a test document, load the glossary handler above and attach the old glossary to the document so its event reaches the listener. Compare the first result with the expected markup, then run the handler again. [`isEqualNode()`](https://developer.mozilla.org/en-US/docs/Web/API/Node/isEqualNode) compares the DOM structure without depending on the order of the attributes in a serialized string.

```js
const glossary = document.querySelector("ww-glossary")
const expected = glossary.cloneNode(true)
expected.setAttribute("term-lang", "nl")
expected.removeAttribute("lang-code")

function migrate() {
  glossary.dispatchEvent(new Event("migrate", {bubbles: true}))
}

migrate()
if(!glossary.isEqualNode(expected)) throw new Error("Unexpected glossary content")
const once = glossary.cloneNode(true)
migrate()
if(!glossary.isEqualNode(once)) throw new Error("The second run changed the glossary")
```

Add a comment, an unfamiliar attribute and an SVG child to the fixture. Compare each `<template>` element's `content` fragment separately, since its nodes are outside the element's child list. Test an existing `term-lang` as well. For a response stored as JSON, give the migration a [`structuredClone()`](https://developer.mozilla.org/en-US/docs/Web/API/Window/structuredClone) of the parsed fixture so the original stays available for comparison. Use `cloneNode(true)` for DOM nodes.

## Update the widget contract

Change the widget code and publish its updated package together with the corresponding SDK version. Keep authored attribute names stable when you change the drawer. A change to stored HTML may also need a document migration.

| Earlier declaration | Current declaration |
|---|---|
| `static options` | Put `options` on each widget instance. Assign a shared constant for a fixed map or use `get options()` for controls that change. |
| `static signals` and separate live values | Combine each named declaration into `signals = {score: {shape: "number", signal: computed(…)}}`. Read `widget.signals.score.signal.get()`. |
| `static effects` | Use an instance field or getter. Pass the whole source declaration to `connectEffect` in tests. |
| `convertFrom` and `convertTo` on the instance or class | Group synchronous HTML handlers by element, for example `static conversions = {ul: {from: "loadList", to: "toList"}}`. |
| `static widgetAttributes` | Extend the native `observedAttributes` getter and include `...super.observedAttributes`. |
| `dataPending`, `dataChanged`, `dataError` or `languageChanged` callbacks | Read `widgetRuntime.getSnapshot()` in the view. For manual updates, use `widgetRuntime.subscribe(listener)` and unsubscribe when disconnected. |
| `data-ww-text` | Use `data-ww-marks="_"` for the widget's full set, an empty value for none or a space-separated subset. |
| Individual exercise form callbacks | Extend `withExercise(Base)` and share `widgetInternals(this)` with accessibility and editor state. |
| `ww-transactionstart` and `ww-transactionend` | Use [`transaction(host, change)`](../reference/runtime.md#undo-transactions) for one `ww-transaction` event with `detail.signal`. |
| Viewport disposal and gesture methods | Clean up when `context.signal` aborts. Use `handleEvent(event, options)` and `cancelGestures(...gestures)` on [widget viewports](../reference/runtime.md#layout-widgets). |
| Separate fields, `actions`, `permissions` and `optionGroups` | Use one [`options` map](../reference/options.md). Put related controls inside `controls`. Give each field or method a unique name. |
| `collapsible`, `collapsed` or `advanced` | Omit `open` for an always-visible group. Use `open: true` for an expanded disclosure and `open: false` for a closed one. |
| A constructor and a separate `control` | Set `type` to the control name, such as `"checkbox"`, `"text"`, `"number"`, `"range"` or `"tree"`. Keep constructors in Lit's `static properties`. |
| `disabledReason` | Pass the explanation directly as `disabled`. A boolean still works. |
| `dynamicOptions` or callbacks on drawer entries | Return plain entries from [`get options()`](../reference/options.md#dynamic-declarations) and dispatch `optionschange` when they change. |
| Element permissions | Use a checkbox or switch with `permission: true`. Keep the same positive grant attribute. |
| File formats in `convertFrom`, `convertTo` or the manifest | Use `static conversions` for [HTML elements](conversions.md). Use `type: "file"` and `accept` for imports and `type: "button"` returning a `File` for exports. |
| Separate layout hooks or `viewportRuntime` | Put the hooks on [`layoutController`](../reference/runtime.md#layout-widgets). Use `layout.viewport: "infinite"` for a widget-managed viewport. |
| `selectionStates` | Rename the instance getter to [`editorStates`](focus.md#style-editor-selection). Keep returning the same `ElementInternals.states`. |
| `ww-beforeprint` class | Move [print styles](printing.md) into `@media print`. Use the widget's own window for `beforeprint` and `afterprint`. |
| `hoverOutline` | Set `--ww-hover-outline: none` on `:host` to suppress the editor hover outline. |
| `iconWidget` matching the snippet's root element | Omit it for a single root. Keep an [explicit override](../reference/distribution.md#exports) to choose a different icon or supply one for multiple roots. |
| `widget-testable` and other [automatic badges](../reference/keywords.md#automatic-badges) | Omit keywords that WebWriter infers from package exports and declarations. Keep `webwriter-widget` for discovery. |
| `shared` | Set `data-scope` to `individual`, `group` or `all` on the widget. A data block can override that default. |
| `snapshot.dataType` or `snapshot.dataSlot` | Read `snapshot.dataBlock?.type` or `snapshot.dataBlock?.slot` when you need the author’s script metadata. |
| XML in `slot="data"` | Store [JSON](../reference/data.md). Convert existing responses when the document is migrated. |
| `data-scope="player"` | Keep private responses in [individual blocks](sharing.md#share-a-board-and-keep-a-private-hand). For enforced turns and hidden deals, use a [live referee](sharing.md#let-the-live-host-referee-a-game). |
| `slot="referee"` containing `{"players":2}` | Set `referee-players="2"` on the widget and keep its unique `id` and `static referee` method. |
| `ordering`, `spatial` or `distancemap` | Register the [optional renderer](../reference/aggregated-view.md#optional-renderers) from `@webwriter/widget/aggregate` and use `shape: "custom"`. |
| Standalone storage on the runtime | Import the [drawer and storage helpers](../reference/standalone.md) from `@webwriter/lit/standalone`. |
| `static offlineImports` | Bundle code with the widget and declare [offline assets](../reference/runtime.md#offline-assets) for extra files. |
