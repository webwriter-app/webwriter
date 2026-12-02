### Data block (`jsonData`)

<!-- library:lit -->
`jsonData` gives typed access to the widget's JSON [data block](data.md). Use it for what a reader enters or what a session shares.

Import `jsonData` from `@webwriter/lit/data`. `jsonData(this, options)` returns a controller with `get()`, `set(partial, {force}?)`, `flush()`, `unsaved`, and `invalid`. The module also exports `toDataURL`, `fromDataURL`, and `DATA_URL_LIMIT` for small files that the JSON holds as text.

| Option | Meaning |
|---|---|
| `defaults` | Required. The value for keys that the block does not have. It is never written to the block. |
| `validate` | Checks a snapshot from the block, merged over the defaults. |
| `save.debounce` | A burst of `set()` calls becomes one write after this many milliseconds. |
| `changed` | Called when a snapshot from outside changes the value, not for the echo of the widget's own write. |
| `block` | `"participant"` (default) or `"document"`. The kind of block that the first write creates. |
| `editing` | A function that tells edit mode. The default is the answer of the widget. |

The module dispatches `ww-dataerror` on the host with `detail: {error, text}`.

```ts
import {LitElementWw} from "@webwriter/lit"
import {jsonData} from "@webwriter/lit/data"
import {html} from "lit"

class WwTally extends LitElementWw {
  #data = jsonData<{count: number}>(this, {
    defaults: {count: 0},
    validate: ({count}) => Number.isInteger(count) && count >= 0,
  })

  #add() {
    this.#data.set({count: this.#data.get().count + 1})
  }

  render() {
    return html`<button @click=${this.#add}>Clicked ${this.#data.get().count} times</button>`
  }
}

customElements.define("ww-tally", WwTally)
```

A widget that stores participant data has a block like this in its authored HTML. The first write creates it when it is missing.

```html
<ww-tally>
  <script type="application/json" slot="data">{"count": 3}</script>
</ww-tally>
```

- `get()` returns the defaults, overlaid with the last valid snapshot of the block and with changes that are not written yet. It is the same object until the value changes. The widget renders again when the value changes, from inside or outside.
- `set(partial)` changes the value at once and writes once per task. A key set to `undefined` is removed. Inside an open undo transaction the write is immediate and belongs to that step. Otherwise the write is its own undo step.
- Pending changes are written when the widget leaves edit mode, when the page becomes hidden, and when the widget disconnects.
- A snapshot that is not a JSON object or that fails `validate` is ignored as a whole and reported with `ww-dataerror`. The value stays as it was. Writes are held back so that the widget does not replace data it did not understand. `set(partial, {force: true})` replaces the block.
- Keys that the widget does not know are kept and written back.
- A snapshot that arrives while a change waits to be written keeps the widget's value for the keys that it changed. Every other key takes the snapshot's value.
- A write waits while a managed scope is pending. Without the managed runtime the block stays local.
- A block that is already there is used as it is. A participant block has `slot="data"`, so the host keeps it per participant, per group, or for everyone with `sharedData: true` in the [editing configuration](editing-configuration.md). A document block has no slot and is saved with the document. The module warns in development when the block and `block` disagree.
- Keep files below `DATA_URL_LIMIT` (100 KB). The whole block is written again with every save.

<!-- /library -->
<!-- library:vanilla -->
The data block helper gives typed access to the widget's JSON [data block](data.md). `JsonDataCore` is in `@webwriter/widget/data` and needs a host with `widgetRuntime`, which `withWidgetRuntime` adds. The bindings are `useJsonData`, `useJsonData`, `jsonDataStore`, and `injectJsonData`.

`defaults` gives the value for keys that the block lacks. `get()` reads the value, `set(partial)` changes it, and the event `ww-dataerror` reports a snapshot that the helper could not use. See [Data block](lit.md#data-block-jsondata).

```js
import {withWidgetRuntime} from "@webwriter/widget"
import {JsonDataCore} from "@webwriter/widget/data"

class WwTally extends withWidgetRuntime(HTMLElement) {
  #data = new JsonDataCore(this, {
    defaults: {count: 0},
    validate: ({count}) => Number.isInteger(count) && count >= 0,
  })
  #unsubscribe

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `<button></button>`
    this.shadowRoot.querySelector("button").addEventListener("click", () => this.#data.set({count: this.#data.get().count + 1}))
  }

  connectedCallback() {
    super.connectedCallback()
    this.#data.connect()
    this.#unsubscribe = this.#data.subscribe(() => this.#render())
    this.#render()
  }

  disconnectedCallback() {
    this.#unsubscribe?.()
    this.#data.disconnect()
    super.disconnectedCallback()
  }

  #render() {
    this.shadowRoot.querySelector("button").textContent = `Clicked ${this.#data.get().count} times`
  }
}

customElements.define("ww-tally", WwTally)
```

<!-- /library -->
