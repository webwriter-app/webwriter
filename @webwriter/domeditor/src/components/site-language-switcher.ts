import {LitElement, css, html} from "lit"
import {language, languageDirection, setLanguage, siteLanguages, SiteLanguageController, t, type SiteLanguage} from "../site-language"

export class SiteLanguageSwitcher extends LitElement {
  static properties = {label: {type: String}}

  label = ""
  private locale = new SiteLanguageController(this)

  static styles = css`
    :host {display: inline-block; max-inline-size: 100%; font: inherit; color: #536174}
    :host([label]) label {display: flex; flex-wrap: wrap; align-items: center; gap: .5rem}
    select {font: inherit; color: #263142; background: white; border: 1px solid #dfe5ed; border-radius: .35rem; padding: .5rem; max-inline-size: 100%; cursor: pointer; -webkit-user-select: text; user-select: text}
    select:focus-visible {outline: 2px solid #155e9b; outline-offset: 3px}
  `

  render() {
    const locale = language()
    const label = t(this.label || "Choose language")
    return html`<label>
      ${this.label ? html`<span dir=${languageDirection(locale)}>${label}</span>` : ""}
      <select aria-label=${label} dir=${languageDirection(locale)} .value=${locale}
        @change=${(event: Event) => setLanguage((event.target as HTMLSelectElement).value)}>
        ${(Object.keys(siteLanguages) as SiteLanguage[]).map(code => html`
          <option value=${code} lang=${code} dir=${languageDirection(code)} ?selected=${locale === code}>${siteLanguages[code]}</option>`)}
      </select>
    </label>`
  }
}

if(!customElements.get("site-language-switcher")) customElements.define("site-language-switcher", SiteLanguageSwitcher)
