# Support printing

A widget can show a [print view](https://developer.mozilla.org/en-US/docs/Web/CSS/Guides/Media_queries/Printing) that keeps important information easy to read on paper. It can show content that normally needs input and hide controls that require a screen. It can also give readers a way to complete an activity on paper.

![An observation log provides space for handwritten notes on paper](../../images/widgets/printing.svg)

Select **Preview print view** to swap the screen input for a line for handwritten notes. The button simulates the change inside this example. When you print the document, the browser applies `@media print` automatically.

<!-- live-example: Print friendly notes -->

```js vanilla
class PrintNotes extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <style>
        :host { display: block; }
        section { padding: .75rem; border: 1px solid #b8c7d6; border-radius: .5rem; }
        .preview-controls { margin-block-end: .6rem; }
        .paper-notes { display: none; min-block-size: 3rem; border-block-end: 1px solid currentColor; }
        .print-view .entry-controls { display: none; }
        .print-view .paper-notes { display: block; }
        @media print {
          .entry-controls, .preview-controls { display: none; }
          .paper-notes { display: block; }
        }
      </style>
      <section>
        <div class="preview-controls"><button type="button" aria-pressed="false">Preview print view</button></div>
        <slot></slot>
        <label class="entry-controls">Observation <input type="text"></label>
        <div class="paper-notes">Observation:</div>
      </section>`
    const section = this.shadowRoot.querySelector("section")
    const button = this.shadowRoot.querySelector("button")
    button.addEventListener("click", () => {
      button.setAttribute("aria-pressed", String(section.classList.toggle("print-view")))
    })
  }
}

customElements.define("ww-print-notes", PrintNotes)
```

```html
<ww-print-notes>
  <strong>Trail observation log</strong>
  <p>Record one detail from the walk.</p>
</ww-print-notes>
```

<!-- /live-example -->

## Use print styles

Put the print rules in the widget's shadow stylesheet. Add a `.paper-notes` element with a label such as “Observations” next to the input. The same rules work in print preview, in an exported document and when saving a PDF.

```css
.paper-notes { display: none; }

@media print {
  .entry-controls { display: none; }
  .paper-notes {
    display: block;
    min-block-size: 3rem;
    border-block-end: 1px solid currentColor;
  }
}
```

For changes that require JavaScript, such as [redrawing a canvas](#canvases-and-drawings-on-paper), use the browser's print events.

## Content and controls on paper

Decide for each part of the widget what the reader needs on paper.

- **Hide controls that need a screen.** Buttons, sliders, menus, playback bars, and hints such as “Drag to reorder” do nothing on paper. Hide them in `@media print`.
- **Show what the reader entered or chose.** A text field prints its value in a box, but a long value is cut. Show the value as text, or a line for handwriting when the learner is meant to fill it in by hand, as the example does.
- **Show the state at one moment.** An animation, a timer, and a hover or focus state have no meaning on paper. Draw the state that explains the content. Open a collapsed part when its content matters. Replace a video or audio player with its caption and its address.
- **Do not rely on color or backgrounds.** Browsers leave backgrounds out by default, and many printers are black and white. Mark states with a border, a pattern, or text as well. Set [`print-color-adjust: exact`](https://developer.mozilla.org/en-US/docs/Web/CSS/print-color-adjust) only on what must keep its fill.
- **Use dark text on a light page.** A widget that follows a dark theme sets the theme colors back in `@media print`.
- **Fit the page.** Use `max-inline-size: 100%` and sizes in `em` or `rem`. A fixed width or a height in `vh` breaks across pages. Let a scrollable area grow to show all its content.
- **Make links readable.** Show the address of a link that carries information, for example with `a[href]::after { content: " (" attr(href) ")"; }` in the widget's styles.
- **Say when there is no print view.** If the widget cannot give a useful picture of itself on paper, show a short note that says so and where to find the interactive version. The shared note does this in the document's language and shows the address of the document where it is known. It is shown on paper only.

```ts
import {LitElementWw} from "@webwriter/lit"
import {PrintNote} from "@webwriter/lit/print"

class WwSimulation extends LitElementWw {
  #note = new PrintNote(this)
  // …
}
```

`PrintNote` adds `<p data-ww-print-note>` at the end of the shadow root. Put that element in the template to choose its place. The note includes its own `@media print` rule. The address is the `<link rel="canonical">` of the page, or the address of a page that is published on the web. A page in the editor or on a local file shows no address. Pass `{address: "https://…"}` to set it, or `{address: null}` to leave it out. Use `usePrintNote` in React and Vue, `printNoteStore` in Svelte, or `injectPrintNote` in Angular. See [Print note](../reference/lit.md#print-note).

## Canvases and drawings on paper

SVG and HTML drawings usually print as vectors and text. A WebGL canvas can appear blank or blurry. Switch to a still image synchronously in [`beforeprint`](https://developer.mozilla.org/en-US/docs/Web/API/Window/beforeprint_event) and restore the interactive drawing in [`afterprint`](https://developer.mozilla.org/en-US/docs/Web/API/Window/afterprint_event). Listen on `this.ownerDocument.defaultView` so the widget uses the window of the document being printed, even inside a frame.

### Prepare images and fonts early

The browser does not wait for promises returned by a print listener. For a chart with an image and a custom font, start loading both while the widget is on screen. Use [`image.decode()`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLImageElement/decode) before drawing the image. Wait for [`document.fonts.ready`](https://developer.mozilla.org/en-US/docs/Web/API/FontFaceSet/ready) before measuring labels.

```js
async function prepareChart(doc, url, font, draw) {
  const image = doc.createElement("img")
  image.src = url
  await Promise.all([image.decode(), doc.fonts.load(font)])
  await doc.fonts.ready
  return draw(image, font)
}
```

Pass the widget's `ownerDocument`, the image URL, a font shorthand such as `'16px "Chart Labels"'` and a function that draws the finished view. Keep the last complete drawing until the current one is ready. Discard a late result if the data has changed. If loading fails or the reader prints immediately, use that drawing or a table with the current values. Choose a fallback font with similar metrics, check [`font-size-adjust`](localization.md#count-letters-and-words-with-intlsegmenter) on HTML labels and test an offline print without the preferred font.

### Switch between screen and paper

Also check [`matchMedia("print")`](https://developer.mozilla.org/en-US/docs/Web/API/Window/matchMedia) on connection and when it changes. A browser can emulate print media without opening the print dialog. Both signals can be active at once, so prepare the image only once.

In this example, `this.captureCanvas(3)` draws at three times the screen size and returns a copy sized to fit the original. Implement that method with your renderer. Copy the drawing to a 2D canvas in the same task, before WebGL clears its buffer. Keep the last drawing available if you release the WebGL context.

```js
// Inside a custom element with a canvas in its shadow root
#printListeners

connectedCallback() {
  const view = this.ownerDocument.defaultView
  if(!view) return
  const canvas = this.shadowRoot.querySelector("canvas")
  const media = view.matchMedia("print")
  this.#printListeners = new AbortController()
  const {signal} = this.#printListeners
  let dialog = false
  let paper
  const update = () => {
    const printing = !signal.aborted && (dialog || media.matches)
    if(printing && !paper) {
      paper = this.captureCanvas(3)
      canvas.after(paper)
      canvas.hidden = true
    } else if(!printing && paper) {
      paper.remove()
      paper = null
      canvas.hidden = false
    }
  }
  view.addEventListener("beforeprint", () => {
    dialog = true
    update()
  }, {signal})
  view.addEventListener("afterprint", () => {
    dialog = false
    update()
  }, {signal})
  media.addEventListener("change", update, {signal})
  signal.addEventListener("abort", update, {once: true})
  update()
}

disconnectedCallback() {
  this.#printListeners?.abort()
}
```

If you use `ww-scene` or `PixiScene`, the renderer handles printing for you. The SVG renderer prints as vectors. `PixiScene` draws at 300 pixels per inch and substitutes the picture for its canvas during printing. An offscreen scene prints its last picture. Read `scene.printing` to check whether the scene is printing. To save a picture as a file, use `toSVG()` or `toImage()`. See [Picture and print](../reference/lit.md#picture-and-print).

## Page breaks and print checks

The browser cuts the document into pages. Tell it where a widget may be cut.

- Keep a small widget in one piece with [`break-inside: avoid`](https://developer.mozilla.org/en-US/docs/Web/CSS/break-inside) on the host, or on each part that must not split, such as one figure, one question, or one table row.
- Let a long widget break between its parts. Put `break-inside: avoid` on the parts, and `break-after: avoid` on a heading so that it stays with what follows.
- Do not force a page break from a widget with `break-before: page`. The author decides where pages begin. The page size, margins, and `@page` rules belong to the document, not to a widget.
- Do not use `position: fixed` or `sticky`, a height in `vh`, or `overflow: hidden` on content that matters. They repeat, cut, or hide content on every page.
- A widget that is wider than the page is cut at the edge. Check the widget at the width of a page, about 700 CSS pixels.

Check each widget before you publish it.

1. Open the document in the editor and print it, or use the print preview. Read every widget. The text, borders, and images must all be there, and no control that needs a screen.
2. Look at each widget at a page break. No part may be cut in the middle of a line, a figure, or a question.
3. Check with a dark theme, and in black and white. Print the page as a PDF and look at it in grayscale.
4. Check the canvases. They must show the drawing, sharp at the printed size, and not a blank box.
5. Emulate `print` media in browser developer tools. Return to screen media and make sure the controls work again. Open print preview twice and cancel it each time to check that the widget restores its view and leaves no duplicate pictures.
