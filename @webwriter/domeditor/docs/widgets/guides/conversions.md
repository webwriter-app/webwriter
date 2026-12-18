# Convert & import/export

A widget can convert HTML content to an interactive element. It can also convert its content to native HTML. The widget can import and export files in the formats it declares.

![A widget exchanges content with a native HTML list and with files](../../images/widgets/conversions.svg)

<!-- live-example: Convert a list -->

```js vanilla
class PackingChecklist extends HTMLElement {
  static conversions = {ul: {from: "loadList", to: "toList"}}
  options = {
    importJson: {type: "file", label: "Import JSON", accept: ".json,application/json"},
    exportText: {type: "button", label: "Export text"},
  }

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <slot></slot>
      <label>Import a JSON list <input type="file" accept=".json,application/json"></label>
      <button type="button">Preview exported list</button>
      <button type="button">Preview text file</button>
      <pre role="status"></pre>`
    const root = this.shadowRoot
    const result = root.querySelector("pre")
    const [listButton, textButton] = root.querySelectorAll("button")
    listButton.addEventListener("click", () => { result.textContent = this.toList()?.outerHTML ?? "" })
    textButton.addEventListener("click", async () => { result.textContent = await this.exportText().text() })
    root.querySelector("input").addEventListener("change", async event => {
      const file = event.target.files[0]
      if(!file) return
      try {
        const apply = await this.importJson([file])
        apply()
        result.textContent = "List imported."
      }
      catch(error) { result.textContent = error.message }
    })
  }

  loadList(fragment) {
    this.replaceChildren(fragment)
  }

  toList() {
    return this.querySelector(":scope > ul")?.cloneNode(true) ?? null
  }

  async importJson([file]) {
    if(file.size > 1024 * 1024) throw new Error("The file is larger than 1 MiB.")
    const values = JSON.parse(await file.text())
    if(!Array.isArray(values) || !values.every(value => typeof value === "string")) {
      throw new Error("Expected a JSON array of strings.")
    }
    const list = document.createElement("ul")
    for(const value of values) {
      const item = document.createElement("li")
      item.textContent = value
      list.append(item)
    }
    return () => this.loadList(list)
  }

  exportText() {
    const items = this.querySelectorAll(":scope > ul > li")
    return new File([Array.from(items, item => item.textContent).join("\n")],
      "packing-list.txt", {type: "text/plain"})
  }
}

customElements.define("ww-packing-checklist", PackingChecklist)
```

```html
<ww-packing-checklist>
  <ul><li>Water bottle</li><li>Notebook</li></ul>
</ww-packing-checklist>
```

<!-- /live-example -->

Use `static conversions` to replace elements in the document. Use [actions](../reference/options.md#action-declaration) to import or export files on an existing widget.

The authoring tool shows available conversions for the selected element. Authors can open the Widget drawer or select the element name and chevron in the toolbox to find them. A dotted underline in the Packages drawer identifies an installed widget that can accept the selected element.

## Convert between a native list and a packing checklist

The packing checklist keeps a native list in its light DOM. Declare both directions under `ul` so the authoring tool can discover them without creating a widget. The `from` handler receives a fragment containing a detached copy of the selected list. The `to` handler returns a detached copy of the widget's list. Authors can undo either replacement in one step.

```js
class PackingChecklist extends HTMLElement {
  static conversions = {ul: {from: "loadList", to: "toList"}}

  loadList(fragment) {
    this.replaceChildren(fragment)
  }

  toList() {
    return this.querySelector(":scope > ul")?.cloneNode(true) ?? null
  }
}

customElements.define("ww-packing-checklist", PackingChecklist)
```

Omit a direction the widget never supports. If a particular list is unsuitable, return `false` from `loadList`. Here `toList` returns `null` when the widget has no list to export.

Declare `"content": "ul"` in the [editing configuration](../reference/editing-configuration.md) to let authors edit the list in place. To export adjacent elements, return a [`DocumentFragment`](https://developer.mozilla.org/en-US/docs/Web/API/DocumentFragment) with elements of the declared tag. A timeline, for example, can return `details` elements.

## Add file actions

Add an `options` field to the checklist instance, or use `get options()` if the controls change. The drawer uses each action name to find its method. File inputs always pass an array, even for one file.

```js
options = {
  importJson: {type: "file", label: "Import JSON", accept: ".json,application/json"},
  exportText: {type: "button", label: "Export text"},
}

async importJson([file]) {
  if(file.size > 1024 * 1024) throw new Error("The file is larger than 1 MiB.")
  const values = JSON.parse(await file.text())
  if(!Array.isArray(values) || values.length > 500 || !values.every(value => typeof value === "string")) {
    throw new Error("Expected a JSON array of up to 500 strings.")
  }
  const list = this.ownerDocument.createElement("ul")
  for(const value of values) {
    const item = this.ownerDocument.createElement("li")
    item.textContent = value
    list.append(item)
  }
  return () => this.replaceChildren(list)
}

exportText() {
  const items = this.querySelectorAll(":scope > ul > li")
  const text = Array.from(items, item => item.textContent).join("\n")
  return new File([text], "packing-list.txt", {type: "text/plain"})
}
```

For example, `packing-list.json` can contain `["Water bottle", "Notebook", "Rain jacket"]`. The method prepares a list without editing the widget. The editor runs the returned function if the widget is still available and unchanged. Authors can undo the import in one step.

List accepted extensions and media types together in the file option's `accept` field. A filename such as `packing-list.json` can match `.json` even if the browser supplies no media type. Set `multiple: true` for more than one file. An export method can return a `File` directly or through a promise. The host downloads the file using its `name`.

The [runtime reference](../reference/runtime.md#conversions) lists return values for HTML conversions. The [action reference](../reference/options.md#action-declaration) covers confirmation, file inputs and undo.

## Validation of imported files

The authoring tool checks the extension or media type of the chosen file against `accept` when it is present. It cannot know what the file contains. Your import handler decides whether the content is usable. The tool treats every file as untrusted input.

An import handler should perform these checks.

1. Check `file.size` before you read the file. Reject a file above your limit without reading it.
2. Read and parse the file. Use `file.text()` for text and `file.arrayBuffer()` for binary data.
3. Check the structure and the values. Check counts, such as the number of rows, nodes, or bases, against a limit as well.
4. Build the result off the document, for example as elements or plain objects.
5. Return a function that applies the result. Change the document in that function only.

The tool runs the returned function synchronously, as one undo step, when the widget has not changed since the import began. An import that fails in steps 1 to 4 leaves the document untouched.

### Report a bad file

Throw an `Error`, or return a rejected promise, with a message that tells the author what is wrong with the file. The authoring tool shows the message to the author and changes nothing. The standalone widget drawer shows it too. Write the message for the author and localize it with the widget's [localization](../reference/lit.md#localization-localizer-widgetmsg), as in `throw new Error(msg("Expected a JSON array of strings."))`, where `msg` is the widget's translation function. Name the limit or the expected form. Do not include stack traces or file contents.

An `Error` without a message, a thrown string without text, and other failures that carry no message show a generic text such as "The file could not be imported into the selected widget." Return `null` or `false` to decline a file quietly. The authoring tool then shows the same generic text. Use that only for a file that the widget cannot handle and for which it has nothing to say.

A handler has ten seconds to prepare its result. After that, the authoring tool reports a timeout and ignores a late result.

```js
const maxBytes = 1024 * 1024
const maxItems = 500

async importJson([file]) {
  if(file.size > maxBytes) throw new Error(msg("The file is larger than 1 MiB."))
  let values
  try { values = JSON.parse(await file.text()) }
  catch { throw new Error(msg("The file is not valid JSON.")) }
  if(!Array.isArray(values) || !values.every(value => typeof value === "string")) {
    throw new Error(msg("Expected a JSON array of strings."))
  }
  if(values.length > maxItems) throw new Error(msg("The list has more than 500 items."))
  return () => this.replaceChildren(this.buildList(values))
}
```

### Choose size limits

Imported content becomes part of the saved document. Collaborators receive it, and undo keeps it. Base the limit on what the widget can display and what a document can hold. Do not base it on what the browser can read. These values are a starting point.

| Content | Limit for `file.size` | Also limit |
|---|---|---|
| Text and data formats (JSON, CSV, diagram sources) | 1 MiB | The number of rows, nodes, or items that the widget draws. |
| Images, audio, or other binary data that the widget embeds | 8 MiB | The pixel size of images. |

Choose a lower limit when the widget slows down earlier. Say the limit in the message, with its unit. Do not build HTML from file contents with `innerHTML`. Create elements and set `textContent`, or use a sanitizer for formats such as SVG.

For rich HTML, define the elements and attributes the widget accepts. Where available, [`Element.setHTML()`](https://developer.mozilla.org/en-US/docs/Web/API/Element/setHTML) can apply a [`Sanitizer`](https://developer.mozilla.org/en-US/docs/Web/API/Sanitizer) configuration to a detached container. Still check the result against the widget's content rules. If the API is missing, use a reviewed sanitizer or offer a plain-text import. Test unexpected links, event handlers and content outside the allowed structure.

### Stream a CSV file with `TextDecoderStream`

For small files, `file.text()` is usually enough. For a large chart, pass the [file stream](https://developer.mozilla.org/en-US/docs/Web/API/Blob/stream) through [`TextDecoderStream`](https://developer.mozilla.org/en-US/docs/Web/API/TextDecoderStream). The decoder handles a character split between chunks. The CSV parser must carry partial fields, quoted newlines and escaped quotes across chunks.

```js
async function readTable(file, parser, signal) {
  const text = file.stream().pipeThrough(new TextDecoderStream("utf-8", {fatal: true}))
  await text.pipeTo(new WritableStream({
    write(chunk) { return parser.write(chunk) },
  }), {signal})
  return parser.finish()
}
```

Here `parser` is the widget's incremental CSV parser. Check the byte limit before calling `readTable` and enforce row and column limits as the parser reads. In the file action, validate the completed table and return a synchronous function to apply it in one undo step. Keep the same import timeout. For expensive parsing, consider a [worker](libraries.md#run-a-calculation-in-a-web-worker).

Show a labeled [`<progress>`](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/progress) in the shadow root. When counting bytes before decoding, set `max` to the file size and `value` to the bytes read. For an unknown duration, omit `value` and show a status such as “Reading rows…”. Let **Cancel** abort the widget's own `AbortController` and pass its signal to `readTable`. Clear the busy state on success, error or cancellation. A partial import must leave the saved table intact.
