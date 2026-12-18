# Signals and effects

Widgets can publish signals. Other widgets can read these signals and respond to changes.

## Source protocol

Each entry in `widget.signals` pairs a read-only `signal` with its metadata. For example, `widget.signals.temperature.signal.get()` reads the current temperature. A signal is any object with a `get()` method and no `set()` method. Keep these signal instances stable. A signal from [Signals](https://lit.dev/docs/data/signals/) lets receivers follow changes. `@webwriter/widget/signals` exports `signal`, `computed` and `watchSignal` for widgets that do not use Lit. `@webwriter/lit` re-exports `signal` and `computed`.

A signal reflects the widget's current state. A value that the document does not store, such as a history since the page loaded, says so in its declaration's `description`.

## Signal declarations

Declare `signals` as an instance field or getter. Keep each `signal` stable and include its shape, label and description where useful.

```js
import {computed, signal} from "@webwriter/widget/signals"

class TemperatureSensor extends HTMLElement {
  #temperature = signal(20)
  signals = {
    temperature: {
      signal: computed(() => this.#temperature.get()),
      shape: "number",
      label: "Temperature (°C)",
    },
  }
}
```

| Field | Type | Purpose |
|---|---|---|
| `signal` | Read-only signal | Required. Its `get()` returns the current value. |
| `shape` | string | The shape of the value. It is one of the [standard shapes](#value-shapes) or a name of your own. |
| `label` | Localized text | The name that the Widget drawer shows in the list of sources. |
| `description` | Localized text | What the value is. Say here whether it survives a reload. |

A signal without a declared shape stays available to every effect that does not list `accepts`.

## Effect declarations

Declare one entry in the instance field or getter `effects` for each supported lowercase effect attribute. Each entry needs a `connect(signal, lifetime)` callback. It can also have a localized `label` and `description`, and `accepts`, a list of shapes. The authoring tool calls `connect` with the receiving widget as `this` and the source’s `signal` as the first argument. The `lifetime` argument is an [`AbortSignal`](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal). Clear the source when the signal aborts.

When `accepts` is present and not empty, the Widget drawer lists only sources whose declared `shape` is in the list. A link to another signal stays in the HTML and the authoring tool does not connect it. An effect without `accepts` accepts every signal.

## Value shapes

| Shape | Value |
|---|---|
| `number` | A finite number. |
| `string` | A string. |
| `boolean` | `true` or `false`. |
| `series` | An array of finite numbers. |
| `table` | `{columns: string[], rows: (string \| number \| null)[][]}`. Rows can be shorter or longer than `columns`. |

`@webwriter/widget` exports the types `SignalShape`, `SignalShapes`, `SignalValue`, `SignalDeclaration`, `EffectDeclaration`, `ReadableSignal`, `Table` and `Series`, and the functions `isNumber`, `isString`, `isBoolean`, `isSeries`, `isTable`, `hasShape(shape, value)` and `effectAccepts(effect, shape)`. `@webwriter/lit` and the other helper libraries re-export them. The guards check a value at run time. Use one before a widget uses a value that came through an effect without `accepts`.

## Links

An effect attribute uses CSS selector syntax, such as `#sensor[celsius]`. The ID identifies one source widget in the document. The name in brackets identifies a public signal in `source.signals`.

The authoring tool keeps unresolved or circular links in the HTML. The authoring tool connects these links when the connections become valid.

The [Make data reactive guide](../guides/reactivity.md) includes a working example, rules for names, missing sources and circular connections, and how to test an effect. [Lit signals](lit.md#signals) describes the Lit interface and the shared dependency requirements.
