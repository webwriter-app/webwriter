import {LitElement, css, html, nothing} from "lit"
import {editorInteractionStyles} from "./editor-interaction.styles"
import {keyboardIcon} from "../keyboard-icons"
import {parseReference} from "../document-viewer.js"
import {linkKindFromAttributes, linkKindOptions, normalizeLinkHref, type AttachmentMediaPreview, type AttachmentSelectionState, type AttachmentSource, type InputLinkKind, type LinkEdit, type LinkSelectionState} from "../links"
import {t, SiteLanguageController} from "../site-language"

type LinkTarget = {href: string, label: string}
type ReferenceValue = LinkTarget & {data: string}
type LinkHistory = {urls: string[], references: ReferenceValue[]}
type ReferenceDraft = {
  title: string, authors: string, year: string, source: string, type: string,
  publisher: string, doi: string, locator: string, href: string,
}
const emptyReference = (): ReferenceDraft => ({
  title: "", authors: "", year: "", source: "", type: "book", publisher: "", doi: "", locator: "", href: "",
})
export const linkHistoryKey = "webwriter.link-history.v1"
const historyLimit = 100
const validHref = (href: unknown): href is string => {
  return typeof href === "string" && normalizeLinkHref(href) !== null
}

/** DOM-backed link choices with a disposable, local history of used sources. */
export class LinkKeyboard extends LitElement {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    state: {attribute: false}, error: {type: String},
    search: {state: true}, webHref: {state: true}, referenceSearch: {state: true},
    openNewTab: {state: true}, history: {state: true},
    reference: {state: true}, referenceDetails: {state: true},
    validationError: {state: true}, dialogOpen: {state: true},
    attachment: {attribute: false}, attachmentBusy: {type: Boolean},
  }
  static styles = css`
    ${editorInteractionStyles}
    :host {
      display: block; box-sizing: border-box; width: min(100%, 760px); height: 280px;
      margin-inline: auto; padding: .45rem .6rem max(.45rem, env(safe-area-inset-bottom, 0px));
      color: #26313d; background: #f2f4f7; border: 1px solid #c9d0d9;
      border-radius: .55rem .55rem 0 0; box-shadow: 0 -3px 14px rgb(25 35 48 / 20%);
      font: 400 .8rem/1.25 system-ui, sans-serif;
    }
    * { box-sizing: border-box; }
    section { display: flex; flex-direction: column; gap: .35rem; height: 100%; min-height: 0; }
    .header, .row, .actions { display: flex; align-items: center; gap: .35rem; flex-wrap: wrap; }
    .header { flex-wrap: nowrap; justify-content: space-between; }
    h2 { margin: 0; font-size: .88rem; font-weight: 650; }
    button, input, select { min-width: 0; color: inherit; border: 1px solid #c5cdd7; border-radius: .32rem; background: #fff; font: inherit; }
    button { min-height: 2rem; padding: .25rem .5rem; cursor: pointer; touch-action: manipulation; }
    button:hover { background: #e8edf3; }
    button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid #286bb3; outline-offset: 1px; }
    button[aria-pressed="true"] { color: #fff; border-color: #315f91; background: #315f91; }
    .close { display: grid; place-items: center; flex-shrink: 0; width: 2rem; padding: .25rem; border: 0; background: transparent; }
    .close svg, .bar-action svg { width: 1.15rem; height: 1.15rem; }
    .panel { display: flex; flex-direction: column; flex: 1; min-height: 0; gap: .35rem; }
    .field { display: flex; flex-direction: column; gap: .2rem; min-width: 0; flex: 1 1 calc(50% - .2rem); }
    .field.wide { flex-basis: 100%; }
    input, select { width: 100%; min-height: 2rem; padding: .3rem .45rem; }
    label.check { display: inline-flex; align-items: center; gap: .3rem; white-space: nowrap; }
    label.check input { width: auto; min-height: auto; }
    .web-label-row, .web-options { display: flex; align-items: center; gap: .5rem; }
    .web-label-row { min-height: 1.5rem; }
    .web-options { margin-inline-start: auto; }
    .search-bar { position: relative; }
    .search-bar input { padding-inline-end: 2.5rem; }
    .bar-action { position: absolute; inset-block: 0; inset-inline-end: 0; display: grid; place-items: center; width: 2.15rem; padding: .25rem; border-radius: 0 .32rem .32rem 0; }
    .targets { flex: 1; min-height: 0; overflow: auto; }
    .targets [role="listitem"] + [role="listitem"] { margin-top: .25rem; }
    .target { display: flex; flex-direction: column; width: 100%; text-align: left; }
    .target span, .target small { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .target small { opacity: .75; }
    .empty { color: #667488; padding: .5rem 0; }
    .actions { justify-content: flex-end; margin-top: .35rem; }
    .attachment-controls { overflow: auto; padding: 2px; }
    .attachment-controls label { margin-top: .35rem; }
    .attachment-filename { overflow-wrap: anywhere; }
    dialog { width: min(560px, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); overflow: auto; padding: 1rem; border: 1px solid #c9d0d9; border-radius: .55rem; color: inherit; background: #f2f4f7; font: inherit; }
    dialog::backdrop { background: rgb(25 35 48 / 35%); }
    dialog h2 { margin-bottom: .75rem; }
    dialog .row + .row { margin-top: .35rem; }
  `

  state: LinkSelectionState | null = null
  attachment: AttachmentSelectionState | null = null
  attachmentBusy = false
  error = ""
  validationError = ""
  search = ""
  webHref = ""
  referenceSearch = ""
  openNewTab = true
  history: LinkHistory = {urls: [], references: []}
  referenceDetails = false
  reference = emptyReference()
  dialogOpen = false
  #stateIdentity = ""
  #pendingEdit: LinkEdit | null = null

  connectedCallback() {
    super.connectedCallback()
    this.#readHistory()
    window.addEventListener("storage", this.#onStorage)
  }
  disconnectedCallback() {
    window.removeEventListener("storage", this.#onStorage)
    this.renderRoot.querySelector<HTMLDialogElement>("dialog")?.close()
    super.disconnectedCallback()
  }
  willUpdate(changed: Map<string, unknown>) {
    if(changed.has("state")) this.#syncState()
  }
  async focusInput() {
    await this.updateComplete
    if(!this.isConnected || this.closest("[hidden]")) return
    if(this.attachment) this.renderRoot.querySelector<HTMLInputElement>("#attachment-file")?.focus({preventScroll: true})
    else if(this.state?.active) this.renderRoot.querySelector<HTMLInputElement>("#link-search")?.focus({preventScroll: true})
  }

  updated(changed: Map<string, unknown>) {
    if(!this.attachment && changed.has("state") && this.state?.active && !this.state.href && !(changed.get("state") as LinkSelectionState | null)?.active) {
      void this.focusInput()
    }
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>("dialog")
    if(this.dialogOpen && dialog && !dialog.open) dialog.showModal()
    else if(!this.dialogOpen && dialog?.open) dialog.close()
  }

  render() {
    if(this.attachment) return this.#renderAttachment(this.attachment)
    if(!this.state?.active) return nothing
    const kind = this.#kind()
    const title = t(linkKindOptions[kind].label)
    const label = kind === "link" ? t("Web address") : kind === "cross-reference" ? t("Cross reference") : t("Citation")
    const inputLabel = kind === "link" ? label : kind === "cross-reference" ? t("Search cross references") : t("Search citations")
    const linkError = (kind === "link" ? this.validationError : "") || this.error
    const query = kind === "link" ? this.webHref : kind === "cross-reference" ? this.search : this.referenceSearch
    const values = this.#values(kind).filter(value => `${value.label} ${value.href} ${"data" in value ? value.data : ""}`.toLowerCase().includes(query.trim().toLowerCase()))
    return html`<section aria-label=${t("{label} keyboard", {label: title})} @keydown=${this.#onKeydown}>
      <div class="header"><h2>${title}</h2>${this.#renderCloseButton(kind)}</div>
      ${linkError && !this.dialogOpen ? html`<div role="alert">${t(linkError)}</div>` : nothing}
      <div id="link-panel" class="panel">
        <div class="web-label-row"><label for="link-search">${label}</label>
          ${kind === "link" && !this.state?.plainOnly ? html`<div class="web-options" role="group" aria-label=${t("Link options")}>
            <label class="check"><input type="checkbox" .checked=${this.openNewTab} @change=${(event: Event) => this.openNewTab = (event.target as HTMLInputElement).checked}>${t("Open in new tab")}</label>
          </div>` : nothing}
        </div>
        <div class="search-bar"><input id="link-search" type="search" aria-label=${inputLabel}
          placeholder=${kind === "link" ? t("Search or enter a web address") : kind === "cross-reference" ? t("Search document targets") : t("Search citations")}
          .value=${query} @input=${(event: Event) => this.#setQuery((event.target as HTMLInputElement).value, kind)}
          @keydown=${(event: KeyboardEvent) => this.#enterToApply(event, () => kind === "link" ? this.#applyWeb() : values[0] && this.#select(values[0], kind))}>
          <button class="bar-action" type="button" aria-label=${kind === "citation" ? t("Add citation") : kind === "link" ? t("Apply web link") : t("Apply cross reference")}
            title=${kind === "citation" ? t("Add citation") : t("Apply link")}
            ?disabled=${kind === "cross-reference" && !values.length}
            @pointerdown=${this.#keepSelection} @click=${() => kind === "citation" ? this.#openReferenceDialog() : kind === "link" ? this.#applyWeb() : values[0] && this.#select(values[0], kind)}>
            ${keyboardIcon(kind === "citation" ? "Plus" : "ArrowRight")}
          </button>
        </div>
        <div class="targets" role="list" aria-label=${t("{label} suggestions", {label})}>
          ${values.length ? values.map(value => html`<div role="listitem"><button class="target" type="button" title=${value.href}
            aria-pressed=${String(this.state?.href === value.href)} @pointerdown=${this.#keepSelection} @click=${() => this.#select(value, kind)}>
            <span>${value.label}</span>${value.label !== value.href ? html`<small>${value.href}</small>` : nothing}
          </button></div>`) : html`<div class="empty">${kind === "citation" ? t("No matching citations") : kind === "link" ? t("No matching recent addresses") : t("No matching targets")}</div>`}
        </div>
      </div>
      <dialog aria-labelledby="reference-heading" @cancel=${(event: Event) => { event.preventDefault(); this.dialogOpen = false }}
        @close=${() => this.dialogOpen = false}>
        <h2 id="reference-heading">${t("Add citation")}</h2>
        ${this.validationError || this.error ? html`<div role="alert">${t(this.validationError || this.error)}</div>` : nothing}
        <div class="row">${this.#input("Title", "title", true)}${this.#input("Authors", "authors")}${this.#input("Year", "year")}
          ${this.#input("Link (optional)", "href")}${this.#input("Page or location", "locator")}</div>
        ${this.referenceDetails ? html`<div class="row">
          <label class="field">${t("Source type")}<select aria-label=${t("Source type")} .value=${this.reference.type}
            @change=${(event: Event) => this.#setReference("type", (event.target as HTMLSelectElement).value)}>
            <option value="book">${t("Book")}</option><option value="article-journal">${t("Journal article")}</option><option value="article">${t("Article")}</option>
            <option value="chapter">${t("Book chapter")}</option><option value="webpage">${t("Web page")}</option><option value="report">${t("Report")}</option>
            <option value="thesis">${t("Thesis")}</option><option value="paper-conference">${t("Conference paper")}</option><option value="other">${t("Other")}</option>
          </select></label>${this.#input("Publisher", "publisher")}${this.#input("Container source", "source")}${this.#input("DOI", "doi")}
        </div>` : nothing}
        <div class="actions"><button type="button" aria-expanded=${String(this.referenceDetails)} @click=${() => this.referenceDetails = !this.referenceDetails}>${t("More details")}</button>
          <button type="button" @click=${() => this.dialogOpen = false}>${t("Cancel")}</button>
          <button type="button" @click=${this.#applyReference}>${t("Add citation")}</button></div>
      </dialog>
    </section>`
  }

  #renderAttachment(attachment: AttachmentSelectionState) {
    return html`<section aria-label=${t("Attachment keyboard")} @keydown=${this.#onKeydown}>
      <div class="header">
        <h2>${t("Attachment")}</h2>${this.#renderCloseButton("attachment")}
      </div>
      ${this.error ? html`<div role="alert">${t(this.error)}</div>` : nothing}
      ${this.attachmentBusy ? html`<div role="status">${t("Preparing attachment…")}</div>` : nothing}
      <div class="panel attachment-controls">
        ${attachment.filename ? html`<div class="attachment-filename">${t("Attached file")} <strong>${attachment.filename}</strong></div>` : nothing}
        <label for="attachment-file">${t("Local file")}</label>
        <input id="attachment-file" type="file" ?disabled=${this.attachmentBusy} @change=${(event: Event) => {
          const input = event.currentTarget as HTMLInputElement
          const file = input.files?.[0]
          input.value = ""
          if(file) this.#attach({file})
        }}>
        <label for="attachment-media">${t("Media in this document")}</label>
        ${attachment.media.length ? html`<form class="row" @submit=${(event: SubmitEvent) => {
          event.preventDefault()
          const select = this.renderRoot.querySelector<HTMLSelectElement>("#attachment-media")
          if(select?.value) this.#attach({mediaId: select.value})
        }}>
          <select class="field" id="attachment-media" ?disabled=${this.attachmentBusy}>
            ${attachment.media.map(media => html`<option value=${media.id}>${media.label}</option>`)}
          </select>
          <button type="button" ?disabled=${this.attachmentBusy} @pointerdown=${this.#keepSelection}
            @click=${this.#previewAttachmentMedia}>${t("Preview")}</button>
          <button type="submit" ?disabled=${this.attachmentBusy}>${t("Attach media")}</button>
        </form>` : html`<div class="empty" id="attachment-media">${t("No media sources available")}</div>`}
      </div>
    </section>`
  }

  #renderCloseButton(kind: InputLinkKind | "attachment") {
    const label = t({
      link: "Close link keyboard",
      "cross-reference": "Close cross reference keyboard",
      citation: "Close citation keyboard",
      attachment: "Close attachment keyboard",
    }[kind])
    return html`<button class="close" type="button" aria-label=${label} title=${label}
      @pointerdown=${this.#keepSelection} @click=${this.#close}>${keyboardIcon("Reject")}</button>`
  }

  #attach(source: AttachmentSource) {
    if(this.attachmentBusy || !this.attachment) return
    this.dispatchEvent(new CustomEvent("attachment-command", {
      detail: {identity: this.attachment.identity, ...source}, bubbles: true, composed: true,
    }))
  }

  #previewAttachmentMedia = () => {
    const mediaId = this.renderRoot.querySelector<HTMLSelectElement>("#attachment-media")?.value
    if(this.attachmentBusy || !this.attachment || !mediaId) return
    this.dispatchEvent(new CustomEvent<AttachmentMediaPreview>("attachment-media-preview", {
      detail: {identity: this.attachment.identity, mediaId}, bubbles: true, composed: true,
    }))
  }

  #input(label: string, key: keyof ReferenceDraft, wide = false) {
    return html`<label class="field ${wide ? "wide" : ""}">${t(label)}<input aria-label=${t(label)} .value=${this.reference[key]}
      placeholder=${key === "authors" ? t("Smith, Alex; Organization") : key === "year" ? "2024" : ""}
      @input=${(event: Event) => this.#setReference(key, (event.target as HTMLInputElement).value)}
      @keydown=${(event: KeyboardEvent) => this.#enterToApply(event, () => this.#applyReference())}></label>`
  }
  #setReference(key: keyof ReferenceDraft, value: string) { this.validationError = ""; this.reference = {...this.reference, [key]: value} }
  #kind(): InputLinkKind {
    return this.state?.kind ?? (this.state ? linkKindFromAttributes(this.state.attributes, this.state.href) : "link")
  }
  #setQuery(value: string, kind = this.#kind()) {
    if(kind === "link") this.webHref = value
    else if(kind === "cross-reference") this.search = value
    else this.referenceSearch = value
  }
  #openReferenceDialog() {
    this.reference = {...emptyReference(), title: this.referenceSearch}
    this.referenceDetails = false
    this.validationError = ""
    this.dialogOpen = true
  }

  #syncState() {
    const state = this.state
    if(state?.active) this.#rememberState(state)
    const nextIdentity = state?.identity ?? ""
    if(nextIdentity === this.#stateIdentity) return
    this.#stateIdentity = nextIdentity
    const applied = !!state && !!this.#pendingEdit && state.href === this.#pendingEdit.href
    this.#pendingEdit = null
    this.validationError = ""
    this.dialogOpen = false
    if(!state) return
    if(!applied) this.search = ""
    this.webHref = state.href && !state.href.startsWith("#") ? state.href : ""
    this.referenceSearch = parseReference(state.attributes["data-reference"] ?? "")?.title ?? (applied ? this.referenceSearch : "")
    this.openNewTab = state.attributes.target === "_blank" || (!state.href && !state.attributes.target)
  }
  #values(kind = this.#kind()): Array<LinkTarget | ReferenceValue> {
    if(kind === "cross-reference") return [...new Map((this.state?.targets ?? []).map(target => [target.href, target])).values()]
    if(kind === "link") return this.history.urls.map(href => ({href, label: href}))
    return [...new Map([...this.history.references, ...(this.state?.references ?? [])].map(reference => [reference.href, reference])).values()]
  }
  #select(value: LinkTarget | ReferenceValue, kind = this.#kind()) {
    if(kind === "link") { this.webHref = value.href; this.#applyWeb(); return }
    const attributes = this.#currentAttributes()
    attributes["data-reference"] = "data" in value ? value.data : null
    attributes["data-reference-locator"] = value.href === this.state?.href ? this.state.attributes["data-reference-locator"] ?? null : null
    this.#setQuery(value.label)
    this.#apply(value.href, attributes)
  }
  #currentAttributes(): Record<string, string | null> {
    const attributes = Object.fromEntries(Object.entries(this.state?.attributes ?? {}).filter(([name]) => name !== "href"))
    if(!this.state?.href && !attributes.target) {
      attributes.target = "_blank"
      attributes.rel = [...new Set([...(attributes.rel ?? "").split(/\s+/).filter(Boolean), "noopener", "noreferrer"])].join(" ")
    }
    return attributes
  }
  #applyWeb() {
    if(this.state?.plainOnly) { this.#apply(this.webHref.trim(), {}); return }
    const attributes = this.#currentAttributes()
    attributes["data-reference"] = null
    attributes["data-reference-locator"] = null
    if(this.openNewTab !== (attributes.target === "_blank")) {
      attributes.target = this.openNewTab ? "_blank" : null
      if(this.openNewTab) {
        const rel = new Set((attributes.rel ?? "").split(/\s+/).filter(Boolean))
        rel.add("noopener"); rel.add("noreferrer")
        attributes.rel = [...rel].join(" ")
      }
    }
    this.#apply(this.webHref.trim(), attributes)
  }
  #applyReference() {
    const fields = this.reference
    if(!fields.title.trim()) { this.validationError = "Enter a title for the reference."; return }
    if(fields.year && !/^\d{1,4}$/.test(fields.year.trim())) { this.validationError = "Enter a valid year."; return }
    const data: Record<string, unknown> = {type: fields.type || "book", title: fields.title.trim()}
    if(fields.source) data["container-title"] = fields.source
    if(fields.publisher) data.publisher = fields.publisher
    if(fields.doi) data.DOI = fields.doi
    if(fields.authors.trim()) data.author = fields.authors.split(";").map(name => name.trim()).filter(Boolean).map(name => {
      const comma = name.indexOf(",")
      return comma >= 0 ? {family: name.slice(0, comma).trim(), given: name.slice(comma + 1).trim()} : {literal: name}
    })
    if(fields.year.trim()) data.issued = {"date-parts": [[Number(fields.year)]]}
    const href = fields.href.trim() || `#ref-${crypto.randomUUID()}`
    if(!validHref(href)) { this.validationError = "Enter a valid reference address."; return }
    const attributes = this.#currentAttributes()
    attributes["data-reference"] = JSON.stringify(data)
    attributes["data-reference-locator"] = fields.locator || null
    this.referenceSearch = data.title as string
    this.#apply(href, attributes)
  }
  #apply(href: string, attributes: Record<string, string | null>) {
    const normalized = normalizeLinkHref(href)
    if(normalized === null) { this.validationError = "Enter a valid address."; return }
    href = normalized
    this.validationError = ""
    if(this.#kind() === "link") this.webHref = href
    if(this.dialogOpen && this.reference.href.trim()) this.reference = {...this.reference, href}
    this.#pendingEdit = {identity: this.state?.identity ?? "", href, attributes, kind: this.#kind()}
    this.dispatchEvent(new CustomEvent("link-keyboard-command", {detail: this.#pendingEdit, bubbles: true, composed: true}))
  }

  #readHistory() {
    if(import.meta.env.MODE === "reader") return
    try {
      const data = JSON.parse(localStorage.getItem(linkHistoryKey) ?? "null")
      this.history = {
        urls: Array.isArray(data?.urls) ? [...new Set<string>(data.urls.filter((href: unknown) => validHref(href) && !href.startsWith("#")))].slice(0, historyLimit) : [],
        references: Array.isArray(data?.references) ? data.references.filter((reference: ReferenceValue) => reference && validHref(reference.href)
          && typeof reference.label === "string" && typeof reference.data === "string" && parseReference(reference.data)).slice(0, historyLimit) : [],
      }
    } catch { /* Keep session history usable when persistent storage is unavailable. */ }
  }
  #rememberState(state: LinkSelectionState) {
    if(import.meta.env.MODE === "reader") return
    if(!validHref(state.href)) return
    this.#readHistory()
    const data = parseReference(state.attributes["data-reference"] ?? "")
    const urls = state.href.startsWith("#") ? this.history.urls : [state.href, ...this.history.urls.filter(href => href !== state.href)].slice(0, historyLimit)
    const references = data ? [{href: state.href, label: data.title, data: JSON.stringify(data)}, ...this.history.references.filter(reference => reference.href !== state.href)].slice(0, historyLimit) : this.history.references
    const history = {urls, references}
    if(JSON.stringify(history) === JSON.stringify(this.history)) return
    this.history = history
    try { localStorage.setItem(linkHistoryKey, JSON.stringify(history)) } catch { /* Editing remains available when storage is blocked or full. */ }
  }
  #onStorage = (event: StorageEvent) => { if(event.key === linkHistoryKey || event.key === null) this.#readHistory() }
  #enterToApply(event: KeyboardEvent, apply: () => void) {
    if(event.key !== "Enter" || event.isComposing) return
    event.preventDefault(); apply()
  }
  #onKeydown(event: KeyboardEvent) {
    if(event.key !== "Escape") return
    event.preventDefault(); event.stopPropagation()
    if(this.dialogOpen && !this.attachment) this.dialogOpen = false
    else this.#close()
  }
  #close() { this.dispatchEvent(new CustomEvent("link-keyboard-close", {bubbles: true, composed: true})) }
  #keepSelection(event: PointerEvent) { event.preventDefault() }
}
if(!customElements.get("dom-editor-link-keyboard")) customElements.define("dom-editor-link-keyboard", LinkKeyboard)
