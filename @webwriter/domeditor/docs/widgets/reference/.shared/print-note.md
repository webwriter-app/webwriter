### Print note

<!-- library:lit -->
The print note is a short text that appears on paper only, for a widget that has no print view of its own: the interactive content is not shown on paper, so the note tells the reader to open the document online, with the address of the document where it is known. The text is in the widget's language, in every language that the library ships.

Import `PrintNote` from `@webwriter/lit/print`. Create it in a private field. It has no required option.

```ts
import {LitElementWw} from "@webwriter/lit"
import {PrintNote} from "@webwriter/lit/print"

class WwSimulation extends LitElementWw {
  #note = new PrintNote(this)
  // render() has no print view.
}
```

- The note is a `<p data-ww-print-note>` in the shadow root. The module adds one at the end of the shadow root. If the template has an element with `data-ww-print-note`, the module fills that one, so the widget decides where the note goes. Fill the template element only through the module: it replaces the content.
- The note is hidden on screen. It is shown for `@media print` and while the host has the class `ww-beforeprint`. The widget can restyle it through `[data-ww-print-note]` and `[data-ww-print-address]`, the line with the address.
- The address is the `<link rel="canonical">` of the page, else the address of the page itself if it is a public `http` or `https` address (not `localhost`, `127.x.x.x`, `*.localhost`, or `*.test`), without its fragment. A document in the editor or from a file has no address, so the note has only the text. `documentAddress()` is exported for a widget that wants the same logic.
- `text` and `address` of the controller are reactive.
- The options are `address` (a string, a function that returns one, or `null` for no address), `messages` to replace the text, and `root`.

| Option | Meaning |
|---|---|
| `address` | The address to show. A function is asked on every render. `null` shows none. Default: `documentAddress()`. |
| `messages` | Replaces the text of the module: `{note: "…"}`. |

<!-- /library -->
<!-- library:vanilla -->
The print note is a short text that is shown on paper only, for a widget without a print view: it tells the reader to open the document online and shows the address of the document where it is known. `PrintNoteCore` is in `@webwriter/widget/print`; the bindings are `PrintNote`, `usePrintNote`, `usePrintNote`, `printNoteStore`, and `injectPrintNote`. See [Print note](lit.md#print-note).

The core has `text` and `address` in its snapshot. It adds `<p data-ww-print-note>` at the end of the shadow root, or fills the one that the template has, and removes it when the widget disconnects. The options are `address`, `messages`, and `root`. `documentAddress()` is exported with the core.

```js
import {PrintNoteCore} from "@webwriter/widget/print"

class WwSimulation extends HTMLElement {
  #note = new PrintNoteCore(this)

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `<slot></slot><p data-ww-print-note></p>`
  }

  connectedCallback() {
    this.#note.connect()
  }

  disconnectedCallback() {
    this.#note.disconnect()
  }
}

customElements.define("ww-simulation", WwSimulation)
```

<!-- /library -->
