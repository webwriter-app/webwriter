import {LitElement, css, html, nothing} from "lit"
import {ribbonIcon} from "../ribbon-icons"
import {mediaSearchKinds, searchMedia, type MediaSearchKind, type MediaSearchLicense, type MediaSearchResult} from "../media-search"
import {t, SiteLanguageController} from "../site-language"

const kindLabels: Record<MediaSearchKind, string> = {image: "Images", audio: "Audio", video: "Video"}
const kindIcons: Record<MediaSearchKind, string> = {image: "Image", audio: "Audio", video: "Video"}
const licenseLabels: Record<MediaSearchLicense, string> = {any: "Any open license", modify: "Free to adapt", "public-domain": "Public domain"}

const duration = (seconds?: number) => seconds === undefined ? "" : `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`

type MediaSearchRequest = {resolve: (result: MediaSearchResult | null) => void, opened: boolean}

/**
 * A paginated search for openly licensed media (see media-search.ts). open()
 * resolves with the result the author chose, or null when they close it.
 */
export class MediaSearchDialog extends LitElement {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    kind: {state: true}, query: {state: true}, license: {state: true}, page: {state: true}, results: {state: true},
    hasNext: {state: true}, total: {state: true}, loading: {state: true}, error: {state: true}, selected: {state: true}, searched: {state: true},
  }

  static styles = css`
    :host { color: #202833; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    dialog {
      box-sizing: border-box; display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; gap: 0.6rem;
      inline-size: min(56rem, calc(100vw - 2rem)); block-size: min(44rem, calc(100dvh - 2rem));
      padding: 1rem; border: 1px solid #d8dee6; border-radius: 0.6rem; color: inherit; background: #ffffff;
      box-shadow: 0 18px 50px rgb(15 23 42 / 22%);
    }
    dialog:not([open]), [hidden] { display: none !important; }
    dialog::backdrop { background: rgb(15 23 42 / 45%); }
    form { display: grid; grid-template-columns: 1fr auto; gap: 0.5rem 0.75rem; align-items: center; }
    h2 { margin: 0; font-size: 1rem; font-weight: 600; }
    .close { justify-self: end; }
    .controls { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
    .kinds { display: inline-flex; border: 1px solid #c9d3df; border-radius: 0.4rem; overflow: hidden; }
    .kinds button { display: inline-flex; align-items: center; gap: 0.3rem; padding: 0.3rem 0.6rem; border: 0; border-radius: 0; background: #f6f8fb; }
    .kinds button + button { border-left: 1px solid #c9d3df; }
    .kinds button[aria-pressed="true"] { color: #ffffff; background: #1e4f87; }
    input[type="search"] { flex: 1 1 14rem; min-inline-size: 0; }
    input, select, button { box-sizing: border-box; min-block-size: 2rem; font: inherit; font-size: 0.85rem; }
    input, select { padding: 0.3rem 0.5rem; border: 1px solid #c9d3df; border-radius: 0.4rem; background: #ffffff; color: inherit; }
    button { padding: 0.3rem 0.75rem; border: 1px solid #c9d3df; border-radius: 0.4rem; color: #1e2d3d; background: #ffffff; cursor: pointer; }
    button:hover:not(:disabled) { background: #eef3f9; }
    button:disabled { opacity: 0.5; cursor: default; }
    button.primary { border-color: #1e4f87; color: #ffffff; background: #1e4f87; }
    button.primary:hover:not(:disabled) { background: #173f6d; }
    :focus-visible { outline: 2px solid #3977c7; outline-offset: 1px; }
    .icon { display: inline-grid; inline-size: 1rem; block-size: 1rem; }
    .icon svg { inline-size: 100%; block-size: 100%; }
    .status { margin: 0; min-block-size: 1.2rem; color: #526b86; font-size: 0.8rem; }
    .status[data-error] { color: #b42318; }
    .results {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr)); grid-auto-rows: min-content; gap: 0.6rem;
      margin: 0; padding: 0.1rem; overflow: auto; list-style: none;
    }
    .results[data-kind="audio"] { grid-template-columns: 1fr; }
    .results > li { min-inline-size: 0; }
    .result {
      display: grid; grid-template-rows: auto auto; gap: 0.3rem; inline-size: 100%; min-inline-size: 0; padding: 0.35rem; text-align: start;
      border-color: #e2e8f0; background: #ffffff;
    }
    .result[aria-pressed="true"] { border-color: #1e4f87; box-shadow: 0 0 0 2px #1e4f87 inset; background: #eaf3fd; }
    .thumb { position: relative; display: grid; place-items: center; aspect-ratio: 4 / 3; overflow: hidden; border-radius: 0.3rem; background: #eef2f6; color: #7d8998; }
    .thumb img { position: absolute; inset: 0; inline-size: 100%; block-size: 100%; object-fit: cover; }
    .results[data-kind="audio"] .result { grid-template-columns: 2.2rem 1fr; grid-template-rows: auto; align-items: center; }
    .results[data-kind="audio"] .thumb { aspect-ratio: 1; }
    .text { display: grid; min-inline-size: 0; }
    .title { overflow: hidden; font-size: 0.8rem; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
    .meta { overflow: hidden; color: #526b86; font-size: 0.72rem; text-overflow: ellipsis; white-space: nowrap; }
    footer { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0.6rem 1rem; align-items: center; padding-block-start: 0.6rem; border-top: 1px solid #e2e8f0; }
    .preview { display: flex; gap: 0.75rem; align-items: center; min-inline-size: 0; min-block-size: 3rem; }
    .preview img, .preview video { flex: none; max-inline-size: 7rem; max-block-size: 4.5rem; border-radius: 0.3rem; background: #eef2f6; }
    .preview audio { flex: none; inline-size: 14rem; }
    .credit { min-inline-size: 0; font-size: 0.78rem; line-height: 1.35; }
    .credit a { color: #1e4f87; }
    .hint { margin: 0; color: #526b86; font-size: 0.75rem; }
    .actions { display: flex; flex-wrap: wrap; gap: 0.5rem; justify-content: end; align-items: center; }
    .pages { display: inline-flex; gap: 0.4rem; align-items: center; color: #526b86; font-size: 0.8rem; }
    @media (max-width: 40rem) {
      dialog { padding: 0.75rem; inline-size: calc(100vw - 1rem); block-size: calc(100dvh - 1rem); }
      footer { grid-template-columns: 1fr; }
      .actions { justify-content: space-between; }
    }
  `

  /** The fetch that searches use; tests replace it. */
  fetch: typeof globalThis.fetch = (...args) => globalThis.fetch(...args)
  private kind: MediaSearchKind = "image"
  private query = ""
  private license: MediaSearchLicense = "any"
  private page = 1
  private results: MediaSearchResult[] = []
  private hasNext = false
  private total: number | undefined = undefined
  private loading = false
  private error = ""
  private selected: MediaSearchResult | null = null
  private searched = false
  private request: MediaSearchRequest | null = null
  private controller: AbortController | null = null
  private failedPreviews = new Set<string>()

  /** Opens the search for a kind of media, optionally with a first query. */
  open(kind: MediaSearchKind = "image", query = ""): Promise<MediaSearchResult | null> {
    if(!this.isConnected) return Promise.resolve(null)
    this.request?.resolve(null)
    this.abortSearch()
    let resolve!: (result: MediaSearchResult | null) => void
    let reject!: (error: unknown) => void
    const result = new Promise<MediaSearchResult | null>((onResolve, onReject) => {
      resolve = onResolve
      reject = onReject
    })
    const request: MediaSearchRequest = {resolve, opened: false}
    this.request = request
    this.kind = kind
    this.query = query
    this.page = 1
    this.selected = null
    this.error = ""
    this.results = []
    this.searched = false
    void this.updateComplete.then(() => {
      if(this.request !== request) return
      const dialog = this.renderRoot.querySelector("dialog")!
      if(!dialog.open) dialog.showModal()
      if(this.request !== request) return
      request.opened = true
      this.renderRoot.querySelector<HTMLInputElement>("input[type=search]")?.focus()
      if(this.request === request && query) void this.search()
    }).catch(error => {
      if(this.request !== request) return
      reject(error)
      this.close()
    })
    return result
  }

  private abortSearch() {
    this.controller?.abort()
    this.controller = null
    this.loading = false
  }

  close(result: MediaSearchResult | null = null) {
    const request = this.request
    this.request = null
    this.abortSearch()
    this.renderRoot.querySelector<HTMLDialogElement>("dialog[open]")?.close()
    request?.resolve(result)
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    this.close()
  }

  private async search(page = 1) {
    if(!this.query.trim()) return
    this.controller?.abort()
    const controller = new AbortController()
    this.controller = controller
    this.loading = true
    this.error = ""
    try {
      const result = await searchMedia({query: this.query, kind: this.kind, page, license: this.license}, this.fetch, controller.signal)
      if(controller.signal.aborted) return
      this.failedPreviews.clear()
      Object.assign(this, {results: result.results, hasNext: result.hasNext, total: result.total, page, selected: null, searched: true})
      this.renderRoot.querySelector(".results")?.scrollTo?.({top: 0})
    }
    catch(error) {
      if(controller.signal.aborted) return
      this.error = error instanceof Error ? error.message : String(error)
    }
    finally {
      if(this.controller === controller) {
        this.loading = false
        this.controller = null
      }
    }
  }

  private submit(event: Event) {
    event.preventDefault()
    void this.search(1)
  }

  private chooseKind(kind: MediaSearchKind) {
    if(kind === this.kind) return
    this.abortSearch()
    this.kind = kind
    this.results = []
    this.selected = null
    this.searched = false
    void this.search(1)
  }

  private onBackdropClick(event: MouseEvent) {
    const dialog = event.currentTarget as HTMLDialogElement
    if("closedBy" in dialog || event.target !== dialog) return
    const bounds = dialog.getBoundingClientRect()
    if(event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) this.close()
  }

  private status() {
    if(this.loading) return "Searching…"
    if(this.error) return this.error
    if(!this.searched) return `Openly licensed ${this.kind === "video" ? "videos from Wikimedia Commons" : `${this.kind === "image" ? "images" : "audio"} from Openverse`}. WebWriter credits the creator in the document.`
    if(!this.results.length) return "Nothing found. Try other words or another license filter."
    return `${this.total !== undefined ? `${this.total.toLocaleString()} results` : "Results"} from ${this.results[0].provider}`
  }

  private renderThumbnail(result: MediaSearchResult, lazy = false) {
    const src = result.thumbnail && !this.failedPreviews.has(result.thumbnail) ? result.thumbnail
      : result.kind === "image" ? result.url : undefined
    if(!src || this.failedPreviews.has(src)) return html`<span class="icon" aria-hidden="true">${ribbonIcon(kindIcons[result.kind])}</span>`
    // Openverse rejects embedded thumbnails without a referrer. Send only
    // the site origin, keeping document paths and query strings private.
    const policy = src.startsWith("https://api.openverse.org/") ? "strict-origin" : "no-referrer"
    return html`<img alt="" loading=${lazy ? "lazy" : "eager"} referrerpolicy=${policy} src=${src}
      @error=${() => { this.failedPreviews.add(src); this.requestUpdate() }}>`
  }

  private renderResult(result: MediaSearchResult) {
    const meta = [result.creator, result.license, this.kind !== "image" ? duration(result.duration) : ""].filter(Boolean).join(" · ")
    return html`<li><button class="result" type="button" aria-pressed=${String(this.selected?.id === result.id)} title=${result.attribution}
      @click=${() => { this.selected = result }} @dblclick=${() => this.close(result)}>
      <span class="thumb">${this.renderThumbnail(result, true)}</span>
      <span class="text"><span class="title">${result.title}</span><span class="meta">${meta}</span></span>
    </button></li>`
  }

  private renderPreview(result: MediaSearchResult) {
    return html`${result.kind === "image" ? this.renderThumbnail(result)
      : result.kind === "audio" ? html`<audio controls preload="none" src=${result.url}></audio>`
      : html`<video controls preload="none" muted src=${result.url} poster=${result.thumbnail && !this.failedPreviews.has(result.thumbnail) ? result.thumbnail : nothing}></video>`}
      <span class="credit">${result.attribution}<br>
        <a href=${result.sourceUrl} target="_blank" rel="noopener noreferrer">${t("Source")}</a>${result.licenseUrl
          ? html` · <a href=${result.licenseUrl} target="_blank" rel="noopener noreferrer">${t("License")}</a>` : nothing}</span>`
  }

  render() {
    return html`<dialog aria-labelledby="media-search-title" closedby="any" @click=${this.onBackdropClick}
      @close=${(event: Event) => {
        if(this.request?.opened && !(event.currentTarget as HTMLDialogElement).open) this.close()
      }}>
      <form @submit=${this.submit}>
        <h2 id="media-search-title">${t("Find media")}</h2>
        <button class="close" type="button" aria-label=${t("Close")} title=${t("Close")} @click=${() => this.close()}>×</button>
        <div class="controls">
          <div class="kinds" role="group" aria-label=${t("Media type")}>${mediaSearchKinds.map(kind => html`
            <button type="button" aria-pressed=${String(this.kind === kind)} @click=${() => this.chooseKind(kind)}>
              <span class="icon" aria-hidden="true">${ribbonIcon(kindIcons[kind])}</span>${kindLabels[kind]}</button>`)}</div>
          <input type="search" aria-label=${t("Search for")} placeholder=${`Search ${kindLabels[this.kind].toLowerCase()}…`} enterkeyhint="search" autofocus
            .value=${this.query} @input=${(event: Event) => { this.query = (event.currentTarget as HTMLInputElement).value }}>
          <select aria-label=${t("License")} .value=${this.license}
            @change=${(event: Event) => { this.license = (event.currentTarget as HTMLSelectElement).value as MediaSearchLicense; void this.search(1) }}>
            ${Object.entries(licenseLabels).map(([value, label]) => html`<option value=${value}>${label}</option>`)}
          </select>
          <button class="primary" type="submit" ?disabled=${!this.query.trim() || this.loading}>${t("Search")}</button>
        </div>
      </form>
      <p class="status" role="status" ?data-error=${Boolean(this.error)}>${this.status()}</p>
      <ul class="results" data-kind=${this.kind} aria-label=${t("Results")} aria-busy=${String(this.loading)}>${this.results.map(result => this.renderResult(result))}</ul>
      <footer>
        <div class="preview">${this.selected ? this.renderPreview(this.selected) : html`<p class="hint">${t("Choose a result to see it with its credit.")}</p>`}</div>
        <div class="actions">
          <nav class="pages" aria-label=${t("Result pages")} ?hidden=${!this.searched || !this.results.length && this.page === 1}>
            <button type="button" ?disabled=${this.page <= 1 || this.loading} @click=${() => this.search(this.page - 1)}>${t("Previous")}</button>
            <span>${t("Page")} ${this.page}</span>
            <button type="button" ?disabled=${!this.hasNext || this.loading} @click=${() => this.search(this.page + 1)}>${t("Next")}</button>
          </nav>
          <button type="button" @click=${() => this.close()}>${t("Cancel")}</button>
          <button class="primary insert" type="button" ?disabled=${!this.selected} @click=${() => this.close(this.selected)}>${t("Insert")}</button>
        </div>
      </footer>
    </dialog>`
  }
}

if(!customElements.get("media-search-dialog")) customElements.define("media-search-dialog", MediaSearchDialog)
