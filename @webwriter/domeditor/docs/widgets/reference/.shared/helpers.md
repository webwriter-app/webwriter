### Helpers (`transaction` and `whileVisible`)

<!-- library:lit -->
Two small functions of `@webwriter/widget` serve widgets that use no module for the task.

`transaction(host, change)` from `@webwriter/widget/transaction` runs `change` as one [undo step](runtime.md#undo-transactions). It dispatches a bubbling, composed `ww-transaction` event on the host. The helper aborts `event.detail.signal` when the callback returns, throws or finishes an asynchronous operation. Nested calls on the same host share the step.

`whileVisible(host, step, options?)` from `@webwriter/widget/visible` calls `step(dt)` once per animation frame, with the seconds since the last frame. It returns `{running, stop()}`. `options.maxDelta` cuts the longest frame, in seconds. The default is 0.1.

```ts
import {LitElementWw} from "@webwriter/lit"
import {transaction} from "@webwriter/widget/transaction"
import {whileVisible, type VisibleLoop} from "@webwriter/widget/visible"
import {html} from "lit"

const COLORS = ["#2563eb", "#16a34a", "#dc2626"]

class WwPulse extends LitElementWw {
  static properties = {
    color: {type: String, reflect: true},
  }

  declare color: string

  #loop: VisibleLoop | undefined
  #phase = 0

  constructor() {
    super()
    this.color = COLORS[0]
  }

  connectedCallback() {
    super.connectedCallback()
    this.#loop = whileVisible(this, dt => {
      this.#phase += dt
      const dot = this.renderRoot.querySelector<HTMLElement>(".dot")
      if (dot) dot.style.opacity = String(0.5 + 0.5 * Math.sin(this.#phase * 4))
    })
  }

  disconnectedCallback() {
    this.#loop?.stop()
    super.disconnectedCallback()
  }

  #recolor() {
    const next = COLORS[(COLORS.indexOf(this.color) + 1) % COLORS.length]
    // The reflected attribute is written at the render, so the undo step lasts until then.
    transaction(this, async () => {
      this.color = next
      await this.updateComplete
    })
  }

  render() {
    return html`
      <span class="dot" style="color: ${this.color}">●</span>
      <button @click=${this.#recolor}>Change color</button>
    `
  }
}

customElements.define("ww-pulse", WwPulse)
```

- Use `transaction` for a change that no module makes. Lit writes a reflected attribute at the render, so wait for `this.updateComplete` inside the transaction as in the example.
- Nested calls for the same host send only the outermost pair. A host that leaves the document ends its transaction at once. A host that is moved within the same task stays open.
- `whileVisible` waits while the host is off screen, removed from the document, or in a hidden tab, and goes on by itself when that ends. The first frame after a pause reports no time, so nothing jumps.
- Start the loop when the run starts and stop it when the run pauses or the widget disconnects. A stopped loop cannot be restarted. Call `whileVisible` again.
- A host with `display: contents` has no box to observe and counts as on screen. A host with `content-visibility: auto` also pauses while the browser skips its content.

<!-- /library -->
<!-- library:vanilla -->
`transaction(host, change)` from `@webwriter/widget/transaction` runs `change` as one [undo step](runtime.md#undo-transactions). It dispatches a bubbling, composed `ww-transaction` event on the host. The helper aborts `event.detail.signal` when the callback returns, throws or finishes an asynchronous operation. Nested calls on the same host share the step.

```js
import {transaction} from "@webwriter/widget/transaction"
import {whileVisible} from "@webwriter/widget/visible"

const COLORS = ["#2563eb", "#16a34a", "#dc2626"]

class WwPulse extends HTMLElement {
  #loop
  #phase = 0

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `<span>●</span><button>Change color</button>`
    this.shadowRoot.querySelector("button").addEventListener("click", () => this.#recolor())
  }

  connectedCallback() {
    this.#loop = whileVisible(this, dt => {
      this.#phase += dt
      this.shadowRoot.querySelector("span").style.opacity = String(0.5 + 0.5 * Math.sin(this.#phase * 4))
    })
  }

  disconnectedCallback() {
    this.#loop?.stop()
  }

  #recolor() {
    const next = COLORS[(COLORS.indexOf(this.getAttribute("color")) + 1) % COLORS.length]
    transaction(this, () => this.setAttribute("color", next))
  }
}

customElements.define("ww-pulse", WwPulse)
```
<!-- /library -->
