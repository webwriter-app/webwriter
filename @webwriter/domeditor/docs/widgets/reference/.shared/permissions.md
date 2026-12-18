### Permissions

<!-- library:lit -->
Permissions checks each boolean option marked `permission: true` with `can(name)`. Use it to hide controls that readers may not use and to give other modules a `can` function.

Import `Permissions` and `widgetPermissions` from `@webwriter/lit/permissions`. The module also exports the functions `can(host, name)` and `isEditing(host)`, which answer for a widget or for any element in its shadow tree without holding the controller.

| Declaration | Meaning |
|---|---|
| [options marked `permission: true`](options.md#element-permissions) | The editor's declaration. A granted permission is an empty attribute on the widget. |
| `data-ww-can="name"` | Hides the shadow element while `can(name)` is false. |
| `data-ww-can="edit"` | Shows the shadow element in edit mode only. |
| `data-ww-can-mode="disable"` | Makes the element with `data-ww-can` inert instead of hidden. |
| `editing`, `attribute` | Options of the controller. `editing` is a function that tells edit mode. `attribute` is a function that maps a permission name to its attribute. |

The controller has `can(name)` and `editing`. The widget renders again when either answer changes.

```ts
import {LitElementWw, type Options} from "@webwriter/lit"
import {Permissions} from "@webwriter/lit/permissions"
import {html, nothing} from "lit"

class WwHintCard extends LitElementWw {
  static properties = {
    allowHint: {type: Boolean, attribute: "allow-hint", reflect: true},
    open: {state: true},
  }

  options = {
    allowHint: {type: "checkbox", permission: true, label: {_: "Learners may reveal the hint in this widget"}},
  } satisfies Options

  declare allowHint: boolean
  declare open: boolean

  #permissions = new Permissions(this)

  constructor() {
    super()
    this.allowHint = false
    this.open = false
  }

  render() {
    return html`
      <slot></slot>
      <button data-ww-can="allowHint" @click=${() => (this.open = !this.open)}>Hint</button>
      <button data-ww-can="edit" @click=${() => this.querySelector("[slot=hint]")?.remove()}>Remove hint</button>
      ${this.open && this.#permissions.can("allowHint") ? html`<slot name="hint"></slot>` : nothing}
    `
  }
}

customElements.define("ww-hint-card", WwHintCard)
```

- `can(name)` is true in edit mode. In read mode it is true while the permission's attribute is on the widget. A name that the widget does not declare is refused in read mode, also when an attribute of that name is present.
- `edit` is reserved for controls that only authors see. No permission can have this name. `can("edit")` is true in edit mode only.
- The attribute comes from `attribute` in the declaration, then from the Lit property of the same name, then from the lowercase name.
- Edit mode is the `contenteditable` state that the authoring tool sets on the widget. The answers follow every change of that state and of the permission attributes, also from undo and from other participants.
- The module sets `hidden` or `inert` on shadow elements. Its style sheet makes `hidden` win over any `display` rule. It writes nothing to the authored DOM.
- A component inside the widget's shadow tree has no editing state of its own. Create `#permissions = widgetPermissions(this)` in it. The component then answers like the surrounding widget and renders again when the answers change. A component that also marks elements with `data-ww-can` creates `new Permissions(this)`, which follows the widget in the same way.
- A running interaction of Drag, Viewport, or Scene ends when its `can` function turns false, for example when an author withdraws the permission.
- Permissions describe what the widget offers. They do not limit who may edit the document.

<!-- /library -->
<!-- library:vanilla -->
Permissions answers `can(name)` for [options marked `permission: true`](options.md#element-permissions), true in edit mode and, in read mode, while the author has granted the permission. `PermissionsCore` is in `@webwriter/widget/permissions`; the bindings are `usePermissions`, `usePermissions`, `permissionsStore`, and `injectPermissions` for React, Vue, Svelte, and Angular.

`data-ww-can="name"` hides a shadow element while `can(name)` is false, `data-ww-can="edit"` shows it in edit mode only, and `data-ww-can-mode="disable"` makes it inert instead. The example is in the **Modules** section of the library. See [Permissions](lit.md#permissions).

A component that sits in the shadow tree of another widget has no editing state of its own. It asks the surrounding widget, and answers when the widget's permissions change. The React, Angular, and Svelte bindings have `useWidgetPermissions(host)`, `injectWidgetPermissions()`, and `widgetPermissions(host)` for it. A Vue component renders in the widget's own shadow root, so `usePermissions()` already answers for the widget.

<!-- /library -->
