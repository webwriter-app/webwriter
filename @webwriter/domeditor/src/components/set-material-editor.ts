import {LitElement, css, html} from "lit"
import type {DomEditor, EmbeddedSave} from "./dom-editor"
import type {BackendDocument} from "../backend-client"
import {t} from "../site-language"

/** A separate editor document keeps application keyboard shortcuts and
 * the authoring iframe independent of the presenter and its live peers. */
export class SetMaterialEditor extends LitElement {
  file: BackendDocument
  save: EmbeddedSave
  provider: string
  private editor?: DomEditor
  private saving = false
  private saved = false
  private closing = false

  static styles = css`
    dialog { box-sizing: border-box; padding: 0; width: 96vw; height: 94dvh; max-height: 100%;
      max-width: 100%; color: #173760; border: 1px solid #8da7c3; border-radius: .6rem; }
    dialog[open] { display: flex; flex-direction: column; }
    dialog::backdrop { background: rgb(7 22 41 / 50%) }
    header { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; padding: .6rem .8rem;
      background: #edf4fc; font: .85rem/1.35 system-ui, sans-serif }
    header div { flex: 1; min-width: min(100%, 16rem); overflow-wrap: anywhere }
    h2 { font-size: 1rem; margin: 0 0 .1rem }
    button { font: inherit; border: 1px solid #8da7c3; background: white; border-radius: .35rem;
      min-height: 2.25rem; padding: .3rem .6rem; color: inherit; cursor: pointer }
    button.primary { color: white; background: #175ba6; border-color: #175ba6 }
    button:disabled { opacity: .6; cursor: default }
    iframe { flex: 1; min-height: 0; width: 100%; border: none }
  `

  protected firstUpdated() {
    this.renderRoot.querySelector("dialog")!.showModal()
    window.addEventListener("beforeunload", this.preventLoss)
  }

  disconnectedCallback() {
    window.removeEventListener("beforeunload", this.preventLoss)
    super.disconnectedCallback()
  }

  private preventLoss = (event: BeforeUnloadEvent) => {
    if(this.editor?.dirty || this.saving) event.preventDefault()
  }

  private ready = async (event: Event) => {
    const frame = event.target as HTMLIFrameElement
    const editor = frame.contentDocument?.querySelector<DomEditor>("dom-editor")
    if(!editor || this.editor) return
    editor.saveHandler = async changes => {
      if(this.saving) throw new Error(t("Saving…"))
      this.saving = true
      this.requestUpdate()
      try {
        await this.save(changes)
        this.saved = true
      }
      finally { this.saving = false; this.requestUpdate() }
    }
    const opened = await editor.loadDocument(this.file.content, {name: this.file.title, format: this.file.format})
    if(opened) {
      this.editor = editor
      editor.addEventListener("dirty-change", () => this.requestUpdate())
      this.requestUpdate()
    }
  }

  private finish = async (save: boolean) => {
    if(this.saving || this.closing) return
    this.closing = true
    try {
      if(this.editor?.dirty) {
        if(save) {
          if(!await this.editor.save()) return
        }
        else if(!window.confirm(t("Discard unsaved changes?"))) return
      }
      this.renderRoot.querySelector("dialog")!.close()
      this.dispatchEvent(new Event("close"))
    }
    finally { this.closing = false }
  }

  render() {
    return html`<dialog aria-labelledby="set-editor-title" @cancel=${(event: Event) => {
      event.preventDefault()
      void this.finish(false)
    }}>
      <header>
        <div><h2 id="set-editor-title">${this.file.title}</h2>
          ${t("Saving creates or updates your draft on {host}. Participants receive a fresh copy.", {host: this.provider})}
        </div>
        <span role="status">${this.saving ? t("Saving…") : this.saved && !this.editor?.dirty ? t("Saved") : ""}</span>
        <button type="button" ?disabled=${this.saving} @click=${() => this.finish(false)}>${t("Close")}</button>
        <button type="button" class="primary" ?disabled=${this.saving || !this.editor} @click=${() => this.finish(true)}>${t("Save and return")}</button>
      </header>
      <iframe title=${t("Edit document")} src=${import.meta.env.BASE_URL + "editor/?set-editor"} @set-editor-ready=${this.ready}></iframe>
    </dialog>`
  }
}

customElements.define("set-material-editor", SetMaterialEditor)
