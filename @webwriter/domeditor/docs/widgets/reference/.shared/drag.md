### Drag

<!-- library:lit -->
Drag lets a reader or an author pick up items and put them on targets. The items can be authored children or elements that the template renders. Use it to reorder, to move between lists, to copy from a palette, to place an item at a point, or to draw a link from an item to a target.

Import `Drag` from `@webwriter/lit/drag`. The module also exports the types `DragCommitDetail`, `DragPickDetail`, `DragEffect`, and `DragViewport`. The controller has `item`, the element being dragged or picked up, and `via`, which is `"pointer"`, `"keyboard"`, `"click"`, or null. The options are `can`, `rendered`, `messages`, `lift`, `duration`, `easing`, and `viewport`. `viewport` takes the `core` of a [Viewport](#viewport) for a target in world coordinates.

<!-- /library -->
<!-- library:vanilla -->
Drag picks up items and drops them on targets by pointer, keyboard, or click. `DragCore` is in `@webwriter/widget/drag`; the bindings are `useDrag`, `useDrag`, `dragStore`, and `injectDrag`.

Mark items with `data-ww-drag="kind"` and targets with `data-ww-drop="kind"`. The core has `item`, the element being dragged or picked up, and `via`, which is `"pointer"`, `"keyboard"`, `"click"`, or null. The options are `can`, `rendered`, `messages`, `lift`, `duration`, `easing`, and `viewport`. The module also exports the types `DragCommitDetail`, `DragPickDetail`, `DragEffect`, and `DragViewport`.

<!-- /library -->
| Marker | Goes on | Meaning |
|---|---|---|
| `data-ww-drag="kind"` | An item, or a `<slot>` | An item of this kind. On a `<slot>` the assigned authored elements are the items. |
| `data-ww-key` | An item | Its identity. The events report it as `key`. |
<!-- library:lit -->
| `data-ww-drag-handle` | A part of an item | Only this part starts the drag, and only this part gets `touch-action: none`. The rest of the item scrolls by touch. On a `<slot data-ww-drag>` it says that the assigned elements carry their own handle. Make the handle at least 44 × 44 CSS px on a touch screen. |
| `data-ww-drag-via="pointer keyboard click"` | An item or its `<slot>` | The ways the item is picked up. Without it all three work. |
<!-- /library -->
<!-- library:vanilla -->
| `data-ww-drag-handle` | A part of an item | Only this part starts the drag, and only this part gets `touch-action: none`, so the rest of the item scrolls by touch. |
| `data-ww-drag-via="pointer keyboard click"` | An item or its `<slot>` | The ways the item is picked up. Without it all three work. An item that leaves out `keyboard` needs another way to be moved without a pointer. |
<!-- /library -->
| `data-ww-drag-effect="move\|copy\|link"` | An item or its `<slot>` | `copy` leaves the item where it is. `link` draws a connector from the item to the pointer. The default is `move`. |
| `data-ww-drag-axis="x\|y"` | An item | The item moves along this axis only. |
| `data-ww-drop="kind …"` | A target | The kinds the target accepts. |
| `data-ww-drop-position="index"` | A target | The target also resolves a place among its items. |
| `data-ww-drop-position="point"` | A target | The target resolves a point on its surface. `data-ww-drop-grid="step"` snaps it. |
<!-- library:lit -->
| `data-ww-drop-space="world"` | A point target that is the window of a canvas viewport | The point is in the viewport's world coordinates, under its pan and zoom, and the grid is in world units. Pass `{viewport: viewport.core}` as the `viewport` option. The view pans while the pointer is held at the edge of the window. See [Dropping into a viewport](#dropping-into-a-viewport). |
<!-- /library -->
<!-- library:vanilla -->
| `data-ww-drop-space="world"` | A point target that is the window of a canvas viewport | The point is in the viewport's world coordinates. Pass the viewport as the `viewport` option. See [Dropping into a viewport](#dropping-into-a-viewport). |
<!-- /library -->
| `data-ww-drop-max="n"` | A target | The capacity. `data-ww-drop-full="swap"` accepts an item when the target is full and reports the occupant as `displaced`. |
| `data-ww-drop-linked="key …"` | A target of links | The keys of the items linked to it, so that capacity and swap hold for links too. |
| `data-ww-label` | An item or a target | Its name in announcements. |

<!-- library:lit -->
| Event | Dispatched on | Meaning |
|---|---|---|
| `ww-dragpick` | The item | The item was picked up. A handler can remove entries from `detail.candidates`. `preventDefault()` refuses the pick-up. |
| `ww-dragcommit` | The target | The item was dropped. `detail` has `item`, `key`, `kind`, `effect`, `source`, `target`, `displaced`, `index`, `before`, `x`, `y`, and `slot`. `preventDefault()` refuses the drop. |

In `ww-dragcommit`, `index` and `before` are set for an index target and null otherwise. `x` and `y` are set for a point target and null otherwise: the place of the item's top-left corner in the target's own coordinates, the ones that `left` and `top` of an absolutely positioned child use, snapped to `data-ww-drop-grid`. With `data-ww-drop-space="world"` they are world coordinates. `slot` is the name of the target's slot for a slotted item that moves.

Both events are cancelable and bubble. The first example orders authored children and picks them up by pointer and keyboard only, because a click selects them. The children are focusable in the authored markup, such as `<li tabindex="0">`. Drag moves the children itself.

```ts
import {LitElementWw, type Options} from "@webwriter/lit"
import {Drag} from "@webwriter/lit/drag"
import {Permissions} from "@webwriter/lit/permissions"
import {html, nothing} from "lit"

class WwSortList extends LitElementWw {
  static properties = {
    allowReordering: {type: Boolean, attribute: "allow-reordering", reflect: true},
  }

  options = {
    allowReordering: {type: "checkbox", permission: true, label: {_: "Learners may reorder the items"}},
  } satisfies Options

  declare allowReordering: boolean

  #permissions = new Permissions(this)
  #drag = new Drag(this, {can: () => this.#permissions.can("allowReordering")})

  constructor() {
    super()
    this.allowReordering = false
  }

  render() {
    const kind = this.#permissions.can("allowReordering") ? "item" : nothing
    return html`
      <div data-ww-drop="item" data-ww-drop-position="index">
        <slot data-ww-drag=${kind} data-ww-drag-via="pointer keyboard"></slot>
      </div>
    `
  }
}

customElements.define("ww-sort-list", WwSortList)
```

For items that the template renders, update the widget's state in the `ww-dragcommit` handler. Drag then animates every item from its old place to its new one.

```ts
import {LitElementWw} from "@webwriter/lit"
import {Drag, type DragCommitDetail} from "@webwriter/lit/drag"
import {html} from "lit"
import {repeat} from "lit/directives/repeat.js"

class WwRankList extends LitElementWw {
  static properties = {
    order: {type: Array, reflect: true},
  }

  declare order: string[]

  #drag = new Drag(this)

  constructor() {
    super()
    this.order = ["Mercury", "Venus", "Earth"]
  }

  #commit(event: CustomEvent<DragCommitDetail>) {
    const {key, index} = event.detail
    if (key === undefined || index === null) return
    const order = this.order.filter(name => name !== key)
    order.splice(index, 0, key)
    this.order = order
  }

  render() {
    return html`
      <ol data-ww-drop="planet" data-ww-drop-position="index" @ww-dragcommit=${this.#commit}>
        ${repeat(this.order, name => name, name => html`<li data-ww-drag="planet" data-ww-key=${name}>${name}</li>`)}
      </ol>
    `
  }
}

customElements.define("ww-rank-list", WwRankList)
```

- An item is picked up by a pointer drag, by Space or Enter, or by a click. It is dropped by releasing it on a target, by a click on a target, or by the arrow keys and Enter. Escape, a canceled pointer, and a release outside a target commit nothing.
- An item that leaves out `keyboard` in `data-ww-drag-via` needs another way to be moved without a pointer. The arrow keys step through the places of an index target. In a point target they move the item by the grid step, or by 10 pixels without a grid and 1 pixel with Shift (world units in a target with `data-ww-drop-space="world"`). Tab switches between targets.
- The module asks `can` before a drag starts, while it runs, and before it commits. The module has no edit mode of its own. Pass a function that reads [Permissions](#permissions).
- The commit event and the render after it form one undo step.
- For an authored child that moves, the module puts it before the item at `detail.before`, with `moveBefore()` where the browser has it so that a child widget keeps its state, and writes the target slot's name to the child's `slot` attribute. It writes nothing else to authored elements. A drop on the item's own place is no commit.
- The module adds `tabindex="0"` to a shadow-rendered item that the keyboard can pick up and that has no `tabindex`. It never adds one to an authored child. A child that the keyboard should pick up needs its own `tabindex` or a focusable handle.
- Animations of the move are skipped for a reader who prefers reduced motion.
- The module sets `touch-action: none` only on what starts a drag, and only while `can` holds. Other touches still scroll. An item with a `data-ww-drag-handle` starts only at the handle, so only the handle gets `touch-action: none`. An item without one is a drag from anywhere, and the whole item gets it: a strip of draggable thumbnails that must scroll by touch needs a handle on each thumbnail. See [Pointer and touch input](../guides/focus.md#pointer-and-touch-input).
- The module announces pick-up, target, drop, and cancellation in a live region, in the widget's language. `data-ww-label` supplies the names.
- Style hooks on shadow elements are `data-ww-dragging` (rendered items), `data-ww-drop-candidate`, `data-ww-drop-over`, `[data-ww-drop-marker]` with `part="ww-drop-marker"`, and `[data-ww-drag-connector]` with `part="ww-drag-connector"`.

<!-- /library -->
<!-- library:vanilla -->
The events are `ww-dragpick`, on the item, and `ww-dragcommit`, on the target. Both are cancelable and bubble. `ww-dragpick` has `detail.candidates`, from which a handler can remove targets. `ww-dragcommit` has `detail` with `item`, `key`, `kind`, `effect`, `source`, `target`, `displaced`, `index`, `before`, `x`, `y`, and `slot`. `index` and `before` are set for an index target and null otherwise. `x` and `y` are set for a point target and null otherwise: the place of the item's top-left corner in the target's own coordinates, snapped to `data-ww-drop-grid`.

The example is in the **Modules** section of the library. For items that the widget renders, update the widget's state in the `ww-dragcommit` handler. For an authored child that moves, the core puts it before the item at `detail.before`. The commit event and the render after it form one undo step. See [Drag](lit.md#drag).

<!-- /library -->
