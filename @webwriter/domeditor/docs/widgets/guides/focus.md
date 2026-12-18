# Handle selection & input

A widget can move keyboard focus to its controls. It can specify which input events the authoring tool must receive. It can also move the caret to the authored content.

![Tab advances focus between widget controls](../../images/widgets/focus.svg)

Select **Focus first sound**, then press Enter to activate the focused button. Use Tab and Shift+Tab to move between the controls.

<!-- live-example: Keyboard focus -->

```js vanilla
class Soundboard extends HTMLElement {
  constructor() {
    super()
    const root = this.attachShadow({mode: "open", delegatesFocus: true})
    root.innerHTML = `
      <button type="button">Rain</button>
      <button type="button">Wind</button>
      <output aria-live="polite"></output>`
    root.addEventListener("click", event => {
      if(event.target.matches("button")) {
        root.querySelector("output").textContent = `Selected ${event.target.textContent}`
      }
    })
  }
}

customElements.define("ww-soundboard", Soundboard)
document.querySelector("#focus-soundboard").addEventListener("click", () => {
  document.querySelector("ww-soundboard").focus()
})
```

```html
<button id="focus-soundboard" type="button">Focus first sound</button>
<ww-soundboard></ww-soundboard>
```

<!-- /live-example -->

Use native buttons, inputs, and labels inside the widget. With [`delegatesFocus: true`](https://developer.mozilla.org/en-US/docs/Web/API/ShadowRoot/delegatesFocus), calling the host’s [`focus()`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/focus) focuses the first available control in its shadow root. The soundboard’s first control is **Rain**. Leave the host out of the tab order when the inner control owns the interaction.

A Lit widget can use the same browser behavior through its shadow root options.

```js
class Soundboard extends LitElementWw {
  static shadowRootOptions = {...LitElementWw.shadowRootOptions, delegatesFocus: true}
  // Render the sound buttons in keyboard order.
}
```

Use [`:focus-visible`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:focus-visible) to show which control has focus. Use [`<output aria-live="polite">`](https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-live) for feedback that an assistive technology must announce.

When returning focus to a capture-selected widget, including after inserting a snippet, the editor calls `focus({preventScroll: true})` on the host. A control that already has focus keeps it and its text selection.

Override `focus(options)` only when the widget needs to choose a target, such as the active cell in a grid. Forward `options` when you call the control's `focus()`. If the control must render first, check that the widget is still connected and focus has not moved elsewhere. Opening a document should leave focus alone.

The authoring tool ignores input events from the widget's shadow DOM by default. List the required event types in `propagateEvents`, for example `["keydown"]`. Test the keyboard shortcuts in widget inputs. Make sure that typing causes only the intended actions.

Forwarding `keydown` also lets the editor handle undo and redo from captured shadow controls, including text inputs. The matching native `beforeinput` commands (`historyUndo` and `historyRedo`, such as from a browser editing menu) use the same editor history. Other native text input stays private unless its event type is listed separately. Each history command runs once and keeps the control's native focus and caret while the command is handled.

## Label a shadow control with `ariaLabelledByElements`

Use a `<label>` in the same tree as the input whenever possible. A question may already have an authored prompt in a named slot. An ID in `aria-labelledby` on the inner input cannot reach that prompt in the light DOM. [`ariaLabelledByElements`](https://developer.mozilla.org/en-US/docs/Web/API/Element/ariaLabelledByElements) can point out of the shadow root to the element itself.

```html
<slot name="prompt"></slot>
<label for="answer">Answer</label>
<input id="answer">
```

```js
const slot = this.shadowRoot.querySelector('slot[name="prompt"]')
const input = this.shadowRoot.querySelector("#answer")
const label = this.shadowRoot.querySelector("label")
function nameInput() {
  const [prompt] = slot.assignedElements()
  if("ariaLabelledByElements" in input) {
    input.ariaLabelledByElements = prompt ? [prompt, label] : [label]
  }
}
slot.addEventListener("slotchange", nameInput)
nameInput()
```

Run this once when creating the controls. The visible label still works without the property. Check the accessible name with and without a prompt. References work outward to ancestors. A host cannot point inward to its private controls this way.

When the host itself represents a control, set its default role and state on [`ElementInternals`](https://developer.mozilla.org/en-US/docs/Web/API/ElementInternals). For a toggle, set `internals.role = "button"` and update `internals.ariaPressed` along with the value. Supply keyboard activation as well. Reuse the internals for [editor states](#style-editor-selection) and [forms](live-sessions.md#submit-responses-from-the-reader). Leave the role on the inner button when it handles the interaction.

### Check `isComposing` before handling Enter

Enter can confirm a character while a reader is composing Japanese, Chinese or Korean text. Prefer a form's own submit behavior and a visible submit button. For a diagram label with a custom Enter shortcut, check [`event.isComposing`](https://developer.mozilla.org/en-US/docs/Web/API/KeyboardEvent/isComposing) before preventing the default or calling the widget's `saveLabel` function.

```js
input.addEventListener("keydown", event => {
  if(event.key !== "Enter" || event.isComposing || event.defaultPrevented) return
  event.preventDefault()
  saveLabel(input.value)
})
```

Test with an input method on each target platform. Some send `compositionend` before the confirming keydown. If the shortcut commits early, use an explicit **Save** button there.

## Capture selection and completed clicks

Capture selection lets a widget's own controls receive input. Ordinary element selection addresses the widget as document content, for example through the breadcrumb or transformation frame.

A pointer interaction acquires capture only after a completed click. Pointer-down alone does not capture the widget, and a drag or cancelled press does not become capture on release. Keyboard and programmatic focus can still acquire capture without a pointer click. Native input focus and text selection inside a shadow control remain intact when capture is established.

Put `data-ww-capture-selection="false"` on a private shadow control or a shadow container of controls that should work without capture-selecting the widget, such as page tabs and their editable labels. The marker applies to completed clicks, keyboard and programmatic focus, and subsequent selection changes. Entering a marked control releases existing capture without moving its focus or text caret. It also covers controls nested in open shadow roots. Unmarked widget surfaces keep their normal capture behavior. A middle-click on a private control selects the widget as a whole.

```html
<div data-ww-capture-selection="false">
  <button type="button">Overview</button>
  <input aria-label="Page title">
</div>
```

Keep this marker in the widget's shadow DOM. It does not turn private controls into authored content or forward their input events to the editor.

For a widget with declared editable `content`, clicking or dragging in authored light-DOM children edits that content. Keep private controls in the shadow DOM and expose authored children through slots so the editor can distinguish the two.

## Move the document selection

When the widget host has direct focus, the authoring tool lets the widget handle input. When that host loses focus, the authoring tool selects the widget element. The widget can then use the native [Selection API](https://developer.mozilla.org/en-US/docs/Web/API/Selection) to change the document selection. This example moves the caret to an authored text node.

```js
this.blur()
const selection = this.ownerDocument.getSelection()
selection?.setPosition(textNode, 0)
```

Get `textNode` from the current document. Edits can replace or remove a node. Move focus away from the host before you set the selection. For this operation, the host must accept focus directly.

The authoring tool can follow selections in authored children while the widget has focus. To move the document selection outside the widget, first move focus away from the host.

Test Tab, Shift+Tab, Enter, and Space in edit mode and in preview. Update the existing controls to keep their focus.

### Read shadow text with `getComposedRanges()`

For an editable diagram label in the shadow root, pass that root to [`getComposedRanges()`](https://developer.mozilla.org/en-US/docs/Web/API/Selection/getComposedRanges). Without it, the browser can report the host as the boundary. Check both ends before showing label-specific controls.

```js
function selectedTextRange(label) {
  const selection = label.ownerDocument.getSelection()
  const root = label.getRootNode()
  const [range] = selection?.getComposedRanges?.({shadowRoots: [root]}) ?? []
  if(!range || range.collapsed) return
  if(label.contains(range.startContainer) && label.contains(range.endContainer)) return range
}
```

This returns a `StaticRange` snapshot for a label in a shadow tree. Read it again after an edit. Use the live `Selection` to move the caret. If the browser lacks this method, leave native editing available and omit the extra toolbar. For `<input>` and `<textarea>`, read `selectionStart` and `selectionEnd`.

## Ranges through authored content

Declaring `content` opens the widget’s authored children to text selection across titles, paragraphs and slots. By default, `isolating: true` confines ranges started inside the widget to its content and prevents an outside range from ending partway inside it. Nested isolated widgets form their own boundaries. Select all inside an isolated widget selects that widget’s content.

Set `isolating: false` in the [editing configuration](../reference/editing-configuration.md) to allow partial ranges across the widget boundary. This does not override isolation declared by a nested widget. A drag that starts at a gap retains that gap as its anchor and can end partway through text. Dragging along either side of the widget projects the endpoint onto authored content at the pointer's height. During document drag selection, the page scrolls near the viewport edges rather than revealing the start of the growing range.

A fully enclosed widget receives the editor's blue range overlay, including widgets that expose editable content. Partial coverage keeps the authored text range. This also works for a `display: contents` host: selection geometry follows its rendered shadow and slotted boxes. Range highlighting does not acquire capture. Deleting a partial range removes the indicated content without promoting it to deletion of the enclosing widget.

The transformation frame offers figure conversion for a selected top-level element. Selecting a nested child does not offer conversion of that child or implicitly convert its containing widget. Existing top-level figures and tables retain their caption controls.

## Native editor drag handles

A widget can make a shadow control a native editor drag handle with `draggable="true"` and `propagateEvents: ["dragstart", "dragend"]` in its [editing configuration](../reference/editing-configuration.md). A forwarded handle can start an editor drag before capture has been established; the author does not need to click or select the widget first. The editor also supports dragging an already capture-selected or element-selected widget. Ordinary completed clicks on the control keep their native behavior. Keep `draggable` off authored text and the whole widget so authors can still select text normally.

The editor resolves drops within a contentful widget to gaps between its authored children, validates the resulting content against the schema, and draws its gap cursor in the shadow appendix. It rechecks the live source and destination on drop and moves the existing node, using `moveBefore()` where available and `insertBefore()` otherwise. The widget does not need its own drop handler, temporary light-DOM wrappers, or persisted ordering attributes. The transformation frame's Move affordance uses the same pipeline.

The receiving element's content expression and the child's groups constrain drop destinations just as they constrain ordinary insertion. `movable: false` disables editor movement even when a widget supplies a draggable control. Timeline events are excluded from `flow` and accepted explicitly by the timeline's content expression. They change their dates to reorder; their left-edge selection button is not a drag handle.

## Style editor selection

Expose a read-only `editorStates` property so the editor can set CSS states on your widget. Return the same [`CustomStateSet`](https://developer.mozilla.org/en-US/docs/Web/API/CustomStateSet) for the lifetime of the element. `widgetInternals(this)` shares one attachment with the exercise controller and accessibility code. If a base class already called `attachInternals()`, register its result once with `widgetInternals(this, existing)`.

```js
import {widgetInternals} from "@webwriter/widget"

class TimelineEvent extends HTMLElement {
  #internals = widgetInternals(this)
  get editorStates() { return this.#internals.states }
}
```

Choose the state that matches what the author is doing.

- `ww-element-selected` applies when the author selects the widget itself.
- `ww-element-capture-selected` also applies when the widget captures input. Use it to reveal controls inside the widget.
- `ww-atomic-range-selected` applies when a selection includes the whole widget. Try dragging from the paragraph before a widget to the paragraph after it. Selecting just the text inside the widget leaves this state off.

These states can overlap. Selecting the widget directly can also select its entire range. To distinguish that from a range spanning several items, combine selectors in the widget's shadow stylesheet.

```css
:host(:state(ww-element-selected)) .indicator { opacity: 1; }
:host(:state(ww-element-capture-selected)) .controls { opacity: 1; }
:host(:state(ww-atomic-range-selected):not(:state(ww-element-selected))) .indicator {
  outline: 2px dotted currentColor;
}
```

The editor clears its [presentation states](../reference/runtime.md#editor-presentation-states) as the selection changes or the editor closes, even if the widget has disconnected. Your own states stay intact. These CSS changes leave the widget's HTML unchanged.

## Keyboard focus order

Tab visits focusable elements in the order of the document tree, and the shadow DOM of a widget is part of that tree at the place of its host. Write the template in reading order: the controls come before or after the content in the order a person expects them. Do not reorder with CSS (`order`, `grid-area`, `position`) in a way that makes the focus jump around the screen, and never use a positive [`tabindex`](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/tabindex).

- Native controls are in the order already. Add `tabindex="0"` only to an element that has its own keys, such as a canvas stage or a list. Use `tabindex="-1"` for an element that script focuses.
- Authored children that a `<slot>` shows come in the focus order at the position of the slot, not at the position of the host.
- Make a group of related controls, such as a toolbar, a list of choices, or a grid, one Tab stop. The arrow keys move inside it (a roving `tabindex`), and Tab leaves it. Give the focused item `tabindex="0"` and the others `tabindex="-1"`.
- Never trap the focus. Tab and Shift+Tab must always leave the widget, also from a stage that takes the arrow keys.
- Take hidden controls out of the order with the [`hidden`](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/hidden) attribute or [`inert`](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/inert). An element with `display: none` is not focusable, but one that is only transparent or moved off screen still is.
- When the widget renders again, keep the focus on the same control. Replace the content of a list by updating its items, not by creating them again, or focus the equivalent item afterwards.

```js
// Roving tabindex: one Tab stop for the whole group.
#select(items, index) {
  items.forEach((item, position) => (item.tabIndex = position === index ? 0 : -1))
  items[index].focus()
}

#keydown(event) {
  const items = [...this.shadowRoot.querySelectorAll("[role=option]")]
  const current = items.indexOf(event.target)
  if(current < 0) return
  const next = {ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: items.length - 1}[event.key]
  if(next === undefined || !items[next]) return
  event.preventDefault()
  this.#select(items, next)
}
```

Check the order in edit mode and in preview.

### Choose the keyboard behavior

Start with native controls. On a flashcard, keep **Reveal** and **Next** as visible buttons in reading order. Show `:focus-visible` and `:active` feedback. Limit extra hover effects to `@media (hover: hover)` so touch users can still find every action.

| Interaction | What to provide |
|---|---|
| Simulation speed | Pair a labeled `<input type="range">` with `<output>`. Keep the arrow-key steps and update `aria-valuetext` on `input` with units such as “3 days per second”. |
| Drawing tools | In a [toolbar](https://www.w3.org/WAI/ARIA/apg/patterns/toolbar/), give each button a name. Use one Tab stop, arrows between tools and `aria-pressed` for a toggle. Let Tab reach the canvas. |
| Chart and data table | In a [tab list](https://www.w3.org/WAI/ARIA/apg/patterns/tabs/), use arrows between tabs, `aria-selected` for the active tab and `aria-controls` to identify each panel. Hide inactive panels. |
| Sorting | Put a button inside a [column header](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/). Set `aria-sort` on the sorted header alone. Sort a copy for display so the saved order stays intact. |
| More actions | A disclosure or [popover](editing.md#open-a-dialog-with-commandfor) can contain ordinary buttons. Use [menu roles](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/) only with arrow navigation, Escape and focus return. |
| Slides | Give each slide a name and a position such as “2 of 6”. Include **Previous**, **Next** and a pause control for automatic playback. [Carousel keyboard behavior](https://www.w3.org/WAI/ARIA/apg/patterns/carousel/) |

Give a graph control a short description with `aria-describedby` in the same shadow root. If you also show a tooltip, make it available on focus and hover, dismissible with Escape and reachable through a button on touch screens. Keep interactive content in a popover or [dialog](editing.md#open-a-dialog-with-commandfor).

For a canvas, offer the plotted values in a [labeled table](responsiveness.md#overflow-and-nested-widgets) and the drawing commands as buttons. Check that the task can be completed using the keyboard alone.

### Confirm an action without moving focus

Place an empty `<p role="status"></p>` beside the widget's controls. Update it once when a local export finishes. For a **Copy code** button, call [`navigator.clipboard.writeText(text)`](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText) directly from the click handler. Report success only when the promise resolves. Keep the code selectable and explain how to copy it manually if access is unavailable or denied.

## Pointer and touch input

Use [pointer events](https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events) (`pointerdown`, `pointermove`, `pointerup`, `pointercancel`) for one code path that serves a mouse, a pen, and a finger. Call [`setPointerCapture()`](https://developer.mozilla.org/en-US/docs/Web/API/Element/setPointerCapture) on `pointerdown` so that the moves arrive when the pointer leaves the element, and end the gesture on `pointercancel`, which a browser sends when it takes the touch for scrolling.

Every action that needs a drag or a gesture also needs a way without one: a click, a key, or a button. Do not make anything depend on hover. A tooltip is no place for the only explanation of a control.

### Target sizes

| Target | Size |
|---|---|
| Every control that a pointer presses: buttons, handles, ports, list items | At least 24 × 24 CSS px, or 24 px of free space around it ([WCAG 2.2, Target Size (Minimum)](https://www.w3.org/TR/WCAG22/#target-size-minimum)). |
| Primary controls and drag handles | 44 × 44 CSS px where the layout has room ([WCAG 2.2, Target Size (Enhanced)](https://www.w3.org/TR/WCAG22/#target-size-enhanced)). |
| Touch screens | Use 44 px for the controls above. Test with `@media (pointer: coarse)`. |

A small mark can have a large target. Pad the control, or extend its hit area with a pseudo-element, and keep the look.

```css
.handle { position: relative; inline-size: 1rem; block-size: 1rem; }
.handle::before { content: ""; position: absolute; inset: -1rem; }

@media (pointer: coarse) {
  button, [role="button"] { min-inline-size: 44px; min-block-size: 44px; }
}
```

### Scrolling and `touch-action`

A finger that moves over an element scrolls the page unless the element says otherwise with [`touch-action`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/touch-action). Set `touch-action: none` only on the element that starts a drag, such as a handle or a canvas stage, and not on the whole widget: a strip of draggable thumbnails must still scroll by touch. Use `pan-y` or `pan-x` for an element that scrolls along one axis and handles the other.

With the [Drag](../reference/lit.md#drag) module, put `data-ww-drag-handle` on the part of an item that starts the drag. The module sets `touch-action: none` on the handle only, so a touch anywhere else on the item scrolls. An item without a handle is a drag from anywhere, and the whole item gets `touch-action: none`.

```html
<ul class="strip" data-ww-drop="photo" data-ww-drop-position="index">
  <li data-ww-drag="photo" data-ww-key="a">
    <img src="a.jpg" alt="Seedlings in a tray">
    <button type="button" class="grip" data-ww-drag-handle aria-label="Move photo">⠿</button>
  </li>
</ul>
```

```css
.strip { display: flex; gap: .5rem; overflow-x: auto; }
.grip { min-inline-size: 44px; min-block-size: 44px; }
```

### Zoomed content

[Scene](../reference/lit.md#scene) scales its nodes with the zoom of the view, so a button in a node is half the size at half the zoom. Mark a control that must stay usable with `data-ww-control`. Scene draws it larger by the inverse of the zoom while the view is zoomed out, so that it keeps the size it has at 100 %, down to a zoom of 1/6 (`--ww-control-limit`). This holds for a scene that zooms itself; a scene inside a scrolling `data-ww-viewport` that is zoomed from outside keeps the plain scaling. Resize handles of Scene stay 8 px. Design the control for the sizes in the table above.

Test with a mouse, with a finger (a phone or the device emulation of the browser), and with a pen if the widget draws. Check that a drag does not start a page scroll, that a scroll does not start a drag, and that a canceled touch leaves nothing half done.
