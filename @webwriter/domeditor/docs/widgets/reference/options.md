# Options

The inspector reads `widget.options`. Use an instance field for fixed controls or [`get options()`](#dynamic-declarations) for changing ones. In TypeScript, use `satisfies Options` for a fixed map or `get options(): Options` for a getter. Import `Options` from `@webwriter/widget` or `@webwriter/lit`. See [Configure the drawer](../guides/editing.md#configure-the-drawer) for a working example.

```js
options = {
  title: {label: "Title"},
  appearance: {
    label: "Appearance",
    open: false,
    controls: {
      spacing: {type: "range", min: 0, max: 24, step: 2, unit: "px"},
      resetSpacing: {type: "button", label: "Reset spacing"},
      color: {type: "color", swatches: ["#135ac4", "#eacc42"]},
    },
  },
  importList: {type: "file", accept: ".json,application/json"},
  exportList: {type: "button", label: "Export list"},
  allowHints: {type: "checkbox", permission: true, attribute: "allow-hints"},
}
```

An entry is a field, a method button, a file input, a permission or a group of controls. Each control key must be unique across the widget. The editor ignores ambiguous keys. Fields name properties, and buttons and file inputs name methods. A group's key identifies the group within the drawer.

## Option groups

A group contains `controls` and optional `label`, `description` and `open`. Put fields and buttons in display order. A group can contain controls only. Empty groups disappear, and permissions appear in the **Edit** toolbox.

| `open` | Display |
|---|---|
| Omitted | A heading with permanently visible controls. |
| `true` | A native `<details>` with a `<summary>`, initially expanded. |
| `false` | A native `<details>` with a `<summary>`, initially closed. |

Opening a group changes only the drawer. It leaves the document and its undo history alone.

## Dynamic declarations

The instance getter supplies the entire map. A field on a base class would hide a subclass getter. Use a module constant or a base getter when you want to extend the map. To include fixed entries, spread them explicitly. Keep labels and control fields as plain values. Dispatch `optionschange` on the widget when its declarations need to be read again.

```js
const fixed = {speed: {type: "number", min: 1, max: 10}}

class Simulation extends HTMLElement {
  get options() {
    return {
      ...fixed,
      reset: {
        type: "button",
        disabled: this.running && {_: "Stop the simulation first.", de: "Zuerst anhalten."},
      },
    }
  }

  setRunning(running) {
    this.running = running
    this.dispatchEvent(new Event("optionschange", {bubbles: true, composed: true}))
  }

  reset() { this.removeAttribute("speed") }
}
```

### `optionschange`

This event carries no payload. Dispatch it after a change to the set of controls, their labels, available choices or availability. The editor reads the map again and keeps the open state of existing groups.

The editor rechecks the current declarations before a write or a method call. A failing getter prevents the operation.

## Option declaration

`label`, `description` and `placeholder` accept [localized text](editing-configuration.md). A missing label defaults to the key in title case. `hidden: true` removes the control. Set `disabled: true` to disable it, or supply localized text as `disabled` to explain why it is unavailable. A field also accepts `readOnly`. `unit` adds a display label without changing the saved value.

| `type` | Stored value and behavior |
|---|---|
| `text` (default), `textarea`, `password`, `email`, `tel`, `url` | Text. Use `minlength` and `maxlength` for length limits and `pattern` for an input pattern. |
| `checkbox`, `switch` | Boolean. `inverted: true` reverses the presence of a negative attribute. |
| `number`, `range` | Finite number. Use `min`, `max` and `step`, or `steps` for a list of permitted values. |
| `date`, `datetime-local`, `time` | Native input string with optional string `min` and `max` and numeric `step`. |
| `color` | Color string. `swatches` offers suggested colors. |
| `select`, `radio`, `segmented` | A choice from `options`. `select` with `multiple: true` stores an array of strings. |
| `tree` | An array of selected leaf values. |
| `duration` | A number of seconds. |
| `language` | A language tag from the language picker. |
| `reference` | The unique ID of an installed widget. |
| `media` | A URL. `media` selects `image`, `audio` or `video`. `accept` restricts the chooser. |
| `object`, `array` | JSON of the corresponding kind. |
| `button`, `file` | Call a method with no argument or with a `File[]`. See [Action declaration](#action-declaration). |

Choice entries have a string `value` and optional `label` and `description`. A choice without a label displays its value. Set `options` on the choice control itself.

```js
options = {
  mode: {
    type: "segmented",
    options: [{value: "fast", label: "Fast"}, {value: "slow", label: "Slow"}],
  },
}
```

### Values and writes

The drawer reads the widget property. Keep it synchronized with its attribute. The editor uses an explicit `attribute` first, then the matching Lit property mapping, then the lowercase control name. With `attribute: false` it writes only the property. Store changes to authored settings in the DOM for undo and collaboration.

A true checkbox writes an empty attribute and a false checkbox removes it. For `{type: "checkbox", attribute: "no-show-chart", inverted: true}`, checking the box removes the negative attribute. Objects, arrays and multiple selections use JSON. Other values use strings. `null` and an empty string reset a field by removing its attribute.

Native fields use the browser's constraint validation. The editor also checks programmatic writes against the current type, limits and choices. It rejects writes to hidden, disabled or read-only fields, and disallows `style`, `class`, `is`, authoring-only attributes, event handlers and unsafe URLs.

### Specialized options

The widget supplies a property for each option. With Lit, declare duration properties as `Number` in `static properties`. Declare tree selections as `Array`. Declare references as `String`. Use the same reflected attribute names as the options.

The `duration` control stores a number in seconds. Declare `type: "duration"`. The control accepts seconds, `M:SS`, or `H:MM:SS`, with or without fractional seconds. It can display durations of 24 hours or more.

`min`, `max`, and `step` also use seconds. The control rejects invalid and negative values. `null` or a blank value resets the option.

The `tree` control always allows multiple selections. A leaf has a `value` and can have a `label` or `description`. A branch has `children` and can have a `label`. A tree can have up to eight levels and 1,000 entries.

The control stores only leaf values, as a JSON array of strings. A branch shows the selection state of its leaves. If a leaf value occurs more than once, the control uses the first occurrence. The control keeps unknown stored IDs when the user changes a known selection.

```js
options = {
  duration: {type: "duration", min: 0, max: 7200, step: 1},
  permissions: {
    type: "tree",
    options: [
      {label: {_: "Pages"}, children: [
        {value: "read", label: {_: "Read"}},
        {value: "write", label: {_: "Write"}},
      ]},
      {value: "settings", label: {_: "Settings"}},
    ],
  },
}
```

`reference` selects an installed widget by its `id`. The control lists installed widgets in the current document body that match `selector`. The default selector is `"*"`. With `excludeSelf: true`, the list excludes the widget that has the option. This is the default. Each candidate must have a unique ID in the document.

The control uses `aria-label`, `title`, or the tag name, in that order. It adds `#ID` to each label. The control shows a missing or invalid current ID and keeps it until the user clears or replaces it. The authoring tool checks a candidate again when the user selects it.

```js
options = {
  relatedSection: {
    type: "reference", selector: "webwriter-model-training", excludeSelf: true,
    label: {_: "Related section"},
  },
}
```

## Element permissions

Add `permission: true` to an option with `type: "checkbox"` or `type: "switch"`. Use the property name as the key. The name `edit` is reserved for author-only controls. In the **Edit** toolbox, the pencil button toggles content editing, styling, and all editable widget permissions together. Hiding the element from participants disables this button.

```js
class QuizWidget extends LitElementWw {
  static properties = {
    allowHints: {type: Boolean, attribute: "allow-hints", reflect: true},
  }

  options = {
    allowHints: {
      type: "checkbox",
      permission: true,
      label: {_: "Allow hints"},
      description: {_: "Let learners reveal a hint."},
    },
  }

  constructor() {
    super()
    this.allowHints = false
  }
}
```

A selected permission adds an empty attribute to the widget. Clearing the permission removes the attribute. The default attribute name comes from the matching Lit property. If there is no Lit declaration, the authoring tool uses the lowercase property name. If the declaration specifies `attribute`, use the same attribute in the widget. Permissions require a positive attribute. Options with `inverted: true` or `attribute: false` cannot be permissions.

A permission can have a `label` and `description` as `LocalizedText`. Use a [getter](#dynamic-declarations) for changing values such as `hidden`, `disabled`, or `readOnly`. The widget reads the boolean to select which interactions to show. Manage document editing rights and network access separately.

## Action declaration

Declare a `button` or `file` entry in `options` and implement a method with the same name. `icon` names a ribbon icon. `intent` is `"default"` or `"danger"`. Set `confirm` to a localized prompt to require confirmation. Give adjacent buttons the same `buttonGroup` string to join them in a row. A field or a group boundary starts a new row. The [Shortcuts helper](lit.md#shortcuts) reads the optional `shortcut` and `can` fields on buttons.

```js
options = {
  importList: {type: "file", accept: ".json,application/json", multiple: false},
  exportList: {type: "button", label: "Export list"},
  clearList: {type: "button", intent: "danger", confirm: "Clear all items?"},
}

async importList([file]) {
  const items = JSON.parse(await file.text())
  if(!Array.isArray(items) || !items.every(item => typeof item === "string")) {
    throw new Error("Expected a list of strings.")
  }
  return () => this.setAttribute("items", JSON.stringify(items))
}

exportList() {
  return new File([this.getAttribute("items") ?? "[]"], "items.json", {type: "application/json"})
}

clearList() { this.removeAttribute("items") }
```

A button receives no arguments. A file input always passes an array, even for one file. [`accept`](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/accept) filters file choices. Validate the contents before importing. Canceling the chooser leaves the document untouched and skips the method. The widget receives files only for the current call.

For an ordinary action, a returned promise keeps the undo group open until it settles or ten seconds pass. The authoring tool rejects a second action on the same widget while the first action runs.

For a [file import](../guides/conversions.md#add-file-actions), read the `File[]` and validate it before changing the document. Return a synchronous function to make the edit. The editor runs it as one undo step after checking that the widget is still connected, unchanged and editable, and that the action is still available. It ignores late results after ten seconds. An export action can return a `File` or a promise for a `File` for download. Throw an `Error` with a localized message to report invalid input.

See [localized text](editing-configuration.md) for locale matching.
