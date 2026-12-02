### Help

<!-- library:lit -->
Help shows an overlay with one label for each marked control. Use it for a toolbar or a tool with controls that a reader may not recognize.

Import `Help` from `@webwriter/lit/help`. The controller has `open`, `form`, `toggle(force?)`, and `close()`. `form` is `"labels"`, or `"list"` when the widget is too small for labels, and null while the overlay is closed. The options are `anchor` and `messages`. `anchor` selects CSS anchor positioning for the labels. The default is whether the browser supports it.

| Declaration | Meaning |
|---|---|
| `data-ww-help="text"` | On a control or region. The label text. Write it in the widget's language. |
| `data-ww-help-toggle` | On the button that opens and closes the overlay. |
| `data-ww-help-order="n"` | On a marked element. Elements with a number come first, in ascending order, then the others in template order. |
| `data-ww-help-side="top\|bottom\|left\|right"` | On a marked element. The side where the label is tried first. |

```ts
import {LitElementWw} from "@webwriter/lit"
import {Help} from "@webwriter/lit/help"
import {html} from "lit"

class WwToolbar extends LitElementWw {
  #help = new Help(this)

  render() {
    return html`
      <button data-ww-help="Add a node" data-ww-help-order="1">Add</button>
      <button data-ww-help="Remove the selected node" data-ww-help-order="2">Remove</button>
      <div tabindex="0" data-ww-help="The diagram. Use the arrow keys to move the selection."><slot></slot></div>
      <button data-ww-help-toggle aria-label="Help">?</button>
      ${this.#help.open ? html`<small>Press Escape to close the help.</small>` : null}
    `
  }
}

customElements.define("ww-toolbar", WwToolbar)
```

- The overlay shows a label for each marked element that is rendered, visible, and inside the widget. An element with empty text gets none.
- The module appends the overlay to the widget's shadow root, builds it from the live template, and keeps nothing of it between layouts. It exists only while the overlay is open. Its style sheet makes the host a positioning context with `position: relative`.
- While the overlay is open, `aria-describedby` on each element points to its label. For a custom element the same label also describes the control inside its open shadow tree. The module also sets `aria-pressed` on the toggle. These are the only writes to the template.
- While the overlay is open, the module compares the rectangles of the marked elements once per animation frame and lays the labels out again when one moved.
- Escape closes the overlay from anywhere on the page. A click on the overlay closes it. Focus returns to the toggle unless the reader has moved it elsewhere.

<!-- /library -->
<!-- library:vanilla -->
Help shows an overlay with one label for each marked control. `HelpCore` is in `@webwriter/widget/help`; the bindings are `useHelp`, `useHelp`, `helpStore`, and `injectHelp`.

Mark a control with `data-ww-help="text"` and the button that opens the overlay with `data-ww-help-toggle`. See [Help](lit.md#help).

```js
import {HelpCore} from "@webwriter/widget/help"

class WwToolbar extends HTMLElement {
  #help = new HelpCore(this)

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <button data-ww-help="Add a node" data-ww-help-order="1">Add</button>
      <button data-ww-help="Remove the selected node" data-ww-help-order="2">Remove</button>
      <div tabindex="0" data-ww-help="The diagram"><slot></slot></div>
      <button data-ww-help-toggle aria-label="Help">?</button>
    `
  }

  connectedCallback() {
    this.#help.connect()
    this.#help.refresh()
  }

  disconnectedCallback() {
    this.#help.disconnect()
  }
}

customElements.define("ww-toolbar", WwToolbar)
```

<!-- /library -->
