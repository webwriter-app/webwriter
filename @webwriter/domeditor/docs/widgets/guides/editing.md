# Support editing

Give authors controls for editing content and [configure the Widget drawer](#configure-the-drawer) for settings, buttons and permissions. In read mode, show the controls readers need to use the widget.

![Pencil editing interface beside reader controls](../../images/widgets/editing.svg)

## Switch between editing and reading

Edit the heading in the preview. Switch to **Reading** to use **Show note**.

<!-- live-example: Edit mode -->

```js vanilla
class EditNote extends HTMLElement {
  static observedAttributes = ["contenteditable"]

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <slot></slot>
      <p id="hint"></p>
      <button id="toggle" type="button">Show note</button>
      <p id="note" hidden>Meet at the north gate.</p>`
    this.shadowRoot.querySelector("#toggle").addEventListener("click", () => {
      const note = this.shadowRoot.querySelector("#note")
      note.hidden = !note.hidden
    })
  }

  connectedCallback() {
    this.renderMode()
  }

  attributeChangedCallback() {
    this.renderMode()
  }

  renderMode() {
    const editing = this.isContentEditable
    this.shadowRoot.querySelector("#hint").textContent = editing ? "Edit the heading in the document." : ""
    this.shadowRoot.querySelector("#toggle").hidden = editing
  }
}

customElements.define("ww-edit-note", EditNote)
```

```html
<ww-edit-note contenteditable="">
  <p>Field trip meeting point</p>
</ww-edit-note>
```

<!-- /live-example -->

<!-- library:vanilla -->
Use [`this.isContentEditable`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/isContentEditable) to identify the mode.

```css
/* In the widget's shadow styles */
:host([contenteditable]) .user-controls { display: none; }
:host(:not([contenteditable])) .author-hint { display: none; }
```

These selectors check for the presence of the [`contenteditable`](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/contenteditable) attribute. If the widget accepts `contenteditable="false"`, use `isContentEditable` in the script to check the mode.

Observe `contenteditable` if a change of mode requires a script update.

<!-- /library -->
<!-- library:lit -->
Use `this.editable` in your `LitElementWw` template and input handlers. The base class requests an update when the edit mode changes on the widget or an ancestor.

```js
toggleCoordinates() {
  if(this.editable) return
  this.showCoordinates = !this.showCoordinates
}

render() {
  return html`
    <slot></slot>
    <button ?hidden=${this.editable} @click=${this.toggleCoordinates}>
      ${this.showCoordinates ? "Hide coordinates" : "Show coordinates"}
    </button>
    <p ?hidden=${this.editable || !this.showCoordinates}>${this.coordinates}</p>
    <p ?hidden=${!this.editable}>Set the location, then use Preview.</p>`
}
```

Import `html` from `lit`. Declare `showCoordinates` as [local reactive state](https://lit.dev/docs/components/properties/#internal-reactive-state).
<!-- /library -->

Keep the widget controls in the [shadow DOM](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM). Test both modes in **Preview**. Save and reopen the document to check that the widget shows the saved content.

## Choose controls for readers

Keep the question and its answer controls visible. Put an optional hint in [`<details>`](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/details). In a list of hints, give the disclosures the same `name` if opening one should close the others. Keep the open state in the shadow root unless the author chooses a saved default.

```html
<label class="choice"><input type="checkbox" value="map"> Map</label>
<details>
  <summary>Hint</summary>
  <p>What would help you find the meeting point?</p>
</details>
```

Clicking the label toggles the checkbox. On `change`, save the choice in the [response data](sharing.md). Restore `input.checked` when the data changes. CSS can follow the control directly, so the widget needs no second copy of the selection in a class.

```css
.choice:has(input:checked) { font-weight: bold; }
.choice:focus-within { outline: 2px solid currentColor; outline-offset: .2em; }
```

### Open a dialog with `commandfor`

Use a [modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) for a task that needs the reader's full attention. Put its button and target in the same shadow root. Each instance can then use the same local IDs.

```html
<button type="button" commandfor="sheet" command="show-modal">Review answers</button>
<dialog id="sheet" aria-labelledby="heading">
  <h2 id="heading">Review answers</h2>
  <slot name="review"></slot>
  <form method="dialog"><button autofocus>Back to the question</button></form>
</dialog>
```

The [button command](https://developer.mozilla.org/en-US/docs/Web/API/Invoker_Commands_API) opens the dialog. For browsers without `commandForElement` on `HTMLButtonElement.prototype`, connect the button to `dialog.showModal()` in a click listener, or dynamically load a bundled commands polyfill only in those browsers. Use one opening mechanism at a time.

Give the first useful control focus and include a visible way to close the dialog. Let Escape and platform dismissal work. If an equation editor has unsaved changes, handle `cancel` to ask before discarding them. On `close`, check that focus returns to the opener or a suitable next control.

For a small hint that leaves the lesson interactive, use a [popover](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API/Using) with `<button type="button" popovertarget="hint">Hint</button>` and `<p id="hint" popover>…</p>`. Use `<details>` where popovers are unavailable. Keep actions that authors need in the Widget drawer, such as **Chart settings**, in `options`.

## Configure the drawer

Use one `options` map to give authors controls for settings, buttons and permissions. The editor saves changes to the widget's HTML and lets authors undo them.

![A tempo field and a reset button together in a Playback group](../../images/widgets/options.svg)

### Add a setting and a button

This metronome stores the tempo in an attribute. Its getter supplies a default when that attribute is absent. The key `resetTempo` names the method the editor calls.

```js
const tempoControls = {
  tempo: {type: "number", label: "Tempo", unit: "BPM", min: 40, max: 240, step: 1},
  resetTempo: {type: "button", label: "Reset tempo"},
}

class Metronome extends HTMLElement {
  get options() { return tempoControls }

  get tempo() { return Number(this.getAttribute("tempo") ?? 120) }

  resetTempo() { this.removeAttribute("tempo") }
}
customElements.define("ww-metronome", Metronome)
```

Observe `tempo` to refresh the metronome when an edit, undo or collaborator changes it. The [state guide](state.md) includes a working metronome.

### Group related controls

Replace the `options` getter with this field. The order of the entries is the order in the drawer. Each control still names a property or method on the widget.

```js
options = {
  playback: {
    label: "Playback",
    open: true,
    controls: {
      tempo: {type: "range", min: 40, max: 240, step: 1, unit: "BPM"},
      resetTempo: {type: "button", label: "Reset tempo"},
    },
  },
  allowSound: {type: "checkbox", attribute: "allow-sound", permission: true},
}
```

The author can collapse **Playback**. Omit `open` to keep it visible, or set `open: false` to start closed. **Allow sound** appears under permissions in the Edit toolbox. In the widget, check `this.hasAttribute("allow-sound")` before offering audio to a reader.

[Try the standalone metronome](../examples/preview.html?guide=state). Open **Widget settings**, drag the tempo slider and press **Reset tempo**. Collapse **Playback** to hide both controls together. See the [complete Lit example](../examples/guide-state.js).

### Explain when a button is unavailable

Use an instance getter to compute the map. Spread the fixed entries you want to keep. This example extends the first metronome, where the reset button is at the top level.

```js
class PracticeMetronome extends Metronome {
  get options() {
    return {
      ...super.options,
      resetTempo: {
        ...super.options.resetTempo,
        disabled: this.playing && "Stop playback before resetting the tempo.",
      },
    }
  }

  setPlaying(playing) {
    this.playing = playing
    this.dispatchEvent(new Event("optionschange", {bubbles: true, composed: true}))
  }
}
```

Use [file controls](conversions.md#add-file-actions) to import content. The [options reference](../reference/options.md) lists every control and the checks applied to a write.
