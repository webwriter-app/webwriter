# Nest content

A widget can show text, HTML elements, and other widgets in its interface. Its editing configuration specifies which children authors can add and edit. The widget can respond to changes in its child elements.

![A nested widget and editable text inside an outer widget](../../images/widgets/content.svg)

<!-- live-example: Nested content -->

```js vanilla
class CalloutWidget extends HTMLElement {
  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <aside><slot></slot></aside>
      <output aria-live="polite"></output>`
    this.shadowRoot.querySelector("slot").addEventListener("slotchange", event => {
      const count = event.target.assignedElements().length
      this.shadowRoot.querySelector("output").textContent = `${count} authored items`
    })
  }
}

customElements.define("ww-callout", CalloutWidget)
```

```html
<ww-callout>
  <p>Bring a reusable water bottle.</p>
  <p>Meet beside the north gate.</p>
</ww-callout>
```

<!-- /live-example -->

Keep authored content in the widget's light DOM. Use a [slot](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/slot) to show that content. This callout widget lets authors edit a note in the document.

```html
<ww-callout><p>Bring a reusable water bottle.</p></ww-callout>
```

```html
<!-- In the widget's shadow DOM -->
<slot></slot>
```

Declare the child elements that authors can insert and edit.

```json
{
  "editingConfig": {
    "./widgets/ww-callout": {"content": "p+", "marks": "b i"}
  }
}
```

The authoring tool treats the widget as a single element if the configuration has no `content` entry. For nested widgets, specify their tag names or groups in the [content expression](../reference/content-expressions.md). Set `uninsertable: true` if authors can insert the child widget only through a parent or snippet.

## Exclude descendants

By default, the editor prevents authors from nesting a widget anywhere inside another instance of the same tag. A quiz prompt that accepts `flow*` inherits this restriction from its enclosing quiz, including inside wrappers.

Set `excludedDescendants` on the enclosing widget to specify the tags it forbids throughout its editable content. This quiz excludes both other quizzes and tables from its prompt.

```json
{
  "editingConfig": {
    "./widgets/ww-quiz": {
      "content": "ww-quiz-prompt",
      "excludedDescendants": ["ww-quiz", "table"]
    },
    "./widgets/ww-quiz-prompt": {"content": "flow*"}
  }
}
```

An explicit list replaces the default, so include the widget's own tag to keep blocking self-nesting. Use `[]` for a widget designed to nest inside itself wherever its content expression allows. [Editing configuration reference](../reference/editing-configuration.md#restrict-placement-and-movement)

## Respond to content changes

Use [`slotchange`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLSlotElement/slotchange_event) to detect changes to slot assignments. Use a [`MutationObserver`](https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver) to detect changes to the content of those children. Disconnect the observers when the widget disconnects. Examine the current children before you change them. Keep unfamiliar children, comments, and grouping metadata.

For a flashcard, clone the interface from `template.content` into the shadow root. Use an `<article>` with a heading, slots for the question and answer, and a **Reveal** button. Leave authored paragraphs and inline marks in their slots. For a branching activity, use a labeled `<nav>` with an `<ol>` and `aria-current="step"` on the current step. This path describes the activity independently of the editor's breadcrumb.

An optional image can change the card layout. A selector such as `.card:has(img)` in a shadow stylesheet sees images in that tree. For a slotted image, check `slot.assignedElements()` on initial render and on `slotchange`. Where supported, [`:has-slotted`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:has-slotted) can add spacing. Even an assigned whitespace text node counts, so use the element check when the type matters.

```css
@supports selector(slot:has-slotted) {
  slot[name="media"]:has-slotted { display: block; margin-block-end: .75rem; }
}
```

## Keep state during a move with `connectedMoveCallback()`

Use the [editor drag handles](focus.md#native-editor-drag-handles) for authored children and [Drag](../reference/adapters.md#drag) for a widget's own reorderable items. Offer keyboard controls for moving an item, too. Check the resulting reading order and that a single undo restores an authored move.

For example, rebuilding a floor plan's canvas or a simulation's chart on every reorder can lose the current view. With [`moveBefore()`](https://developer.mozilla.org/en-US/docs/Web/API/Element/moveBefore), a custom element can opt into [`connectedMoveCallback()`](https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_custom_elements#lifecycle_callbacks_and_state-preserving_moves). The browser calls it in place of disconnecting and reconnecting the element on that move.

```js
import {withWidgetRuntime, withStatePreservingMoves} from "@webwriter/widget"

class WwPlot extends withStatePreservingMoves(withWidgetRuntime(HTMLElement)) {
  connectedMoveCallback() {
    super.connectedMoveCallback()
    // Rebind any listeners or observers tied to the old parent here.
  }
}
```

The mixin calls `this.widgetRuntime.contextChanged()` to refresh subscribers when the new parent changes the inherited language or editing mode. Omit the override if the widget has no other parent-specific work. For Lit, use `withStatePreservingMoves(LitElementWw)` from `@webwriter/lit`. Keep setup in `connectedCallback()` and cleanup in `disconnectedCallback()` for ordinary insertion, removal and fallback moves. For adoption into a different document, use `adoptedCallback(oldDocument, newDocument)` to release resources tied to the old window and bind to the new one on connection.

When sorting private rows, use a stable sort on a copy of the row list. Move the existing nodes in the desired order. For a connected row and destination in the same document, append with `parent.moveBefore(row, null)` when available and `parent.insertBefore(row, null)` otherwise. The fallback can lose focus. Check that the focused control is still usable after the move. WebWriter's drag helper already restores focus on its fallback path.
