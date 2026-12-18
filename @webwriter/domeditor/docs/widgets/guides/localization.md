# Localize a widget

A widget can use its own language setting or the language of the document. It can update the text when the language changes. The authoring tool can translate option and action labels while the saved values stay the same.

![Document language maps to translated widget text](../../images/widgets/localization.svg)

<!-- live-example: Localized greeting -->

```js vanilla
class LocalizedGreeting extends HTMLElement {
  static observedAttributes = ["lang"]

  constructor() {
    super()
    this.attachShadow({mode: "open"})
  }

  connectedCallback() {
    this.render()
  }

  attributeChangedCallback() {
    this.render()
  }

  render() {
    const german = this.lang.toLowerCase().startsWith("de")
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        section { display: grid; justify-items: start; gap: .5rem; padding: .75rem; border: 1px solid #b8c7d6; border-radius: .5rem; }
      </style>
      <section lang="${german ? "de" : "en"}">
        <strong>${german ? "Guten Morgen!" : "Good morning!"}</strong>
        <button type="button">${german ? "Sprache wechseln" : "Change language"}</button>
      </section>`
    this.shadowRoot.querySelector("button").addEventListener("click", () =>
      this.lang = german ? "en" : "de")
  }
}

customElements.define("ww-localized-greeting", LocalizedGreeting)
```

```html
<ww-localized-greeting lang="en"></ww-localized-greeting>
```

<!-- /live-example -->

<!-- library:vanilla -->
Read the nearest [`lang`](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/lang) attribute on the widget or one of its ancestors.

```js
const locale = this.closest("[lang]")?.getAttribute("lang") || "en"
const language = locale.toLowerCase().split("-")[0]
const downloadLabel = language === "de" ? "Herunterladen" : "Download"
```

Update labels when the language changes on the widget or an ancestor. Call `disconnect()` on the language observer when the widget disconnects.

<!-- /library -->
<!-- library:lit -->
`LitElementWw` provides a reactive `lang` property. It uses the widget's `lang` value if one exists. Otherwise, it uses the language of the nearest ancestor with a language setting. Read `lang` in `render()`.

```js
render() {
  const language = this.lang.toLowerCase().split("-")[0]
  const downloadLabel = language === "de" ? "Herunterladen" : "Download"
  return html`<button>${downloadLabel}</button>`
}
```

Import `html` from `lit`. The base class updates the template when the language changes. In a project that uses [`@lit/localize`](https://lit.dev/docs/localization/overview/), set `this.localize` to `{getLocale, setLocale}` in the constructor.
<!-- /library -->

Use translated labels for the options and actions in the authoring tool.

```js
options = {
  speaker: {type: "text", label: {_: "Speaker", de: "Sprechername"}},
}
```

`LocalizedText` supports a locale, a language, and an `_` fallback. Keep the same option values and attribute names in all languages.

<!-- library:lit optional -->
For a project that uses `@lit/localize`, run `npx @webwriter/build localize`. Build the widget again. The command can also translate snippets and metadata. See the [build commands](../reference/build-test.md).
<!-- /library -->

## Count letters and words with `Intl.Segmenter`

Use the language of the passage for text processing. A French exercise can have German controls. Pass a valid language tag from the passage or its enclosing widget to [`Intl.Segmenter`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter).

```js
function puzzleCells(text, locale) {
  const letters = new Intl.Segmenter(locale, {granularity: "grapheme"})
  return Array.from(letters.segment(text.normalize("NFC")), part => part.segment)
}

function words(text, locale) {
  const segmenter = new Intl.Segmenter(locale, {granularity: "word"})
  return [...segmenter.segment(text)].filter(part => part.isWordLike)
}
```

Word Puzzle uses graphemes so that a letter and its combining accent occupy one cell. For a marking exercise, `words` returns the text and starting `index` of each word, including in languages that use few spaces. Pass the original string when using those offsets to [highlight text](state.md#show-answer-feedback-with-css-highlights). Normalization can change offsets. Before changing how a widget splits text, reopen a saved answer and verify that it still selects the same words.

Try a bilingual card with accented letters, Arabic and Japanese. Choose fallback fonts that cover the scripts. [`font-size-adjust`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/font-size-adjust) can keep the apparent letter size more consistent when a fallback font takes over. Allow enough line height for marks above and below the text. Check the card with its preferred font unavailable and with enlarged text.

## Supported widget locales

Use these BCP 47 tags for WebWriter widget translations. The default localization config, editor language pickers, and widget gallery use the same list.

```text
en-US en-GB en-CA en-AU en-IN fr es de-DE de-AT de-CH pt-PT pt-BR ru it pl
zh-Hans zh-Hant hi ar bn ur id fa ja te tr vi ko bg hr cs da nl et fi el hu ga lv lt mt
ro sk sl sv nb nn is uk sr sq mk bs cnr lb be ca gl ms he
```

New localization configs use `en-US` for the source and the remaining tags for targets. For an existing widget, keep the source locale that describes the original text and use the exact target tags for new translations. Existing document language tags still work.

Use `widget-lang-<tag>` for languages the package actually provides. For example, use `widget-lang-de-AT` for Austrian German. The gallery also recognizes published base tags such as `widget-lang-de` when filtering by a specific German variant.
