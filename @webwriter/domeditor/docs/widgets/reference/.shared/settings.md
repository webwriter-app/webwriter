### Settings

<!-- library:lit -->
Settings turns a list of declarations into reflected attributes, entries of the Widget drawer, and bound form controls. Use it for widgets with several settings that the author or the reader changes.

Import `Settings` from `@webwriter/lit/settings`. It is a class mixin: `Settings(LitElementWw, declarations, options?)`. Each setting becomes a reflected reactive property and an entry of `options`. The property types follow the declarations. A `select` is a union of its choices. The mixin options are `entryTimeout` and `messages`. The instance has `settingsCore`, whose `set(name, value)` writes a setting as one undo step and whose `labelOf(name, choice?)` gives a label in the widget's language.

| Declaration field | Meaning |
|---|---|
| `type` | The [field type](options.md#option-declaration), default `"text"`. Settings support scalar fields and choice lists. Use `"duration"` for seconds and `"textarea"` for multiline text. |
| `default` | The value while the attribute is absent. It is never written to the document. |
| `label`, `description`, `placeholder` | Text for the drawer. Each may be a [function of the widget](#texts-from-the-widgets-catalog). |
| `min`, `max`, `step`, `steps` | Limits of a number. A value outside is moved to the nearest limit, or onto the nearest of `steps`. |
| `options`, `multiple` | Use `multiple` on a `select` for a list of values. A `tree` takes nested `children` and always stores a list of leaf values. |
| `unit`, `swatches` | Unit of a number and suggested colors. |
| `pattern`, `minlength`, `maxlength` | Limits of a text. The module refuses a text that does not fit. |
| `attribute` | The attribute. The default is the name in kebab case, with `no-` in front for a boolean that defaults to true. |
| `disabled` | Set `true` or give a localized explanation to disable a setting. The Settings helper also accepts a function that computes this value from the widget. |

To group the generated fields, return `{simulation: {label: "Simulation", controls: this.settingsCore.editorOptions()}}` from `get options()`. Include any fixed entries you still need in that map.

The module also reads `data-ww-setting="name"` on a form control and `data-ww-setting-label="name"` on an element. It fills `data-ww-setting-label` with the label while the template leaves the element empty. Use `"name=value"` for the label of one choice.

```ts
import {LitElementWw} from "@webwriter/lit"
import {Settings} from "@webwriter/lit/settings"
import {html} from "lit"

class WwSimulation extends Settings(LitElementWw, {
  population: {type: "number", default: 200, min: 10, max: 2000, step: 10, label: {_: "Population", de: "Bevölkerung"}},
  speed: {type: "range", default: 1, steps: [0.5, 1, 2], label: {_: "Speed"}},
  showChart: {type: "checkbox", default: true, label: {_: "Show chart"}},
  mode: {
    type: "select",
    default: "random",
    label: {_: "Movement"},
    options: [{value: "random", label: {_: "Random"}}, {value: "calm", label: {_: "Calm"}}],
    disabled: (widget: {population: number}) => widget.population < 20 && {_: "Needs at least 20 people"},
  },
}) {
  render() {
    return html`
      <p>${this.population} people, speed ${this.speed}, ${this.mode}</p>
      <label><span data-ww-setting-label="population"></span> <input type="number" data-ww-setting="population" /></label>
      <input type="range" data-ww-setting="speed" />
      <label><input type="checkbox" data-ww-setting="showChart" /> Chart</label>
      <select data-ww-setting="mode"></select>
    `
  }
}

customElements.define("ww-simulation", WwSimulation)
```

- A setting is an attribute of the widget. A boolean that defaults to true is stored by the attribute `no-show-chart` and is declared to the drawer with `inverted: true`.
- A list is stored as JSON in its attribute. The module never corrects an attribute that it reads. A value that does not fit gives the default.
- Assigning a property reflects the attribute at the next render. `settingsCore.set()` writes it as one undo step and returns false for a value that the setting refuses.
- A bound control shows the value, the limits, and the enabled state. The module sets `min`, `max`, `step`, `pattern`, `minlength`, `maxlength`, `list`, `aria-label`, and `aria-description` where the template has not. It fills an empty `<select>` with the declared choices. A slider over `steps` moves through their positions.
- Entry in a bound control is one undo step. The step ends at the `change` event, when the control loses focus, or after `entryTimeout` milliseconds (default 5000).
- A turned off setting disables its control and its drawer entry. Code can still write it.
- A bound control that sits inside an element with `data-ww-can` refuses input that a reader may not make. Add [Permissions](#permissions) to hide the control as well.
- A class field named like a setting shadows its property. The module warns in development.
- The `options` getter includes one entry per setting. Add fixed controls in a getter that returns `{...super.options, ...fixedControls}`.
- `static settings = {…}` on a class that extends `Settings(LitElementWw)` declares the same settings. TypeScript then needs a `declare` for every property.

#### Texts from the widget's catalog

`label`, `description`, and `placeholder` of a setting may be functions of the widget, also those of a choice. The module asks the function whenever it shows the text and gives the editor the answer. Type the parameter by what the function reads. Pass `drawer: true` to [`localizer`](#localization-localizer-widgetmsg) so that the editor reads the texts again when a catalog arrives.

```ts
import type {MsgFn} from "@lit/localize"
import {LitElementWw} from "@webwriter/lit"
import {localizer} from "@webwriter/lit/localize"
import {Settings} from "@webwriter/lit/settings"
import {html} from "lit"

class WwSpeedometer extends Settings(LitElementWw, {
  speed: {
    type: "number",
    default: 1,
    min: 0.5,
    max: 4,
    step: 0.5,
    label: (widget: {msg: MsgFn}) => widget.msg("Speed"),
    description: (widget: {msg: MsgFn}) => widget.msg("How fast the run advances."),
  },
  unit: {
    type: "select",
    default: "kmh",
    label: (widget: {msg: MsgFn}) => widget.msg("Unit"),
    options: [
      {value: "kmh", label: (widget: {msg: MsgFn}) => widget.msg("Kilometers per hour")},
      {value: "mph", label: (widget: {msg: MsgFn}) => widget.msg("Miles per hour")},
    ],
  },
}) {
  localize = localizer(this, {
    sourceLocale: "en",
    targetLocales: ["de"],
    load: locale => import(`./generated/${locale}.js`),
    drawer: true,
  })

  msg = this.localize.msg

  render() {
    return html`<output>${this.speed} ${this.unit}</output>`
  }
}

customElements.define("ww-speedometer", WwSpeedometer)
```

<!-- /library -->
<!-- library:vanilla -->
Settings turns declarations into reflected attributes, entries of the Widget drawer, and controls bound with `data-ww-setting="name"`. `SettingsCore` is in `@webwriter/widget/settings`; the bindings are `useSettings`, `useSettings`, `settingsStore` with `withSettings`, and `injectSettings`.

Each setting becomes a reflected attribute and an entry of the Widget drawer. A boolean that defaults to true uses a negative attribute such as `no-show-chart`. The example is in the **Modules** section of the library. See [Settings](lit.md#settings).

The `label`, `description`, and `placeholder` of a setting may be functions of the widget, and so may those of a choice of a `select`. The core asks the function whenever it shows the text, and `editorOptions()` gives the editor the answer. `labelOf(name, choice?)` returns the label in the widget's language. Use a function for a text that the widget keeps in its own catalog, and type its parameter by what it reads.

For other drawer entries, use a [declaration getter](options.md#dynamic-declarations). In a plain element, spread `editorOptions()` into the result to include each setting. The Settings helper evaluates its own labels before passing the options to the editor.

```js
import {SettingsCore} from "@webwriter/widget/settings"

// Settings can read the widget language when preparing a label.
const german = widget => widget.lang === "de"

class WwSpeedDial extends HTMLElement {
  static settings = {
    speed: {
      type: "number",
      default: 1,
      min: 0.5,
      max: 4,
      step: 0.5,
      label: widget => ({_: german(widget) ? "Tempo" : "Speed"}),
      description: widget => ({_: german(widget) ? "Wie schnell der Lauf fortschreitet." : "How fast the run advances."}),
    },
    unit: {
      type: "select",
      default: "kmh",
      label: widget => ({_: german(widget) ? "Einheit" : "Unit"}),
      options: [
        {value: "kmh", label: widget => ({_: german(widget) ? "Kilometer pro Stunde" : "Kilometers per hour"})},
        {value: "mph", label: widget => ({_: german(widget) ? "Meilen pro Stunde" : "Miles per hour"})},
      ],
    },
  }

  #settings = new SettingsCore(this)
  #unsubscribe

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <label><span data-ww-setting-label="speed"></span> <input type="number" data-ww-setting="speed"></label>
      <select data-ww-setting="unit"></select>
      <output></output>
    `
    this.#settings.defineProperties()
  }

  get options() {
    return {
      ...this.#settings.editorOptions(),
      caption: {type: "text", label: {_: german(this) ? "Beschriftung" : "Caption"}},
    }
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
    const unit = String(this.#settings.get("unit"))
    this.shadowRoot.querySelector("output").textContent = `${this.#settings.get("speed")} ${this.#settings.labelOf("unit", unit)}`
  }
}

customElements.define("ww-speed-dial", WwSpeedDial)
```

<!-- /library -->
