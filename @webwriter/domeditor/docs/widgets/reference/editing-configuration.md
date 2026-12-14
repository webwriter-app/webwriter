# A3. Editing configuration

Declare `editingConfig` in [`package.json`](https://docs.npmjs.com/cli/v11/configuring-npm/package-json/) or export `./editing-config.json`. The authoring tool merges object fields recursively. Inline values have priority over values from the external file.

A key identifies an export with or without its extension. The key `.` supplies package metadata.

```json
{
  "editingConfig": {
    ".": {"label": {"_": "Quiz", "de": "Quiz"}},
    "./widgets/ww-quiz": {"label": "Quiz", "content": "p+", "sharedData": true, "category": {"_": "Practice", "de": "Üben"}},
    "./snippets/answer-sheet": {"category": {"_": "Practice", "de": "Üben"}}
  }
}
```

| Option | Type | Default | Effect |
|---|---|---|---|
| `label` | `LocalizedText` | Member name in title case. For a widget, this omits the part before the first hyphen. | Label in the insertion menu. On `.`, this is the package label. |
| `description` | `LocalizedText` | None. | Member description. On `.`, this is the package description. |
| `category` | `LocalizedText` | None. | Groups widgets and snippets by their category label in the document language. Each submenu takes the position of its first insertable in the package dropdown and the `++` insertion picker. Items with an empty resolved label stay at the top level. |
| `uninsertable` | `boolean` | `false` | Hides the member from the insertion menu. |
| `hoverOutline` | `boolean` | `true` | Set to `false` to hide the editor's dotted hover outline for this widget. Its children keep their own hover feedback. |
| `structuralEditing` | Boolean | False. | Enables [package-defined structural editing](runtime.md#structural-editing) for a widget with editable content. |
| `layout` | `{host?: string, variant?: string, order?: number, preview?: string, viewport?: "infinite", viewportRuntime?: "widget", legacy?: "canvas" &#124; "slides" &#124; "board", legacyPage?: string}` | None. | Offers an insertable widget or snippet in the [layout switcher](#offer-a-full-page-layout). |
| `iconWidget` | `string` | Package icon. | On a snippet, the full widget tag whose [exported icon](distribution.md#exports) appears in the package dropdown. |
| `presentationByParent` | `Record<string, {label: LocalizedText, icon: string}>` | None. | Override a child widget's label and ribbon icon under a direct parent tag. For example, `{"my-deck": {"label": {"_": "Slide", "de": "Folie"}, "icon": "Rectangle"}}`. Other parents and insertion menus keep the child's own label and icon. |
| `dependencies` | `string[]` | `[]` | On a snippet, names of entries in the package's `optionalDependencies` to load when that snippet is inserted. An empty list clears inherited external configuration. If an installed version conflicts with the declared range, insertion reports an error. |
| `compatibleHosts` | `string[]` | `[]` | Lists the full exports of widgets that can host this snippet or widget. |
| `equivalentTo` | `string[]` | `[]` | On a widget, lists the full exports of equivalent widgets for compatibility lookup. |
| `compatibleSnippets` | `{category?: LocalizedText}` | None. | On a widget, generates snippet choices from installed, insertable snippet and widget members. Choosing one places its content inside the host widget. An optional category groups the choices. The host widget owns the generated choice's scoring and links. Dependencies declared by a source snippet are loaded for its generated choice. |
| `group` | `string` | `"flow"` for block widgets. | Content groups separated by spaces. An explicit value replaces the default group. The authoring tool always adds `widget` or `widgetinline`. |
| `movable` | `boolean` | `true` | Set `false` to disable moving or dragging the widget itself and hide the transformation frame's Move control. Its authored children remain editable, and its parent can still be moved. |
| `resize` | `"inline" \| "block" \| "both" \| "none"` | Existing element behavior. | Declares the logical axes the editor may resize. The frame filters handles and enforces the rule during resizing, including groups. For a content-height widget, use `"inline"` and CSS `block-size: auto`. |
| `inline` | `boolean` | `false` | Makes a [phrasing](https://developer.mozilla.org/en-US/docs/Web/HTML/Guides/Content_categories#phrasing_content) widget in `widgetinline`, without automatically adding `flow`. |
| `content` | `string` | None. The authoring tool treats the widget as one unit. | [Content expression](content-expressions.md) for editable light DOM children. |
| `editableSlots` | `string[]` | `[]` | Names of editable shadow DOM slots. Requires a widget `content` expression. |
| `excludedDescendants` | `string[]` | The widget's own tag name. | Lowercase HTML tag names the editor disallows anywhere in the widget's editable content. An explicit list replaces the default. |
| `isolating` | `boolean` | `true` | Prevents splitting, joining, and partial text selections across the widget boundary. The widget remains selectable as a whole from outside. Use `false` to allow text ranges to cross its authored content. |
| `marks` | `string` | `"_"` | Permitted formatting marks. Use names separated by spaces, `""` for none, or `"_"` for all. |
| `propagateEvents` | `string[]` | `[]` | Types of shadow DOM events that the authoring tool can handle, for example `["keydown"]`. |
| `derivedAttributes` | `string[]` | `[]` | Lowercase attribute names for values regenerated from content, such as a thumbnail. The editor saves and synchronizes them. A refresh that changes only these attributes creates no Undo step and preserves Redo. A batch that also changes authored content remains undoable. |
| `sharedData` | `boolean` | `false` | Enables [scoped data](data.md) in a direct `script[slot="data"]` child. |
| `importFormats` | `string[]` | `[]` | File format keys that the widget's `convertFrom` handlers support. Extensions and media types only, never HTML tag names. |
| `exportFormats` | `string[]` | `[]` | File format keys that the widget's `convertTo` handlers support. Extensions and media types only, never HTML tag names. |

See [Widget and snippet relationships](distribution.md#widget-and-snippet-relationships) for the reference format and matching rules.

`LocalizedText` is a string or a locale map such as `{"en": "Answer", "de": "Antwort", "_": "Answer"}`. The authoring tool tries the exact locale first. It then tries the language. It uses `_` as the default.

Marks use element names such as `b`, `i`, `a`, and `span` for text styles. The configuration controls how authors edit the current document.

## Offer a full-page layout

Set `layout` on an insertable widget or snippet. A widget uses its own tag. A snippet must name its `host` and contain exactly one instance of that widget from the same package. The editor uses the member's localized label. To offer several views of the same host, give each additional layout a distinct `variant` string and return that value from [`layoutState.variant`](runtime.md#layout-widgets) when the view is active. The default view omits `variant`. The switcher shows Document first, then layouts in ascending numeric `order`. Unordered entries follow in discovery order. The switcher includes layouts from the catalog. Choosing one installs its package and any required snippet dependencies before applying the layout. Installed packages take precedence over other versions. On first use the standalone editor installs Tasks and Pages by default. Removing either in the package manager keeps it uninstalled until you choose to install it again or select one of its layouts.

```json
{
  "exports": {
    "./widgets/my-deck.js": "./dist/my-deck.js",
    "./widgets/my-slide.js": "./dist/my-slide.js",
    "./snippets/slides.html": "./snippets/slides.html",
    "./layouts/slides.svg": "./assets/slides.svg"
  },
  "editingConfig": {
    "./widgets/my-deck": {"content": "my-slide+"},
    "./widgets/my-slide": {"content": "flow*", "uninsertable": true},
    "./snippets/slides": {"label": "Slides", "layout": {"host": "my-deck", "preview": "./layouts/slides.svg"}}
  }
}
```

For this example, put `<my-deck><my-slide></my-slide></my-deck>` in the snippet. Expose the [active slide](runtime.md#layout-widgets) for free positioning. Choosing the layout makes the host the document root. The outer page stays fixed on screen. Handle overflow inside the widget or its panels. In a new document, you can switch layouts until the first edit. The initial choice and subsequent switches leave the document clean, even when a snippet provides starter content. Undo starts with the first edit. Choosing **Document** during setup restores a blank page. After editing, **Document** keeps the widget and its content in the flow.

For an unbounded canvas, put `viewport` on the widget's own layout entry and return the host from [`editingSurface`](runtime.md#layout-widgets).

```json
{
  "./widgets/my-canvas": {
    "content": "flow*",
    "layout": {"viewport": "infinite", "viewportRuntime": "widget", "preview": "./layouts/canvas.svg"}
  }
}
```

Omit `viewport` for a bounded surface such as a slide. A snippet can supply the card for a layout, but the widget declaration determines the viewport when the document is reopened or exported.

Set `viewportRuntime` to `"widget"` only if the widget supplies a [viewport controller](runtime.md#viewport-controller) and initializes its own reader. This prevents a second viewer from loading on export. Older infinite layouts can continue using the editor's viewer.

For a structured widget such as Board, declare `"content": "section*"` and `"structuralEditing": true` on the widget. Implement [structural editing](runtime.md#structural-editing) and supply the block, full-page and print styles in the package. A snippet can supply the initial column.

**Migrating native layouts.** Only a package that understands a former built-in format should declare `legacy` on its default layout. A deck declares `"legacy": "slides"` and `"legacyPage": "my-slide"`, naming another widget in the same package. The editor uses the installed package when opening recognized native documents. It leaves unsupported markup in the native layout. New documents and saved defaults resolve to the registered widget or snippet. The layout preference identifies a host and optional variant across package upgrades.

The optional `preview` names a package export targeting an SVG file. Use a self-contained SVG with a `viewBox`, a transparent background and no fixed pixel dimensions. Both layout pickers load the file as an image. The editor supplies the frame, label, selection highlight and compact icon. This example uses the colors and proportions of the built-in Slides card.

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 76" preserveAspectRatio="xMidYMid meet">
  <rect x="24" y="12" width="100" height="56" rx="2" fill="#e5eef7" stroke="#b8c8d9"/>
  <rect x="20" y="8" width="100" height="56" rx="2" fill="white" stroke="#b8c8d9"/>
  <rect x="28" y="15" width="62" height="5" rx="2.5" fill="#9db4ca"/>
  <rect x="82" y="29" width="30" height="27" rx="2" fill="#d4e3f1"/>
</svg>
```

## Edit content in named slots

Declare `editableSlots` on a widget export to edit independently projected regions, such as the two faces of a card.

```json
{
  "editingConfig": {
    "./widgets/ww-card": {
      "content": "flow+",
      "editableSlots": ["front", "back"]
    }
  }
}
```

In the shadow tree, render `<slot name="front"></slot>` and `<slot name="back"></slot>` inside the corresponding faces. In authored HTML, put matching `slot` attributes on the widget's direct children.

```html
<ww-card>
  <p slot="front">Question</p>
  <p slot="back">Answer</p>
</ww-card>
```

Keep the blocks for each slot together in light DOM order. Each contiguous run is an editing boundary for text selection, Select All, and block deletion. When insertion, paste, or a block split creates a direct child in that run, WebWriter gives it the destination `slot` attribute. The widget's `content` expression still governs which children are allowed.

Provide an empty slotted paragraph in a new blank region so authors can place the caret there. The widget controls which face is visible and how authors switch between faces.

## Restrict placement and movement

Constrain placement through the receiving element's `content` expression and the child's `group` membership. For a structural child, use an explicit `group: ""` to remove the default `flow` membership, and name the child type in the parent's content expression. The document body and other `flow` containers then reject that child.

The editor adds every block widget type to the `widget` group, including structural children. A `widget*` content expression accepts any member of that group, subject to descendant exclusions. Use `flow*` for general document content and explicit types or custom groups for structured content. Set `uninsertable` to hide the member in the insertion menu.

`excludedDescendants` adds a placement rule throughout editable light DOM. By default, a quiz cannot contain another quiz, even through a prompt widget that accepts `flow*`. To also exclude tables, set `"excludedDescendants": ["ww-quiz", "table"]` on the quiz export. Use `"excludedDescendants": []` to allow recursive nesting wherever the `content` expression permits it. The editor applies these rules to new placements and preserves existing document content during normalization.

Set `movable: false` when the editor must not move or drag that element. This disables its native editor drag handle and the transformation frame's Move affordance. It does not lock the authored content or prevent moving the containing widget. Other editing permissions remain independent.

For example, a timeline accepts event children by type, while events stay out of general flow content and reorder through their dates rather than manual movement:

```json
{
  "editingConfig": {
    "./widgets/webwriter-timeline": {
      "content": "webwriter-timeline-event*",
      "resize": "inline"
    },
    "./widgets/webwriter-timeline-event": {
      "group": "",
      "content": "h2 flow+",
      "movable": false,
      "resize": "none",
      "uninsertable": true
    }
  }
}
```

The event's own [content expression](content-expressions.md) requires a leading title heading and one or more body elements. Another container can accept events by deliberately naming their type or a group they belong to. Use a [migration](../guides/migrations.md) when changing an existing package's authored representation.

## Declare resize axes

`resize` controls which logical dimensions the editor may resize. It does not set CSS dimensions or prevent the widget from growing as its content changes.

| Value | Editor resizing |
|---|---|
| Omitted | Keeps the usual behavior for the element and document layout. |
| `"inline"` | Permits the inline axis only. In horizontal writing, this changes width while content determines height. |
| `"block"` | Permits the block axis only. In horizontal writing, this changes height. |
| `"both"` | Permits both axes, subject to the usual layout, size and aspect-ratio constraints. |
| `"none"` | Disables editor resizing of this element. Content and responsive styles can still change its size. |

The axes follow the widget's computed `writing-mode`. In vertical writing, the inline axis is vertical and the block axis is horizontal. The editor filters resize handles and enforces the rule during the gesture; group resizing also respects each member's rule.

For a widget that should resize horizontally and flow vertically in ordinary horizontal writing, declare `resize: "inline"` and let its CSS use `block-size: auto`. Avoid a fixed block size that would stop the content from determining its height. The timeline example above uses this rule on the parent and `resize: "none"` on its individual events.

See [Handle selection & input](../guides/focus.md) for native editor drag handles, capture selection, insertion focus and the `selectionStates` runtime property. `selectionStates` belongs on the element instance, not in `editingConfig`.

## Advertise file formats

Declare `importFormats` and `exportFormats` in the widget's export entry. Package tools can read these fields before they load the widget. Use a file extension such as `.js` or `.h5p`, or a [media type](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/MIME_types) such as `text/javascript`. Use the same keys in the matching [runtime conversion map](runtime.md#conversions). An extension can identify the format when a file has no media type.

These lists contain file formats only. A key of a conversion map that is a lowercase HTML tag name, such as `ul`, is an HTML conversion. The runtime map declares it, and these lists do not. A tag name or a wildcard such as `image/*` in a list is invalid, and the Develop drawer reports it.

```json
{
  "editingConfig": {
    "./widgets/ww-code": {
      "importFormats": ["text/javascript", ".js"],
      "exportFormats": ["text/javascript"]
    }
  }
}
```

An inline list replaces the corresponding list from `./editing-config.json`. Use an empty list to clear an inherited declaration.
