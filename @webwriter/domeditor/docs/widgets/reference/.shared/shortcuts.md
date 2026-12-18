### Shortcuts

<!-- library:lit -->
Shortcuts runs an action from a key. Use it for keys that belong to the widget, such as Delete in a diagram or the arrow keys of a slideshow.

Import `Shortcuts` from `@webwriter/lit/shortcuts`. The keys are declared on [`options`](options.md#action-declaration). The controller has `keysOf(action)`, `labelsOf(action)`, and `running`. `labelsOf` returns the keys as a person reads them on this platform and in the widget's language, such as `⌘D` or `Ctrl+D`. The options are `rendered`, `apple`, and `messages`.

| Declaration | Meaning |
|---|---|
| `shortcut` | On an action. A key such as `"Delete"`, `"Space"`, or `"Mod+D"`, or a list of keys. `Mod` is ⌘ on Apple devices and Ctrl elsewhere. Names are those of `KeyboardEvent.key`. `Space` and `Plus` stand for the characters. A key that also runs while the reader types in a text field is written as an object, `{key: "Mod+Enter", inText: true}`. See [Keys in text fields](#keys-in-text-fields). |
| `can` | On an action. The permission that allows the key for a reader. `"edit"` keeps the key to authors. Without it the key works for readers too. |
| `data-ww-shortcut="action"` | On a button in the shadow template. The module sets its `aria-keyshortcuts`. |
| `data-ww-shortcuts="off"` | On an element. Every key inside is left alone, for a part with its own keymap. |
| `data-ww-shortcuts="on"` | On a component with a closed shadow root. It says that the component holds no text entry, so the keys work while it has focus. |

A key runs the method of the same name on the widget, as the drawer does. A method that returns `false` declines the key.

```ts
import {LitElementWw, type Options} from "@webwriter/lit"
import {Shortcuts} from "@webwriter/lit/shortcuts"
import {html} from "lit"

class WwItemList extends LitElementWw {
  static properties = {
    allowRemoving: {type: Boolean, attribute: "allow-removing", reflect: true},
    selected: {state: true},
  }

  options = {
    allowRemoving: {type: "checkbox", permission: true, label: {_: "Learners may remove items in this widget"}},
    remove: {type: "button", label: {_: "Remove item"}, shortcut: ["Delete", "Backspace"], can: "allowRemoving"},
    clear: {type: "button", label: {_: "Clear selection"}, shortcut: "Escape", hidden: true},
  } satisfies Options

  declare allowRemoving: boolean
  declare selected: Element | undefined

  #shortcuts = new Shortcuts(this)

  remove() {
    if (!this.selected) return false
    this.selected.remove()
    this.selected = undefined
  }

  clear() {
    if (!this.selected) return false
    this.selected = undefined
  }

  render() {
    return html`
      <div tabindex="0" @click=${(event: Event) => (this.selected = (event.target as Element).closest("li") ?? undefined)}>
        <slot></slot>
      </div>
      <button data-ww-shortcut="remove" ?disabled=${!this.selected} @click=${this.remove}>Remove</button>
      <small>${this.#shortcuts.labelsOf("remove").join(" / ")}</small>
    `
  }
}

customElements.define("ww-item-list", WwItemList)
```

- The module handles a key only when it comes from inside the widget, or from anywhere while the widget is fullscreen. It attaches nothing to `window`.
- Give the widget something focusable, such as a stage with `tabindex="0"`. A click on a canvas leaves the focus on the page, and the keys never arrive. When an action declares a key, the widget warns once in development if its template holds nothing that can take the focus: a `tabindex`, a control, an editable region, or a custom element, which may hold a focusable part. The check runs after the first render that puts something other than styles into the shadow root, so a widget that renders its stage later is not reported for the renders before it.
- A key that belongs to something else is left alone: text entry, an element with a text role, an editable region of the widget, a caret in the authored children, and a key that the focused control uses itself, such as Space on a button or an arrow on a slider. The module ignores keys during text composition.
- Letters ignore case and modifiers must match exactly. A shortcut on a letter or digit also matches the key at its position on a Latin keyboard, when the key produces a letter of another script or when the combination has Alt and the key produces no Latin letter or digit.
- The editor keeps `Mod+Z`, `Mod+Shift+Z`, `Mod+Y`, and `Mod+S`. The module ignores them and warns in development.
- Keys in text fields: see [Keys in text fields](#keys-in-text-fields).
- An action with `disabled: true`, `confirm`, or `input` has no key. A `hidden` action keeps its key, so a navigation key needs no drawer button.
- A method that returns `false` had nothing to do, such as Escape with nothing to cancel. The key goes to the next action that declares it, and to the page when none takes it. Any other result, also `undefined` and a promise, takes the key.
- The method runs as one undo step. The step ends after the next render, or after the returned promise settles and the widget has rendered. A second press of the key does not start the action again while its promise is pending.
- An action whose permission is not granted does nothing.

#### Keys in text fields

Keys typed in a text field are the field's: in a `<textarea>`, an `<input>` that takes text, an element with the role `textbox`, `searchbox`, `combobox`, or `spinbutton`, and an editable region. A shortcut does not run there. That is right for most keys and leaves a code editor without a Run key. Opt a key in with `inText: true` in the object form of `shortcut`. The list can mix strings and objects.

```ts
options = {
  run: {type: "button", label: {_: "Run"}, shortcut: [{key: "Mod+Enter", inText: true}, "R"]},
  stop: {type: "button", label: {_: "Stop"}, shortcut: {key: "Escape", inText: true}},
}
```

- `Mod+Enter` runs `run` while the caret is in the code editor. The plain `R` runs it only outside text entry, so typing an R in the editor types an R.
- Use `inText` for a key that types nothing: a combination with Ctrl, ⌘, or Alt, Escape, or a function key. In development the module warns once for a key that types, such as a letter, Space, Enter, or an arrow without a modifier, and runs it anyway.
- `inText` changes only the text-entry rule. A key still does not run inside an element with `data-ww-shortcuts="off"`, during text composition, or when it is Mod+Z, Mod+Shift+Z, Mod+Y, or Mod+S. A control that uses the key itself, such as Space on a button, keeps it.
- `keysOf()` and `labelsOf()` list the keys of an object entry like any other.

<!-- /library -->
<!-- library:vanilla -->
Shortcuts runs an action of `options` from a key. `ShortcutsCore` is in `@webwriter/widget/shortcuts`; the bindings are `useShortcuts`, `useShortcuts`, `shortcutsStore`, and `injectShortcuts`.

Declare `shortcut` and `can` on an action. Mark a button with `data-ww-shortcut="action"`. A key runs the method of the same name on the widget. The core has `keysOf(action)`, `labelsOf(action)`, and `running`. The options are `rendered`, `apple`, and `messages`. See [Shortcuts](lit.md#shortcuts).

A method that returns `false` had nothing to do, such as Escape with nothing to cancel. It declines the key: the key goes to the next action that declares it, and to the page when none takes it. Any other result, also `undefined` and a promise, takes the key. In the bindings the method is the handler that the widget supplies for the action: a handler of `useShortcuts()` or `useActions()` in React, a function that `defineExpose()` gives in Vue, a function of `injectActions()` in Angular, and a method of the class in `customElement.extend` in Svelte.

Keys typed in a text field, a text role, or an editable region belong to it. A key that must run there, such as Ctrl+Enter to run code, is declared as an object in `shortcut`: `{key: "Mod+Enter", inText: true}`, alone or in the list. Use it for a key that types nothing, a combination with Ctrl, ⌘, or Alt, Escape, or a function key. See [Keys in text fields](lit.md#keys-in-text-fields). `data-ww-shortcuts="off"` on an element leaves every key inside it alone, for a part with its own keymap. `data-ww-shortcuts="on"` on a component with a closed shadow root says that it holds no text entry. A key is handled only when it comes from inside the widget, so give the widget something focusable, such as a stage with `tabindex="0"`. When an action declares a key, the core warns once in development if the template holds nothing that can take the focus. The check runs after the first `refresh()` that follows a render that put something other than styles into the shadow root, so a widget that renders its stage later is not reported for the renders before it. A core that is never refreshed is checked one frame after `connect()`.

```js
import {ShortcutsCore} from "@webwriter/widget/shortcuts"

class WwCounter extends HTMLElement {
  options = {
    increase: {type: "button", label: {_: "Increase"}, shortcut: "ArrowUp"},
    reset: {type: "button", label: {_: "Reset"}, shortcut: "Escape"},
  }

  #shortcuts = new ShortcutsCore(this)
  #count = 0

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `
      <div tabindex="0"><output>0</output></div>
      <button data-ww-shortcut="increase">+</button>
    `
    this.shadowRoot.querySelector("button").addEventListener("click", () => this.increase())
  }

  connectedCallback() {
    this.#shortcuts.connect()
    this.#shortcuts.refresh()
  }

  disconnectedCallback() {
    this.#shortcuts.disconnect()
  }

  increase() {
    this.#show(this.#count + 1)
  }

  reset() {
    // Nothing to reset: decline the key, so that the page can use Escape.
    if (this.#count === 0) return false
    this.#show(0)
  }

  #show(count) {
    this.#count = count
    this.shadowRoot.querySelector("output").textContent = String(count)
  }
}

customElements.define("ww-counter", WwCounter)
```

<!-- /library -->
