# @webwriter/lit

> [!NPM]
>
> [View `@webwriter/lit` on npm](https://www.npmjs.com/package/@webwriter/lit)

`@webwriter/lit` supplies a Lit base class for widgets. It also supplies signal helpers and a standalone drawer for embedded widgets.

## `LitElementWw`

Import `LitElementWw` from `@webwriter/lit`. Call `super` when you override a [lifecycle callback](https://lit.dev/docs/components/lifecycle/).

| Member | Purpose |
|---|---|
| `editable` | Getter for `isContentEditable`. Updates when the widget or an ancestor changes editing mode. |
| `lang` | The reactive language. Without an explicit value, it uses the language from the nearest ancestor that sets it. |
| `static scopedElements` | Maps tag names to component classes. All instances of the same widget class share its native registry. |
| `registry` | The widget class's native `CustomElementRegistry`. |
| `static properties` | Lit [reactive property](https://lit.dev/docs/components/properties/) declarations. Declare option metadata separately. |
| `options` or `get options()` | The [options map](options.md) defines all drawer controls, groups and permissions. |
| `signals`, `effects` | [Publish and receive values](connections.md). Each signal entry holds its `signal` and optional metadata. Each effect supplies `connect(signal, lifetime)`. |
| `static conversions` | [Convert HTML](../guides/conversions.md) with `from` and `to` handlers grouped by tag. |
| `widgetRuntime` | The widget's public `WidgetRuntime` instance, with `getSnapshot()` and `subscribe(listener)` for language, data and editing state. |
| `localize` | Optional `{getLocale, setLocale}` connection from [`@lit/localize`](https://lit.dev/docs/localization/overview/). |
| `static dataType` | Default MIME type for an inert data block. The initial value is undefined. |
| `dataType` | Type of the current data block. It uses the class default when necessary. |
| `data` | Raw text of the direct scoped data block. Without a scoped block, it uses the first direct inert script child without `src` outside the reserved `data` and `solution` slots. The value is `null` when no block exists. A write uses `dataType` or `text/plain`. |
| `setData(type, value, attrs?)` | Creates a block or updates the current block. An update keeps the block's identity and attributes. The method rejects executable types, `src`, and unsafe closing script tags. It escapes `<` characters in JSON. |
| `dataReady` | Indicates that the current data scope accepts writes. |

Read `this.widgetRuntime.getSnapshot()` in `render()` for `dataReady`, `dataError`, `dataBlock` and `dataMode`. The mode is `individual`, `all`, `group` or `local`. Lit schedules updates for runtime changes. For side effects outside rendering, subscribe while connected and call the returned unsubscribe function on disconnect.

A write through `data` or `setData()` throws `InvalidStateError` while a managed scope is pending. After a validation error on a ready scope, the widget can try a corrected write.

For scoped data, use a [data block](data.md) with type `application/json` and `slot="data"`. Set `sharedData: true` in the editing configuration. The authoring tool supplies the scoped data connection. Outside the managed runtime, authored data stays local. The snapshot has `dataMode: "local"`.

Changing the data block through the DOM also updates the snapshot. A replacement block starts a new data connection. A write through a helper keeps the current block.

The base class uses [native scoped registry APIs](runtime.md#scoped-custom-element-registries) directly.

The widget keeps an explicit `lang=""` value. When it inherits a language, it reads the value from its ancestor. A change to the effective language updates the optional localization connection. If the update fails, the widget dispatches `localizationerror` with `{error}`.

## Options and actions in Lit

Declare Lit reactive properties in `static properties`. Set fields such as `reflect`, `state`, and `converter` there.

If an option has no `attribute`, the authoring tool uses the attribute name from the matching Lit property declaration. A property with `attribute: false` or `state: true` has no option attribute by default.

Put fields, groups and method buttons in [`options`](options.md). For changing declarations, use [`get options()` and `optionschange`](options.md#dynamic-declarations). In TypeScript, use `satisfies Options` to keep literal control types. Mark a checkbox or switch with `permission: true` to show it in the Edit toolbox. DOM changes from a button form one undo step.

## Conversions in Lit

Declare synchronous HTML conversions in `static conversions`. Keys are lowercase native tag names. For files, add [actions](options.md#action-declaration).

```ts
import {LitElementWw, type Conversions, type Options} from "@webwriter/lit"

class WwPackingList extends LitElementWw {
  static conversions = {
    ul: {from: "loadList", to: "toList"},
  } satisfies Conversions<WwPackingList>
  options = {
    importJson: {type: "file", label: "Import JSON", accept: ".json,application/json"},
    exportText: {type: "button", label: "Export text"},
  } satisfies Options

  loadList(fragment: DocumentFragment) { this.replaceChildren(fragment) }
  toList() { return this.querySelector(":scope > ul")?.cloneNode(true) as Element | null }

  async importJson([file]: File[]) {
    if(file.size > 1024 * 1024) throw new Error("The file is larger than 1 MiB.")
    const items: unknown = JSON.parse(await file.text())
    if(!Array.isArray(items) || items.length > 500 || !items.every(item => typeof item === "string")) {
      throw new Error("Expected an array of up to 500 strings.")
    }
    const list = this.ownerDocument.createElement("ul")
    for(const text of items) list.append(Object.assign(this.ownerDocument.createElement("li"), {textContent: text}))
    return () => this.replaceChildren(list)
  }

  exportText() {
    const items = this.querySelectorAll(":scope > ul > li")
    return new File([Array.from(items, item => item.textContent).join("\n")], "list.txt", {type: "text/plain"})
  }
}
```

Use `satisfies` to check tag names and handler types at the declaration. See the [conversion guide](../guides/conversions.md) for validation and [runtime reference](runtime.md#conversions) for the return values.

## Shoelace themes

If the widget uses Shoelace 2, import its components separately and include the shared stylesheet in the widget entry point.

```js
import "@webwriter/lit/shoelace.css"
```

The stylesheet supplies Shoelace's design tokens and follows the document's `color-scheme`. It includes a light fallback for browsers without `light-dark()`. Remove the direct import of Shoelace's `light.css` to avoid forcing the entire lesson into light mode. Use the [document theme properties](../guides/theming.md#document-theme-properties-and-fallback-values) for your own controls and surfaces.

## Modules

A module supplies one common widget behavior. Import each module from its own path. A widget bundles only the modules that it imports.

Most modules are Lit [reactive controllers](https://lit.dev/docs/composition/controllers/). Create the controller in a private field. Mark elements in the shadow template with `data-ww-*` attributes. Listen for the module's `ww-*` events. The module handles pointer, touch, and keyboard input. It also handles announcements and cleanup. The examples in this section are TypeScript.

| Module | Import path | Exports | Use it to |
|---|---|---|---|
| [Permissions](#permissions) | `@webwriter/lit/permissions` | `Permissions`, `widgetPermissions`, `can`, `isEditing` | Show a control or allow an interaction only when the author grants it. |
| [Settings](#settings) | `@webwriter/lit/settings` | `Settings` | Store a setting as an attribute and edit it in the Widget drawer or in a control. |
| [Shortcuts](#shortcuts) | `@webwriter/lit/shortcuts` | `Shortcuts` | Run an action from a key. |
| [Drag](#drag) | `@webwriter/lit/drag` | `Drag` | Reorder, move, copy, or link items by pointer, keyboard, or click. |
| [Viewport](#viewport) | `@webwriter/lit/viewport` | `Viewport` | Zoom and pan a window onto larger content. |
| [Help](#help) | `@webwriter/lit/help` | `Help` | Label the controls of the widget in an overlay. |
| [Scene](#scene) | `@webwriter/lit/scene`, `@webwriter/widget/scene` | `SceneController`, `sceneElements` | Select, move, resize, and connect the elements of a drawing. Export it as SVG or an image. Print it. |
| [Print note](#print-note) | `@webwriter/lit/print` | `PrintNote`, `documentAddress` | Tell the reader on paper to open the document online. |
| [Playback](#playback) | `@webwriter/lit/playback` | `Playback` | Run steps, a simulation, or media with play, pause, and seek controls. |
| [Data block](#data-block-jsondata) | `@webwriter/lit/data` | `jsonData` | Read and write a JSON [data block](data.md). |
| [Localization](#localization-localizer-widgetmsg) | `@webwriter/lit/localize` | `localizer`, `widgetMsg` | Show the widget's own text in the document language. |
| [Exercise](#exercise) | `@webwriter/lit/exercise` | `Exercise`, `withExercise`, `exerciseProperties`, `exerciseOptions`, `scoreOf`, `firstOrder`, `exerciseAggregate`, `obfuscated` | Build a question with a response, a solution, feedback, and form submission. |
| [Helpers](#helpers-transaction-and-whilevisible) | `@webwriter/widget/transaction`, `@webwriter/widget/visible` | `transaction`, `whileVisible` | Group a change into one undo step. Run a frame loop only while the widget is on screen. |

These rules apply to every module.

- A module option named `can` is a function. The module calls it before and during an interaction. The module cancels the interaction when the function returns false.
- A module that changes the document wraps the change and the next render in one [undo transaction](runtime.md#undo-transactions). A module with the option `rendered` waits for the render that it supplies. The binding sets it to the host's `updateComplete`.
- A module writes to the widget's shadow DOM. It writes to the host or to authored children only where its section says so. It removes its listeners, observers, timers, and adopted styles when the widget disconnects.
- Modules show and speak their own text in the widget's language. Each language loads on first use. Pass `messages` to a module to replace a text.
- Do not store a controller in a public member named `options`, `data`, or `localize`. The editor reads these members as declarations. Use a private field such as `#settings`. The widget warns in development when it finds a controller there.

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
## Signals

The `@webwriter/lit` package re-exports [Lit Signals](https://lit.dev/docs/data/signals/). Its exports include `SignalWatcher`, `signal`, `computed`, `watch`, and a version of `html` that reads signals.

When you build widgets separately, use compatible dependency versions. Use `@webwriter/build --shared-dependencies` so the widgets use one polyfill instance. With a different bundler, keep `@webwriter/lit`, Lit Signals, and the polyfill external.

The [runtime signal interface](connections.md) describes effect declarations and connection syntax. The example clears its source when the connection aborts.

For the [value shapes](connections.md#value-shapes), `@webwriter/lit` re-exports the types `SignalShape`, `SignalShapes`, `SignalValue`, `SignalDeclaration`, `EffectDeclaration`, `ReadableSignal`, `Table` and `Series`, and the guards `isNumber`, `isString`, `isBoolean`, `isSeries`, `isTable`, `hasShape` and `effectAccepts`.

Declare `signals` and `effects` on each instance. For a history chart, `signals = {history: {signal: this.#history, shape: "series", label: "Loss history"}}` gives the editor both the output and its description. Keep `this.#history` stable when the data changes. An effect with `accepts: ["series"]` lists and connects only to series outputs.

A widget that does not use Lit imports `signal`, `computed` and `watchSignal` from `@webwriter/widget/signals`. They use the implementation of `@webwriter/lit`, so both kinds of widget in one document share it. The [Make data reactive guide](../guides/reactivity.md#publish-without-lit) shows an example.

`LitElementWw` tracks the signals that `render()` reads with `.get()`. A change to one of these signals starts an update. The display uses these updates to format the converter's Fahrenheit output. To update one binding, pass the signal to the `html` template.

```html
<ww-temperature-sensor id="sensor"></ww-temperature-sensor>
<ww-fahrenheit-converter id="converter" effect="#sensor[celsius]"></ww-fahrenheit-converter>
<ww-temperature-display effect="#converter[fahrenheit]"></ww-temperature-display>
```

```js
import {LitElementWw, computed, html, signal} from "@webwriter/lit"

class WwTemperatureSensor extends HTMLElement {
  #temperature = signal(20)
  signals = {celsius: {shape: "number", signal: computed(() => this.#temperature.get())}}

  set celsius(value) {
    this.#temperature.set(value)
  }
}

class WwFahrenheitConverter extends HTMLElement {
  #input = signal(null)
  signals = {
    fahrenheit: {
      label: "Fahrenheit",
      signal: computed(() => {
        const celsius = this.#input.get()?.get()
        return celsius == null ? null : celsius * 1.8 + 32
      }),
    },
  }

  effects = {
    effect: {
      label: {en: "Temperature sensor"},
      connect(source, lifetime) {
        this.#input.set(source)
        lifetime.addEventListener("abort", () => this.#input.set(null), {once: true})
      }
    }
  }
}

class WwTemperatureDisplay extends LitElementWw {
  #input = signal(null)

  render() {
    const value = this.#input.get()?.get()
    return html`<output>${value == null ? "—" : `${value} °F`}</output>`
  }

  effects = {
    effect: {
      label: {en: "Temperature reading"},
      connect(source, lifetime) {
        this.#input.set(source)
        lifetime.addEventListener("abort", () => this.#input.set(null), {once: true})
      }
    }
  }
}

customElements.define("ww-temperature-sensor", WwTemperatureSensor)
customElements.define("ww-fahrenheit-converter", WwFahrenheitConverter)
customElements.define("ww-temperature-display", WwTemperatureDisplay)
```

Use computed signals for values that depend on other signals. A watcher that writes to a source can cause a feedback loop outside the declared connections.

## Standalone widget drawer

Render `WidgetDrawer` in an embedded widget to show settings, file operations, and result storage. Set `standalone` on the widget host. Register the drawer in the widget's scoped registry. Pass the widget instance to the drawer.

```js
import {LitElementWw} from "@webwriter/lit"
import {WidgetDrawer} from "@webwriter/lit/standalone"
import {html} from "lit"

class WwQuiz extends LitElementWw {
  static scopedElements = {"ww-widget-drawer": WidgetDrawer}

  render() {
    return html`
      <slot></slot>
      <!-- Render the quiz here. -->
      <ww-widget-drawer .widget=${this}></ww-widget-drawer>
    `
  }
}
```

The drawer appears when the widget has `standalone` and has controls to show. The optional drawer reads the attribute directly. Import its storage adapters from `@webwriter/lit/standalone`. WebWriter supplies the drawer for widgets in its documents.

### Settings and actions

Use the same [options map](options.md) for the standalone drawer. The drawer uses the standard validation, groups, and action confirmation. When dynamic declarations change, dispatch `optionschange` from the widget. Reference options list matching, defined custom elements with unique IDs. These elements come from the widget's document or shadow root.

For [file actions](../guides/conversions.md#add-file-actions), the drawer passes a `File[]` to a method with file input, runs a prepared edit when the widget is unchanged, and downloads a returned `File`. The authoring tool handles conversions between native HTML and widgets.

### Saving results

Supply an inert data block as a direct child. Wait until `dataReady` is true. Write through `data` or `setData()`. The drawer restores the result for the current destination before it saves updates. [Standalone storage](standalone.md) describes browser storage, endpoints, and save notifications.

### Custom storage

For a different authentication method, pass a `storageFor(destination, key)` function to `WidgetDrawer`. For an HTTP destination, return an `HttpWidgetResultStorage` that uses your authenticated fetch function. Keep credentials in the host's authentication flow. The [HTTP endpoint interface](standalone.md#http-endpoint) describes the requests and responses.
