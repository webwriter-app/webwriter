### Localization (`localizer`, `widgetMsg`)

<!-- library:lit -->
`localizer` loads the catalog of the widget's language and answers `msg()` for the widget's own text. `widgetMsg` does the same for a component inside the widget's shadow tree. Use them with [`@lit/localize`](https://lit.dev/docs/localization/overview/).

Import `localizer` and `widgetMsg` from `@webwriter/lit/localize`. `localizer(this, options)` returns the object that `LitElementWw` expects in `this.localize`: `getLocale()`, `setLocale(tag)`, `msg`, and `loaded`, a promise that settles when the catalog that was asked for last is in or failed. The widget's effective language selects the locale.

| Option | Meaning |
|---|---|
| `sourceLocale` | The language of the source text in the `msg()` calls. |
| `targetLocales` | The languages that have a catalog. |
| `load(locale)` | Imports the catalog of a target locale, such as ``(locale) => import(`./generated/${locale}.js`)``. |
| `prefer` | The widget's own choices among its locales, tried before the likely script and region: `{pt: "pt-PT"}`. |
| `drawer` | Sends `optionschange` after a language change, so that the editor reads declarations again. Set it when texts of declarations are computed with `msg`. |

The module dispatches `localizationerror` on the host with `detail: {locale, error}` when a catalog cannot be loaded.

```ts
import type {MsgFn} from "@lit/localize"
import {LitElementWw} from "@webwriter/lit"
import {localizer, widgetMsg} from "@webwriter/lit/localize"
import {LitElement, html} from "lit"

class WwBadge extends LitElement {
  msg = widgetMsg(this)

  render() {
    return this.msg("Ready")
  }
}

class WwGreeting extends LitElementWw {
  static scopedElements = {"ww-badge": WwBadge}

  static options = {
    loud: {type: Boolean, label: (widget: {msg: MsgFn}) => widget.msg("Greet loudly")},
  }

  static actions = {
    reset: {label: (widget: {msg: MsgFn}) => widget.msg("Reset"), confirm: (widget: {msg: MsgFn}) => widget.msg("Reset the greeting?")},
  }

  static permissions = {
    allowReset: {label: (widget: {msg: MsgFn}) => widget.msg("Learners may reset the greeting")},
  }

  localize = localizer(this, {
    sourceLocale: "en",
    targetLocales: ["de", "fr"],
    load: locale => import(`./generated/${locale}.js`),
    drawer: true,
  })

  msg = this.localize.msg

  reset() {
    this.removeAttribute("loud")
  }

  render() {
    return html`<p>${this.msg("Good morning!")} <ww-badge></ww-badge></p>`
  }
}

customElements.define("ww-greeting", WwGreeting)
```

The text of `static options`, `static actions`, `static optionGroups`, and `static permissions` may be a function of the widget, such as `label: (widget) => widget.msg("Reset")`. This also holds for `description`, `placeholder`, `confirm`, `disabledReason`, and the `label` and `description` of a choice. The editor reads plain maps, so the base class answers these declarations on the instance with the functions asked. A member that the subclass defines itself, such as `get options()`, is left alone. Type the parameter by what the function reads, as in `(widget: {msg: MsgFn})`.

`hidden`, `disabled`, and `readOnly` (where the declaration has it: options and permissions) may be functions of the widget in the same way. A function returns a boolean, and the editor reads the answer when it shows or runs the option or action. Use this to hide an action that has nothing to act on, such as `hidden: (widget) => widget.snapshots.length === 0`. A function that throws counts as `disabled` and `readOnly` but never as `hidden`. After a change of the state that the function reads, dispatch a bubbling `optionschange` event from the widget so that the editor reads the declarations again. See [Options and actions](options-actions.md#function-values).

- Keep `msg` typed as `MsgFn`. The extraction of `@lit/localize-tools` finds a message by the type of the function that is called. [Localize a widget](../guides/localization.md) describes the catalog files.
- Accept any language tag in `setLocale()`. It matches the tag to one of `sourceLocale` and `targetLocales`. It never rejects.
- The first paint is in the source language. The widget renders again when its catalog is in. A widget that must not show the source language first awaits `this.localize.loaded` in `scheduleUpdate()` before its first update.
- A catalog is loaded once per widget class. A catalog that arrives after another language was asked for is dropped.
- A failed load is not cached. The module asks again with the next `setLocale()`, when the browser is online again, and when another instance has loaded the catalog.
- `widgetMsg(this)` asks the surrounding widget for its language, renders the component again when the language changes, and returns the source text outside a widget.
- The module's own text, such as the labels of the Playback buttons, has its own catalogs and follows the widget's language without `localizer`.

<!-- /library -->
<!-- library:vanilla -->
Localization loads the catalog of the widget's language. `LocalizeCore` is in `@webwriter/widget/localize`; the bindings are `useLocalize`, `useLocalize`, `localizeStore`, and `injectLocalize`. The Lit helpers `localizer` and `widgetMsg` build on `@lit/localize`. The other bindings expose the catalog, and the React, Vue, and Angular bindings add a `msg` function.

Pass `sourceLocale`, `targetLocales`, and `load(locale)`. `setLocale(tag)` selects the language. A failed load dispatches `localizationerror`. A component in the shadow tree of another widget asks that widget for its catalog and language with `useWidgetMsg(host)` in React or `injectWidgetMsg()` in Angular. The text of a declaration of the widget may be a function that reads the catalog, as in [Settings](#settings). See [Localization](lit.md#localization-localizer-widgetmsg).

```js
import {widgetLanguage} from "@webwriter/widget"
import {LocalizeCore} from "@webwriter/widget/localize"

// A catalog is a module that exports {templates}. `./de.js`: export const templates = {greeting: "Guten Morgen!"}
class WwGreeting extends HTMLElement {
  static observedAttributes = ["lang"]

  #localize = new LocalizeCore(this, {
    sourceLocale: "en",
    targetLocales: ["de"],
    load: locale => import(`./${locale}.js`),
  })
  #unsubscribe

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = `<p></p>`
  }

  attributeChangedCallback() {
    void this.#localize.setLocale(widgetLanguage(this))
  }

  connectedCallback() {
    this.#localize.connect()
    this.#unsubscribe = this.#localize.subscribe(() => this.#render())
    void this.#localize.setLocale(widgetLanguage(this))
    this.#render()
  }

  disconnectedCallback() {
    this.#unsubscribe?.()
    this.#localize.disconnect()
  }

  #render() {
    const {templates} = this.#localize.getSnapshot()
    this.shadowRoot.querySelector("p").textContent = String(templates?.greeting ?? "Good morning!")
  }
}

customElements.define("ww-greeting", WwGreeting)
```

<!-- /library -->
