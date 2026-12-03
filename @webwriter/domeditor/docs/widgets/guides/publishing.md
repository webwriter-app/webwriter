# Publish a widget

Publication makes a widget available for installation in an authoring tool. The browser-ready custom element can also run on another site. An embedded widget can save reader results in the browser or at a configured endpoint.

![A widget package uploaded to a registry shelf](../../images/widgets/publishing.svg)

This field journal uses the same custom element tag in a document or on a host page. Switch the preview to **Reading** and write a note to update its data block. Use the standalone preview later in this guide to try saving across page loads.

<!-- live-example: Embedded field journal -->

```js vanilla
class FieldJournal extends HTMLElement {
  constructor() {
    super()
    const root = this.attachShadow({mode: "open"})
    root.innerHTML = `
      <style>:host([contenteditable]) textarea { display: none; }
        :host(:not([contenteditable])) p { display: none; }</style>
      <label>Field note <textarea></textarea></label>
      <p>Switch to Reading to write a note.</p>
    `
    root.querySelector("textarea").addEventListener("input", event => {
      if(this.isContentEditable) return
      const block = this.querySelector('script[slot="data"]')
      if(block) block.textContent = JSON.stringify({note: event.target.value}).replaceAll("<", "\\u003c")
    })
  }

  #observer = new MutationObserver(() => this.render())

  connectedCallback() {
    this.#observer.observe(this, {subtree: true, childList: true, characterData: true})
    this.render()
  }

  disconnectedCallback() { this.#observer.disconnect() }

  render() {
    const block = this.querySelector('script[slot="data"]')
    const field = this.shadowRoot.querySelector("textarea")
    try { field.value = JSON.parse(block?.textContent ?? "{}").note ?? "" }
    catch { field.value = "" }
  }
}

customElements.define("ww-field-journal", FieldJournal)
```

```html
<ww-field-journal id="garden-notes" standalone>
  <script type="application/json" slot="data">{"note":"Watch the first crocus open."}</script>
</ww-field-journal>
```

<!-- /live-example -->

## Package and publish

Before publication, load the widget from a local folder. Do the [widget checks](testing.md).

1. Set a [scoped package name](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/), a SemVer version, and the `webwriter-widget` keyword.
2. Export `./widgets/<tag-name>.js` or `./widgets/<tag-name>.*`. The script must define the same tag.
3. If the source requires compilation, run `npx @webwriter/build`.
4. Run [`npm pack --dry-run`](https://docs.npmjs.com/cli/v11/commands/npm-pack/).
5. Make sure that the package includes all scripts, styles, files, and configuration that the widget uses.
6. Declare the runtime dependencies in the package manifest.
7. Sign in to npm.
8. Run [`npm publish --access public`](https://docs.npmjs.com/cli/v11/commands/npm-publish/).

An origami viewer, for example, can export `./widgets/ww-origami-viewer.*` and include its fold diagrams in the package. Add a short `README.md`, a description, author information, and a license. After publication, find the widget in the authoring tool. Insert the widget into a new document.

For each update, increase the package version. Add a [migration](migrations.md) if the saved content must change. See the [package manifest reference](../reference/distribution.md) for the export format and discovery keywords.

### Document how to author a widget

Publish the custom elements manifest and point the `customElements` field at it. WebWriter uses this machine-readable description when the AI assistant looks up a package. Describe what each public element lets a learner do, its attributes and defaults, the content accepted by each slot, and any documented signals or data block schemas. Explain how attributes and data blocks are encoded in HTML. [Package manifest reference](../reference/distribution.md)

Export a complete HTML snippet for each supported activity type. Include the prompt, any required child elements, and a working answer key when the activity checks answers. For interactions that depend on several widgets, show their documented connection in one snippet. In the README, describe when an author should use each activity and any limitations the snippet cannot demonstrate. [Widget testing guide](testing.md)

### Add a widget icon

Place the SVG beside the widget source and export it as `./widgets/<tag>.icon.svg`. The editor matches the full widget tag and uses the image in the package dropdown and when identifying the widget in the document.

```json
{
  "exports": {
    "./widgets/ww-origami-viewer.*": {
      "source": "./src/widgets/ww-origami-viewer.ts",
      "default": "./dist/widgets/ww-origami-viewer.*"
    },
    "./widgets/ww-origami-viewer.icon.svg": "./src/widgets/ww-origami-viewer.icon.svg",
    "./icon": "./assets/package.svg"
  }
}
```

Export `./icon` for the top-level package button and as the package-wide fallback. A snippet can reuse a widget's icon by setting `iconWidget` to the full widget tag in its editing config. Before publishing, check that `npm pack --dry-run` lists the SVG files and that the package dropdown shows the icons after loading the local package. [Package manifest reference](../reference/distribution.md)

## Embed on another site

Load the widget's browser-ready module on the host page. Insert the custom element. In this example, a field journal stores a note in a JSON data block. The `WidgetDrawer` can save the note in the browser or send it to an HTTP endpoint. Give each embedded widget a stable, unique `id`. Browser storage uses this ID to find the result when the page loads again.

Bundle the widget's dependencies into browser-ready modules. If the module uses bare imports such as `@webwriter/lit`, define them in an [import map](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap). Load the import map before the widget. Use a fixed package version in the embed.

```html
<script type="module" src="./widgets/ww-field-journal.js"></script>
<ww-field-journal id="garden-notes" standalone>
  <script type="application/json" slot="data">{"note":"Watch the first crocus open."}</script>
</ww-field-journal>
```

The widget uses the data methods from `LitElementWw`. It registers the drawer in its scoped registry.

```js
import {LitElementWw, WidgetDrawer} from "@webwriter/lit"
import {html} from "lit"

class WwFieldJournal extends LitElementWw {
  static scopedElements = {"ww-widget-drawer": WidgetDrawer}
  static properties = {note: {state: true}}

  constructor() {
    super()
    this.note = ""
  }

  dataChanged(rawText) {
    try { this.note = JSON.parse(rawText || "{}").note || "" }
    catch { this.note = "" }
  }

  save(event) {
    if(!this.dataReady || this.editable) return
    const data = JSON.parse(this.data || "{}")
    this.data = JSON.stringify({...data, note: event.target.value})
  }

  render() {
    return html`
      <label for="note">Field note</label>
      <textarea id="note" .value=${this.note} @input=${this.save}></textarea>
      <ww-widget-drawer .widget=${this}></ww-widget-drawer>`
  }
}

customElements.define("ww-field-journal", WwFieldJournal)
```

Write a note in the standalone preview. Reload that page. Make sure that the browser restores the note.

[Open the standalone preview](../examples/preview.html?guide=publishing) · [View the example source](../examples/guide-publishing.js)

An empty `standalone` value selects browser storage. To use a remote destination, set `standalone` to the endpoint URL. When the reader changes destinations, the drawer restores the result for the new destination. The saved result stays in its original destination. See [standalone storage](../reference/standalone.md#http-endpoint) for the endpoint requirements.

Browser storage applies to the current browser profile. Use an authenticated server if the same reader needs access to results on different devices.
