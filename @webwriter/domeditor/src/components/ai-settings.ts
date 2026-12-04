import {normalizeURLInput} from "../url-input.js"
import {LitElement, css, html, nothing, type PropertyValues} from "lit"
import {editorInteractionStyles} from "./editing-controls.styles"
import {repeat} from "lit/directives/repeat.js"
import {live} from "lit/directives/live.js"
import {
  AI_PROVIDER_PRESET_CHOICES,
  AI_PROVIDER_PRESETS,
  AIProviderStore,
  aiEndpointOrigin,
  aiModelEffort,
  createAIProvider,
  DEFAULT_AI_EFFORT,
  recommendAIModel,
  type AIEffort,
  normalizeAIProvider,
  type AIKeyMode,
  type AIProviderAuth,
  type AIProviderConfig,
  type AIProviderPreset,
} from "../ai-provider"
import {listAIModels} from "../ai-client"
import {ribbonIcon} from "../ribbon-icons"
import {unsafeSVG} from "lit/directives/unsafe-svg.js"
import openAILogo from "@tabler/icons/outline/brand-openai.svg?raw"
import {siClaude, siDeepseek, siGooglegemini, siMistralai, siOllama, siOpenrouter} from "simple-icons"
import {t, SiteLanguageController} from "../site-language"

// Tabler has only OpenAI's mark; simple-icons (CC0) supplies the others.
// Neither has xAI's mark, so xAI shares the generic AI icon with custom endpoints.
// All logos draw in currentColor so they follow the button's text and states.
const filledLogo = (path: string) => `<svg viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg"><path d="${path}"/></svg>`
const providerLogos: Partial<Record<AIProviderPreset, string>> = {
  openai: openAILogo.replace(/>\s+</g, "><").trim(),
  claude: filledLogo(siClaude.path),
  gemini: filledLogo(siGooglegemini.path),
  mistral: filledLogo(siMistralai.path),
  deepseek: filledLogo(siDeepseek.path),
  openrouter: filledLogo(siOpenrouter.path),
  ollama: filledLogo(siOllama.path),
}
const providerLogo = (preset: AIProviderPreset) => html`<span class="provider-icon" aria-hidden="true">${
  providerLogos[preset] ? unsafeSVG(providerLogos[preset]) : ribbonIcon("AI")}</span>`

const cloneProvider = (provider: AIProviderConfig): AIProviderConfig => ({
  ...provider,
  models: [...provider.models],
})

const isAbortError = (error: unknown) => error instanceof DOMException && error.name === "AbortError"
  || Boolean(error && typeof error === "object" && (error as {name?: unknown}).name === "AbortError")

export class AISettingsDialog extends LitElement {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    open: {type: Boolean, reflect: true},
    embedded: {type: Boolean, reflect: true},
    providerId: {type: String, attribute: "provider-id", reflect: true},
    addingProvider: {state: true},
    expandedProviders: {state: true},
    store: {attribute: false},
    draft: {attribute: false, state: true},
    loading: {type: Boolean, state: true},
    error: {type: String, state: true},
    notice: {type: String, state: true},
    pendingDelete: {type: Boolean, state: true},
    keyVisible: {state: true},
    modelEntry: {state: true},
  }

  static styles = css`
    ${editorInteractionStyles}
    :host {
      color: #202833;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    :host(:not([open])) {
      display: none;
    }

    .backdrop {
      box-sizing: border-box;
      position: fixed;
      inset: 0;
      display: grid;
      place-items: center;
      padding: 1rem;
      width: 100%;
      height: 100%;
      max-width: none;
      max-height: none;
      margin: 0;
      border: 0;
      overflow: hidden;
      color: inherit;
      background: transparent;
    }

    .backdrop::backdrop {
      background: rgb(15 23 42 / 45%);
    }

    .dialog {
      box-sizing: border-box;
      display: grid;
      grid-template-columns: minmax(10rem, 13rem) minmax(20rem, 1fr);
      grid-template-rows: minmax(0, 1fr);
      width: min(47rem, calc(100vw - 2rem));
      height: min(45rem, calc(100vh - 2rem));
      height: min(45rem, calc(100dvh - 2rem));
      max-height: min(45rem, calc(100vh - 2rem));
      overflow: hidden;
      border: 1px solid #cbd5e1;
      border-radius: 0.75rem;
      background: #ffffff;
      box-shadow: 0 1.25rem 3rem rgb(15 23 42 / 28%);
    }

    .sidebar {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      min-height: 0;
      padding: 1rem 0.75rem;
      overflow: hidden;
      border-right: 1px solid #e2e8f0;
      background: #f8fafc;
    }

    h2,
    h3,
    p {
      margin: 0;
    }

    h2 {
      font-size: 1rem;
      line-height: 1.4;
    }

    h3 {
      margin-top: 1rem;
      color: #64748b;
      font-size: 0.7rem;
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }

    .providers,
    .presets {
      display: grid;
      gap: 0.3rem;
      margin-top: 0.5rem;
    }

    .providers {
      flex: 0 1 auto;
      min-height: 0;
      align-content: start;
      overflow-y: auto;
      overscroll-behavior-y: contain;
      scrollbar-gutter: stable;
    }

    .presets {
      flex: 0 0 auto;
    }

    .sidebar button,
    .dialog-button {
      min-height: 2rem;
      padding: 0.35rem 0.55rem;
      border: 1px solid transparent;
      border-radius: 0.4rem;
      color: #334155;
      background: transparent;
      font: inherit;
      font-size: 0.75rem;
      text-align: left;
      cursor: pointer;
    }

    .sidebar button:hover,
    .sidebar button:focus-visible {
      border-color: #cbd5e1;
      background: #ffffff;
      outline: none;
    }

    .providers button[aria-current="true"] {
      border-color: #93c5fd;
      color: #1d4ed8;
      background: #eff6ff;
      font-weight: 600;
    }

    .preset-button::before {
      content: "+";
      display: inline-block;
      width: 1rem;
      color: #2563eb;
      font-weight: 700;
    }

    .content {
      min-width: 0;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior-y: contain;
      scrollbar-gutter: stable;
    }

    .content-header {
      display: flex;
      position: sticky;
      top: 0;
      align-items: center;
      justify-content: space-between;
      padding: 0.85rem 1rem;
      border-bottom: 1px solid #e2e8f0;
      background: #ffffff;
      z-index: 1;
    }

    .close {
      display: grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      padding: 0;
      border: 0;
      border-radius: 50%;
      color: #64748b;
      background: transparent;
      font-size: 1.25rem;
      cursor: pointer;
    }

    .close:hover,
    .close:focus-visible {
      color: #0f172a;
      background: #f1f5f9;
      outline: none;
    }
    .close svg { display: block; width: 1.1rem; height: 1.1rem; }

    form, .managed-provider {
      display: grid;
      gap: 0.85rem;
      padding: 1rem;
    }

    label,
    fieldset {
      display: grid;
      gap: 0.3rem;
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0;
      color: #334155;
      font-size: 0.75rem;
      font-weight: 600;
    }

    input,
    select,
    textarea {
      box-sizing: border-box;
      width: 100%;
      min-height: 2.25rem;
      padding: 0.45rem 0.55rem;
      border: 1px solid #cbd5e1;
      border-radius: 0.4rem;
      color: #0f172a;
      background: #ffffff;
      font: inherit;
      font-size: 0.8rem;
      font-weight: 400;
      user-select: text;
    }

    textarea {
      min-height: 5rem;
      resize: vertical;
    }

    input:focus,
    select:focus,
    textarea:focus {
      border-color: #60a5fa;
      outline: 2px solid rgb(96 165 250 / 20%);
    }

    .advanced-options {
      border: 1px solid #e2e8f0;
      border-radius: 0.5rem;
      background: #f8fafc;
    }

    .advanced-options summary {
      padding: 0.65rem 0.75rem;
      color: #334155;
      font-size: 0.75rem;
      font-weight: 700;
      cursor: pointer;
      user-select: none;
    }

    .advanced-options[open] summary {
      border-bottom: 1px solid #e2e8f0;
    }

    .advanced-options-content {
      display: grid;
      gap: 0.85rem;
      padding: 0.75rem;
    }

    .row {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.75rem;
    }

    .hint,
    .credential-status {
      color: #64748b;
      font-size: 0.68rem;
      font-weight: 400;
      line-height: 1.4;
    }

    .credential-panel {
      display: grid;
      gap: 0.7rem;
      padding: 0.75rem;
      border: 1px solid #e2e8f0;
      border-radius: 0.5rem;
      background: #f8fafc;
    }

    .credential-panel legend {
      padding: 0 0.2rem;
      color: #334155;
      font-size: 0.75rem;
      font-weight: 700;
    }

    .feedback {
      padding: 0.55rem 0.65rem;
      border-radius: 0.4rem;
      font-size: 0.72rem;
      line-height: 1.4;
    }

    .error {
      color: #991b1b;
      background: #fef2f2;
    }

    .notice {
      color: #166534;
      background: #f0fdf4;
    }

    .models-section {
      display: grid;
      gap: 0.45rem;
      min-width: 0;
    }

    .models-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      color: #334155;
      font-size: 0.75rem;
      font-weight: 600;
    }

    .models-refresh,
    .model-default {
      box-sizing: border-box;
      display: grid;
      flex: 0 0 auto;
      place-items: center;
      width: 1.8rem;
      height: 1.8rem;
      padding: 0.35rem;
      border: 1px solid #cbd5e1;
      border-radius: 0.35rem;
      color: #526b86;
      background: #ffffff;
      cursor: pointer;
    }

    .models-refresh:hover,
    .models-refresh:focus-visible,
    .model-default:hover,
    .model-default:focus-visible {
      border-color: #8eb6df;
      color: #1e4f87;
      background: #eef4fb;
      outline: none;
    }

    .models-refresh[data-loading] .models-refresh-icon {
      animation: var(--ww-ui-animation, ai-settings-spin 700ms linear infinite);
    }

    .models-refresh-icon,
    .models-refresh-icon svg,
    .model-default-icon,
    .model-default-icon svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .model-list {
      display: grid;
      gap: 0.35rem;
      min-width: 0;
      /* Aggregators such as OpenRouter list hundreds of models. Cards clip their
         overflow, so their automatic minimum height is 0: size rows by content
         or the capped grid squashes every card to fit. */
      grid-auto-rows: max-content;
      align-content: start;
      max-block-size: 18rem;
      overflow-y: auto;
      overscroll-behavior-y: contain;
    }

    .model-card {
      box-sizing: border-box;
      min-width: 0;
      overflow: hidden;
      border: 1px solid #e2e8f0;
      border-radius: 0.4rem;
      background: #f8fafc;
    }

    .model-card[data-default] {
      border-color: #93c5fd;
      background: #eff6ff;
    }

    .model-card-summary {
      box-sizing: border-box;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      min-width: 0;
      min-height: 2.1rem;
      padding: 0.25rem 0.3rem 0.25rem 0.6rem;
    }

    .model-name {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      color: #334155;
      font-size: 0.75rem;
      font-weight: 500;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .model-default {
      margin-left: auto;
      border-color: transparent;
      color: #94a3b8;
      background: transparent;
    }

    .model-default[aria-pressed="true"] {
      color: #d97706;
      background: #fffbeb;
    }

    .model-empty {
      margin: 0;
      color: #64748b;
      font-size: 0.68rem;
      font-weight: 400;
      line-height: 1.4;
    }

    @keyframes ai-settings-spin {
      to { transform: rotate(360deg); }
    }

    .actions {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 0.5rem;
      padding-top: 0.35rem;
    }

    .dialog-button {
      border-color: #cbd5e1;
      background: #ffffff;
      text-align: center;
    }

    .dialog-button:hover,
    .dialog-button:focus-visible {
      border-color: #94a3b8;
      outline: none;
    }

    .dialog-button.primary {
      border-color: #2563eb;
      color: #ffffff;
      background: #2563eb;
      font-weight: 600;
    }

    .dialog-button.danger {
      margin-right: auto;
      border-color: #fecaca;
      color: #b91c1c;
    }

    .dialog-button:disabled,
    button:disabled {
      opacity: 0.55;
      cursor: default;
    }

    :host([embedded]) { display: block; color: #2f3742; }
    :host([embedded]:not([open])) { display: none; }
    :host([embedded]) .dialog {
      display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto;
      gap: .75rem; width: 100%; height: auto; max-height: none; overflow: visible;
      border: 0; border-radius: 0; background: transparent; box-shadow: none;
    }
    :host([embedded]) .sidebar { display: block; padding: 0; max-height: none; overflow: visible; border: 0; background: transparent; }
    :host([embedded]) h2 { font-size: .85rem; }
    :host([embedded]) .sidebar h2 { text-transform: uppercase; }
    :host([embedded]) h3 { margin-top: .8rem; font-size: .72rem; color: inherit; text-transform: none; letter-spacing: normal; }
    :host([embedded]) .providers { overflow: visible; scrollbar-gutter: auto; gap: .4rem; }
    :host([embedded]) .providers button { display: flex; align-items: center; gap: .5rem; border: 1px solid #c4ccd6; border-radius: .45rem; padding: .65rem .75rem; }
    :host([embedded]) .providers button[aria-current="true"] { border-color: #93b9e8; color: inherit; background: #f8fbff; }
    .provider-icon { display: block; width: 1.1rem; height: 1.1rem; flex: 0 0 auto; }
    .provider-icon svg { display: block; width: 100%; height: 100%; }
    :host([embedded]) .presets { display: flex; flex-wrap: wrap; gap: .4rem; }
    :host([embedded]) .preset-button { display: inline-flex; align-items: center; gap: .4rem; }
    :host([embedded]) .preset-button .provider-icon { width: 1rem; height: 1rem; }
    :host([embedded]) .preset-button { min-height: 2rem; border: 1px solid #c4ccd6; border-radius: .35rem; background: #f7f8fa; font-size: .72rem; font-weight: 600; }
    :host([embedded]) .preset-button::before { content: none; }
    .provider-intro { margin: .35rem 0 .75rem; }
    .key-link { justify-self: start; color: #2b6cb0; font-size: .72rem; font-weight: 600; }
    .key-link:focus-visible { outline: 2px solid #3977c7; outline-offset: 2px; border-radius: .2rem; }
    :host([embedded]) .content { overflow: visible; scrollbar-gutter: auto; border: 1px solid #c4ccd6; border-radius: .45rem; background: #f8fbff; }
    :host([embedded]) .content-header { position: static; padding: .75rem .75rem 0; border: 0; background: transparent; }
    :host([embedded]) .content-header h2 { font-size: .75rem; }
    :host([embedded]) :is(form, .managed-provider) { padding: .75rem; gap: .75rem; }
    :host([embedded]) label { font-size: .72rem; }
    :host([embedded]) input, :host([embedded]) select, :host([embedded]) textarea { min-height: 2rem; padding: .4rem; border-color: #c4ccd6; border-radius: .35rem; font-size: .75rem; }
    :host([embedded]) .dialog-button { min-height: 2rem; padding: .4rem .65rem; border-color: #c4ccd6; border-radius: .35rem; background: #f7f8fa; font-size: .72rem; font-weight: 600; }
    :host([embedded]) .dialog-button.primary { color: white; border-color: #3977c7; background: #3977c7; }
    :host([embedded]) .dialog-button.danger { color: #b91c1c; }
    :host([embedded]) .actions { flex-wrap: wrap; }
    /* Button states match the Cloud tab's buttons. Disabled buttons keep their resting look. */
    :host([embedded]) :is(.preset-button, .dialog-button, .secret-toggle) { transition: var(--ww-ui-transition, background-color 120ms ease, border-color 120ms ease); }
    :host([embedded]) :is(.preset-button, .dialog-button:not(.primary, .danger), .secret-toggle):not(:disabled):hover { border-color: #93b9e8; background: #eef4fb; }
    :host([embedded]) :is(.preset-button, .dialog-button:not(.primary, .danger), .secret-toggle):not(:disabled):active { border-color: #3977c7; background: #dbe8f7; }
    :host([embedded]) .preset-button[aria-pressed="true"] { color: #1e4f87; border-color: #3977c7; background: #e8f2fd; }
    :host([embedded]) .dialog-button.primary:not(:disabled):hover { border-color: #2e65ad; background: #2e65ad; }
    :host([embedded]) .dialog-button.primary:not(:disabled):active { border-color: #255694; background: #255694; }
    :host([embedded]) .dialog-button.danger:not(:disabled):hover { border-color: #f5a3a3; background: #fef2f2; }
    :host([embedded]) .dialog-button.danger:not(:disabled):active { border-color: #ef8080; background: #fde3e3; }
    :host([embedded]) :is(.preset-button, .dialog-button, .secret-toggle) { cursor: pointer; }
    :host([embedded]) :is(.preset-button, .dialog-button, .secret-toggle):disabled { cursor: default; }
    @media (prefers-reduced-motion: reduce) {
      :host([embedded]) :is(.preset-button, .dialog-button, .secret-toggle) { transition: none; }
    }

    .provider-cards { min-width: 0; }
    .provider-cards > h2 { font-size: .85rem; text-transform: uppercase; }
    .provider-cards[aria-disabled="true"] {opacity: .55; filter: grayscale(1); cursor: not-allowed;}
    .provider-row { position: relative; min-width: 0; max-width: 100%; border: 1px solid #c4ccd6; border-radius: .45rem; }
    .provider-row[data-active] { border-color: #93b9e8; background: #f8fbff; }
    /* The radio sits beside the summary, not inside it: a summary is exposed as one button. */
    :host([embedded]) .provider-radio { position: absolute; inset-block-start: .7rem; inset-inline-start: .75rem; width: auto; min-height: 0; margin: 0; padding: 0; accent-color: #3977c7; }
    .provider-card { min-width: 0; }
    .provider-card-header { display: flex; align-items: center; gap: .5rem; margin: 0; padding: .75rem .75rem .75rem 2.1rem; color: inherit; font-size: .72rem; font-weight: 600; cursor: pointer; border-radius: .45rem; }
    .provider-card-name { min-width: 0; overflow-wrap: anywhere; }
    .provider-badge { flex: 0 0 auto; padding: .05rem .4rem; border-radius: 999px; color: #1e4f87; background: #dbeafe; font-size: .65rem; font-weight: 600; }
    .provider-badge.managed { color: #334155; background: #e2e8f0; }
    .managed-provider > p { margin: 0; }
    /* Disclosure markers sit right before their label and rotate for the open state. */
    .provider-card-header, .advanced-options summary { list-style: none; }
    :is(.provider-card-header, .advanced-options summary)::-webkit-details-marker { display: none; }
    :is(.provider-card-header, .advanced-options summary)::before {
      content: ""; flex: 0 0 auto; display: inline-block; inline-size: .4rem; block-size: .4rem; margin-inline-end: .35rem;
      border-inline-end: 1.5px solid currentColor; border-block-end: 1.5px solid currentColor; rotate: -45deg;
    }
    :is(.provider-card-header, .advanced-options summary):dir(rtl)::before { rotate: 135deg; }
    details[open] > :is(.provider-card-header, .advanced-options summary)::before { rotate: 45deg; }
    @media (prefers-reduced-motion: no-preference) {
      :is(.provider-card-header, .advanced-options summary)::before { transition: var(--ww-ui-transition, rotate 200ms ease); }
    }
    :is(summary, button, a, input, select, textarea):focus-visible { outline: 2px solid #3977c7; outline-offset: 2px; }
    .secret-field, .model-entry { display: flex; gap: .4rem; min-width: 0; }
    .secret-field input, .model-entry input { flex: 1 1 auto; min-width: 0; }
    .secret-toggle { flex: 0 0 auto; min-width: 3.5rem; border: 1px solid #c4ccd6; border-radius: .35rem; color: #334155; background: #f7f8fa; font: inherit; font-size: .72rem; font-weight: 600; cursor: pointer; }
    .key-storage { gap: .35rem; }
    .key-storage legend { padding: 0; margin-block-end: .35rem; color: #334155; font-size: .72rem; font-weight: 600; }
    .key-storage .choice { display: flex; align-items: center; gap: .45rem; color: #2f3742; font-weight: 400; cursor: pointer; }
    :host .key-storage .choice input { flex: 0 0 auto; width: auto; min-height: 0; margin: 0; padding: 0; accent-color: #3977c7; }
    :host .model-effort { flex: 0 0 auto; width: auto; min-height: 1.8rem; padding: .15rem .3rem; color: #526b86; font-size: .7rem; cursor: pointer; }
    :host .model-effort:not(:disabled):hover { border-color: #93b9e8; background: #eef4fb; }
    .model-remove { box-sizing: border-box; display: grid; place-items: center; width: 1.8rem; height: 1.8rem; padding: .4rem; border: 1px solid transparent; border-radius: .35rem; color: #94a3b8; background: transparent; cursor: pointer; }
    .model-remove:hover { color: #b91c1c; background: #fef2f2; }
    :host([provider-id]:not([provider-id=""])) { margin-top: 0; min-width: 0; max-width: 100%; }
    :host([embedded]) form, :host([embedded]) .credential-panel, :host([embedded]) .advanced-options { min-width: 0; }
    :host([embedded]) .hint, :host([embedded]) .credential-status, :host([embedded]) .feedback { overflow-wrap: anywhere; }
    :host([embedded]) .dialog-button { max-width: 100%; }
    .new-provider-card { margin-top: .75rem; }

    @media (max-width: 42rem) {
      .dialog {
        grid-template-columns: 1fr;
        grid-template-rows: auto minmax(0, 1fr);
      }

      .sidebar {
        max-height: 12rem;
        border-right: 0;
        border-bottom: 1px solid #e2e8f0;
      }

      .providers,
      .presets {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }

      .row {
        grid-template-columns: 1fr;
      }
    }
  `

  providerId = ""
  private addingProvider = false
  private expandedProviders = new Set<string>()
  private storedProvider: AIProviderConfig | undefined
  embedded = false
  open = false
  store: AIProviderStore | null = null
  private draft: AIProviderConfig | null = null
  private loading = false
  private error = ""
  private notice = ""
  private pendingDelete = false
  private apiKey = ""
  private passphrase = ""
  private keyVisible = false
  private modelEntry = ""
  private autoFetchTimer: ReturnType<typeof setTimeout> | undefined
  private autoFetchSignature = ""
  private modelFetchSequence = 0
  private modelFetchController: AbortController | null = null
  private modelFetchDraftEdits: Partial<Pick<AIProviderConfig, "name" | "keyMode">> = {}
  private subscribedStore: AIProviderStore | null = null
  private readonly handleStoreChange = () => {
    const provider = this.draft ? this.store?.provider(this.draft.id) : undefined
    // A cloud service's provider is gone once the service disconnects.
    if(this.draft?.managed && !provider && !this.providerId) {
      this.initializeDraft()
      this.requestUpdate()
      return
    }
    if(provider && provider !== this.storedProvider) this.draft = cloneProvider(provider)
    this.storedProvider = provider
    this.requestUpdate()
  }

  protected willUpdate(changed: PropertyValues<this>) {
    if(!this.embedded || !changed.has("open") && !changed.has("providerId")) return
    if(this.open) {
      if(!this.draft) this.initializeDraft()
      else this.scheduleAutoFetchModels()
    }
    else {
      this.resetAutoFetch()
      this.cancelModelFetch()
    }
  }

  protected updated(changed: PropertyValues<this>) {
    if(changed.has("store")) {
      this.subscribedStore?.removeEventListener("change", this.handleStoreChange)
      this.subscribedStore = this.store
      this.subscribedStore?.addEventListener("change", this.handleStoreChange)
    }
    if(!this.embedded && changed.has("open") && this.open) {
      const dialog = this.renderRoot.querySelector<HTMLDialogElement>("dialog")
      if(this.isConnected && dialog && !dialog.open) dialog.showModal()
      queueMicrotask(() => {
        if(this.open && this.isConnected) this.renderRoot.querySelector<HTMLElement>(".dialog")?.focus()
      })
    }
  }

  disconnectedCallback() {
    if(this.open) this.close()
    this.resetAutoFetch()
    this.cancelModelFetch()
    this.subscribedStore?.removeEventListener("change", this.handleStoreChange)
    this.subscribedStore = null
    super.disconnectedCallback()
  }

  private initializeDraft() {
    this.cancelModelFetch()
    this.resetAutoFetch()
    const active = this.providerId ? this.store?.provider(this.providerId) : this.embedded ? undefined : this.store?.activeProvider
    this.storedProvider = active
    this.draft = active ? cloneProvider(active) : createAIProvider(AI_PROVIDER_PRESET_CHOICES[0])
    this.apiKey = ""
    this.passphrase = ""
    this.keyVisible = false
    this.modelEntry = ""
    this.error = ""
    this.notice = ""
    this.pendingDelete = false
    if(this.providerId && this.draft.models.length) this.autoFetchSignature = this.modelFetchSignature()
    this.scheduleAutoFetchModels()
  }

  show() {
    this.initializeDraft()
    this.open = true
  }

  close() {
    this.resetAutoFetch()
    this.cancelModelFetch()
    this.apiKey = ""
    this.passphrase = ""
    this.open = false
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>("dialog")
    if(dialog?.open) dialog.close()
    this.dispatchEvent(new Event("ai-settings-close", {bubbles: true, composed: true}))
  }

  private selectProvider(providerId: string) {
    const provider = this.store?.provider(providerId)
    if(!provider) return
    this.resetAutoFetch()
    this.cancelModelFetch()
    this.draft = cloneProvider(provider)
    this.storedProvider = provider
    this.apiKey = ""
    this.passphrase = ""
    this.keyVisible = false
    this.modelEntry = ""
    this.error = ""
    this.notice = ""
    this.pendingDelete = false
    this.scheduleAutoFetchModels()
  }

  private startProvider(preset: AIProviderPreset) {
    this.addingProvider = true
    this.storedProvider = undefined
    this.resetAutoFetch()
    this.cancelModelFetch()
    this.draft = createAIProvider(preset)
    this.apiKey = ""
    this.passphrase = ""
    this.keyVisible = false
    this.modelEntry = ""
    this.error = ""
    this.notice = ""
    this.pendingDelete = false
    // Keyless endpoints such as Ollama can list their models immediately.
    this.scheduleAutoFetchModels()
  }

  private resetAutoFetch() {
    if(this.autoFetchTimer !== undefined) {
      clearTimeout(this.autoFetchTimer)
      this.autoFetchTimer = undefined
    }
    this.autoFetchSignature = ""
  }

  private cancelModelFetch() {
    this.modelFetchSequence++
    this.modelFetchController?.abort()
    this.modelFetchController = null
    this.modelFetchDraftEdits = {}
    this.loading = false
  }

  private clearAutoFetchTimer() {
    if(this.autoFetchTimer === undefined) return
    clearTimeout(this.autoFetchTimer)
    this.autoFetchTimer = undefined
  }

  private canFetchModels() {
    const draft = this.draft
    if(!draft || !this.store || !draft.name.trim()) return false
    // A cloud service's provider lists its models through the signed-in service.
    if(draft.managed) return Boolean(this.store.fetchFor(draft))
    try {
      const url = new URL(normalizeURLInput(draft.baseUrl))
      if(url.protocol !== "http:" && url.protocol !== "https:") return false
      if(url.username || url.password) return false
    }
    catch {
      return false
    }
    if(draft.auth === "none") return true
    return Boolean(this.apiKey.trim() || this.savedKeyFor(draft))
  }

  private modelFetchSignature() {
    if(!this.canFetchModels() || !this.draft || !this.store) return ""
    if(this.draft.managed) return [this.draft.id, this.draft.inferenceUrl, "backend"].join("\u0000")
    const credential = this.draft.auth === "none"
      ? "none"
      : this.apiKey.trim() || this.savedKeyFor(this.draft) || ""
    return [this.draft.id, this.draft.baseUrl.trim(), this.draft.auth, credential].join("\u0000")
  }

  private scheduleAutoFetchModels() {
    this.clearAutoFetchTimer()
    if(this.loading) return
    if(this.embedded && !this.providerId && !this.addingProvider && this.store?.providers.length) return
    const signature = this.modelFetchSignature()
    if(!signature || signature === this.autoFetchSignature) return
    this.autoFetchTimer = setTimeout(() => {
      this.autoFetchTimer = undefined
      if(this.loading || !this.canFetchModels()) return
      this.autoFetchSignature = signature
      void this.fetchModels()
    }, 300)
  }

  private updateDraft<K extends keyof AIProviderConfig>(key: K, value: AIProviderConfig[K]) {
    if(!this.draft) return
    if(this.loading && (key === "name" || key === "keyMode")) {
      if(key === "name") this.modelFetchDraftEdits.name = value as string
      else this.modelFetchDraftEdits.keyMode = value as AIKeyMode
    }
    this.draft = {...this.draft, [key]: value}
    this.error = ""
    this.notice = ""
    this.pendingDelete = false
  }

  private updateBaseUrl(event: Event) {
    this.updateDraft("baseUrl", (event.currentTarget as HTMLInputElement).value)
    this.resetAutoFetch()
  }

  private updateAuth(event: Event) {
    this.updateDraft("auth", (event.currentTarget as HTMLSelectElement).value as AIProviderAuth)
    this.resetAutoFetch()
    this.scheduleAutoFetchModels()
  }

  private updateAPIKey(event: Event) {
    this.apiKey = (event.currentTarget as HTMLInputElement).value
    this.error = ""
    this.notice = ""
    this.pendingDelete = false
    this.resetAutoFetch()
    this.scheduleAutoFetchModels()
  }

  private setDefaultModel(model: string) {
    if(!this.draft?.models.includes(model)) return
    this.updateDraft("defaultModel", model)
  }

  private renderModelCard(model: string) {
    const isDefault = this.draft?.defaultModel === model
    // A cloud service's provider is read-only: its default shows, nothing changes.
    const readOnly = Boolean(this.draft?.managed)
    const star = html`
      <button
        class="model-default"
        type="button"
        aria-label=${isDefault ? `${model} is the default model` : `Set ${model} as default model`}
        title=${isDefault ? t("Default model") : t("Set as default model")}
        aria-pressed=${isDefault}
        ?disabled=${this.loading || readOnly}
        @click=${(event: MouseEvent) => {
          event.preventDefault()
          event.stopPropagation()
          this.setDefaultModel(model)
        }}
      ><span class="model-default-icon" aria-hidden="true">${ribbonIcon("Star")}</span></button>
    `
    const remove = this.draft && !readOnly && !this.hostedPreset(this.draft) ? html`
      <button class="model-remove" type="button" aria-label=${t("Remove {label}", {label: model})} title=${t("Remove model")}
        ?disabled=${this.loading} @click=${() => this.removeModel(model)}
      ><span class="model-default-icon" aria-hidden="true">${ribbonIcon("Reject")}</span></button>` : nothing
    const effort = readOnly ? nothing : html`
      <select class="model-effort" aria-label=${t("Default effort for {model}", {model})} title=${t("Default effort")}
        .value=${live(aiModelEffort(this.draft!, model))} ?disabled=${this.loading}
        @change=${(event: Event) => this.setModelEffort(model, (event.currentTarget as HTMLSelectElement).value as AIEffort)}>
        <option value="low">${t("Low effort")}</option>
        <option value="medium">${t("Medium effort")}</option>
        <option value="high">${t("High effort")}</option>
      </select>`
    const cardHeader = html`
      <span class="model-card-summary">
        <span class="model-name" title=${model}>${model}</span>
        ${effort}${star}${remove}
      </span>
    `
    return html`<article class="model-card" role="listitem" ?data-default=${isDefault}>${cardHeader}</article>`
  }

  /** Whether the draft's endpoint has moved to another origin than the saved provider's. */
  private endpointChanged(draft: AIProviderConfig) {
    const saved = this.store?.provider(draft.id)
    if(!saved) return false
    let origin = ""
    try { origin = aiEndpointOrigin(normalizeURLInput(draft.baseUrl)) }
    catch { /* An unparsable endpoint is never the saved one. */ }
    return origin !== aiEndpointOrigin(saved.baseUrl)
  }

  /** The saved key, but only while the draft still points at the origin it was saved for. */
  private savedKeyFor(draft: AIProviderConfig) {
    return this.endpointChanged(draft) ? undefined : this.store?.keyFor(draft)
  }

  private hostedPreset(provider: Pick<AIProviderConfig, "preset">) {
    return Boolean(AI_PROVIDER_PRESETS[provider.preset]?.keyUrl)
  }

  private addModel() {
    const model = this.modelEntry.trim()
    if(!this.draft || !model) return
    if(!this.draft.models.includes(model)) {
      const models = [...this.draft.models, model]
      this.updateDraft("models", models)
      if(!this.draft.defaultModel) this.updateDraft("defaultModel", model)
    }
    this.modelEntry = ""
  }

  private setModelEffort(model: string, effort: AIEffort) {
    if(!this.draft?.models.includes(model)) return
    const {[model]: _previous, ...others} = this.draft.modelEfforts ?? {}
    this.updateDraft("modelEfforts", effort === DEFAULT_AI_EFFORT ? others : {...others, [model]: effort})
  }

  private removeModel(model: string) {
    if(!this.draft) return
    const models = this.draft.models.filter(candidate => candidate !== model)
    this.updateDraft("models", models)
    if(this.draft.defaultModel === model) this.updateDraft("defaultModel", models[0] ?? "")
  }

  private credentialText() {
    if(!this.draft || !this.store) return ""
    const status = this.store.credentialStatus(this.draft)
    if(status === "not-required") return "This endpoint does not require an API key."
    if(status !== "missing" && this.endpointChanged(this.draft)) return "The endpoint changed, so the saved key will be removed when you save. Enter the key for the new endpoint."
    if(status === "available") return this.store.vault.hasDevice(this.draft.id)
      ? "The key is saved in this browser."
      : this.store.vault.hasEncrypted(this.draft.id)
        ? "The encrypted key is unlocked for this tab."
        : "The key is available only in this tab."
    if(status === "locked") return "An encrypted key is stored, but it is locked. Enter its passphrase to use it."
    return "No API key is available."
  }

  private async persistCredential(provider: AIProviderConfig, previous?: AIProviderConfig) {
    if(!this.store) throw new Error("AI settings are unavailable")
    const vault = this.store.vault
    if(provider.auth === "none") {
      vault.remove(provider.id)
      return
    }

    const enteredKey = this.apiKey.trim()
    const currentKey = enteredKey || vault.get(provider.id) || ""
    const modeChanged = previous && previous.keyMode !== provider.keyMode
    if(!enteredKey && !modeChanged) return
    if(provider.keyMode === "encrypted") {
      if(!currentKey) throw new Error("Enter or unlock the API key before enabling encrypted storage")
      await vault.setEncrypted(provider.id, currentKey, this.passphrase)
      vault.removeDevice(provider.id)
      return
    }
    if(provider.keyMode === "device") {
      if(!currentKey) throw new Error("Enter or unlock the API key before saving it in this browser")
      vault.setDevice(provider.id, currentKey)
      vault.removeEncrypted(provider.id)
      return
    }
    if(!currentKey) throw new Error("Enter or unlock the API key before switching to tab-only storage")
    vault.setMemory(provider.id, currentKey)
    vault.removeEncrypted(provider.id)
    vault.removeDevice(provider.id)
  }

  private save = async (event: SubmitEvent) => {
    event.preventDefault()
    if(!this.draft || !this.store || this.loading || this.draft.managed) return
    this.resetAutoFetch()
    this.loading = true
    this.error = ""
    this.notice = ""
    try {
      const provider = normalizeAIProvider({...this.draft, baseUrl: normalizeURLInput(this.draft.baseUrl)})
      const previous = this.store.provider(provider.id)
      const movedEndpoint = Boolean(previous) && aiEndpointOrigin(previous!.baseUrl) !== aiEndpointOrigin(provider.baseUrl)
      const hadKey = provider.auth !== "none" && this.store.credentialStatus(provider) !== "missing"
      let saved: AIProviderConfig
      if(movedEndpoint) {
        // Saving drops the old host's key first; only a key entered now is kept.
        saved = this.store.upsert(provider, !this.providerId)
        await this.persistCredential(provider)
      }
      else {
        await this.persistCredential(provider, previous)
        saved = this.store.upsert(provider, !this.providerId)
      }
      const enteredKey = Boolean(this.apiKey.trim())
      this.draft = cloneProvider(saved)
      this.apiKey = ""
      this.passphrase = ""
      this.notice = movedEndpoint && hadKey && !enteredKey
        ? "Provider saved. The endpoint changed, so its saved API key was removed."
        : "Provider saved."
      if(this.embedded && !this.providerId) {
        this.addingProvider = false
        this.initializeDraft()
        this.notice = "Provider saved."
      }
    }
    catch(error) {
      this.error = error instanceof Error ? error.message : String(error)
    }
    finally {
      this.loading = false
    }
  }

  private unlock = async () => {
    if(!this.draft || !this.store || this.loading) return
    this.loading = true
    this.error = ""
    this.notice = ""
    try {
      await this.store.vault.unlock(this.draft.id, this.passphrase)
      this.passphrase = ""
      this.notice = "API key unlocked for this tab."
    }
    catch(error) {
      this.error = error instanceof Error ? error.message : String(error)
    }
    finally {
      this.loading = false
      this.scheduleAutoFetchModels()
    }
  }

  private fetchModels = async () => {
    this.clearAutoFetchTimer()
    if(!this.draft || !this.store || this.loading) return
    const sequence = ++this.modelFetchSequence
    const controller = new AbortController()
    this.modelFetchController = controller
    this.modelFetchDraftEdits = {}
    const draftAtStart = cloneProvider(this.draft)
    this.loading = true
    this.error = ""
    this.notice = ""
    try {
      const source = normalizeAIProvider({...draftAtStart, baseUrl: normalizeURLInput(draftAtStart.baseUrl)})
      const models = await listAIModels(source, source.managed ? undefined : this.apiKey.trim() || this.savedKeyFor(source),
        controller.signal, this.store.fetchFor(source))
      if(sequence !== this.modelFetchSequence || controller.signal.aborted || !this.open) return
      if(source.managed) {
        // Kept in memory with the provider; there is nothing to save.
        this.store.updateManagedModels(source.id, models)
        this.notice = `${models.length} model${models.length === 1 ? "" : "s"} loaded.`
        return
      }
      const currentDraft = this.draft?.id === draftAtStart.id ? this.draft : draftAtStart
      // Custom endpoints keep model IDs the user entered by hand.
      if(!this.hostedPreset(source)) models.push(...currentDraft.models.filter(model => !models.includes(model)))
      const next = {
        ...source,
        name: this.modelFetchDraftEdits.name ?? currentDraft.name,
        keyMode: this.modelFetchDraftEdits.keyMode ?? currentDraft.keyMode,
        models,
        // Keep the user's default while it exists; otherwise pick an everyday model, not the first alphabetically.
        defaultModel: models.includes(source.defaultModel) ? source.defaultModel : recommendAIModel(models),
      }
      const latestDraft = this.draft?.id === draftAtStart.id ? this.draft : draftAtStart
      this.draft = {
        ...next,
        name: this.modelFetchDraftEdits.name ?? latestDraft.name,
        keyMode: this.modelFetchDraftEdits.keyMode ?? latestDraft.keyMode,
      }
      this.notice = `${models.length} model${models.length === 1 ? "" : "s"} loaded. Save to keep this list.`
    }
    catch(error) {
      if(sequence === this.modelFetchSequence && !isAbortError(error)) this.error = error instanceof Error ? error.message : String(error)
    }
    finally {
      if(sequence === this.modelFetchSequence) {
        this.modelFetchController = null
        this.modelFetchDraftEdits = {}
        this.loading = false
      }
    }
  }

  private removeProvider = async () => {
    if(!this.draft || this.draft.managed || !this.store?.provider(this.draft.id)) return
    if(!this.pendingDelete) {
      this.pendingDelete = true
      return
    }
    this.loading = true
    this.error = ""
    try {
      this.store.remove(this.draft.id)
      const next = this.store.activeProvider
      this.draft = next ? cloneProvider(next) : createAIProvider(AI_PROVIDER_PRESET_CHOICES[0])
      this.pendingDelete = false
      this.apiKey = ""
      this.passphrase = ""
      this.notice = "Provider deleted."
    }
    catch(error) {
      this.error = error instanceof Error ? error.message : String(error)
    }
    finally {
      this.loading = false
    }
  }

  private handleBackdropClick(event: MouseEvent) {
    if(event.target === event.currentTarget) this.close()
  }

  private cancelProviderDraft = () => {
    this.addingProvider = false
    this.show()
  }

  private activateProvider = (providerId: string) => {
    if(!this.store || this.loading) return
    this.error = ""
    try { this.store.setActive(providerId) }
    catch(error) {
      this.error = error instanceof Error ? error.message : String(error)
      // Restore the radios to the provider that is still active.
      this.requestUpdate()
    }
  }

  private renderEndpointField() {
    return html`<label>
      ${t("OpenAI-compatible base URL")}
      <input required inputmode="url" autocorrect="off" autocapitalize="none" spellcheck="false" aria-describedby="endpoint-hint"
        ?disabled=${this.loading} .value=${this.draft!.baseUrl}
        @input=${this.updateBaseUrl} @change=${this.scheduleAutoFetchModels}>
      <span class="hint" id="endpoint-hint">${t("The editor calls")} <code>/models</code> and <code>/chat/completions</code> ${t("on this endpoint directly from this browser.")}${
        this.draft!.preset === "ollama" ? this.ollamaHint() : nothing}</span>
    </label>`
  }

  private ollamaHint() {
    // Ollama accepts browser requests from loopback origins by default; any other
    // origin has to be listed in OLLAMA_ORIGINS when Ollama starts.
    const {origin, hostname} = globalThis.location
    return ["localhost", "127.0.0.1", "[::1]"].includes(hostname)
      ? html` ${t("Ollama accepts requests from this local page by default.")}`
      : html` ${t("Start Ollama with")} <code>OLLAMA_ORIGINS=${origin}</code> ${t("so it accepts requests from this site.")}`
  }

  private keyStorageHint() {
    const draft = this.draft!
    if(draft.keyMode === "memory") return "The key is not stored. Enter it again after closing this tab."
    if(draft.keyMode === "encrypted") return "The key is encrypted with AES-GCM using your passphrase, which is never stored. Unlock it after each reload."
    let host = ""
    try { host = new URL(normalizeURLInput(draft.baseUrl)).host }
    catch { /* The endpoint field reports invalid URLs on save. */ }
    return `The key stays in this browser until you delete the provider. Documents and widgets cannot read it, and it is sent only to ${host || "this provider"}.`
  }

  /** A cloud service's provider: read-only, with no key, endpoint or deletion. */
  private renderManagedProvider() {
    const draft = this.draft!
    const host = this.store?.backendHost || "your cloud service"
    return html`
      <div class="managed-provider">
        <p class="hint">${t("Provided by")} ${host}${t(". The service runs it with its own key, so there is nothing to enter here, and it cannot be changed or deleted.")}</p>
        ${this.store?.credentialStatus(draft) === "missing"
          ? html`<p class="feedback error" role="status">${host} ${t("cannot run this provider right now. Choose another provider, or try again later.")}</p>`
          : nothing}
        <section class="models-section" aria-labelledby="models-title">
          <div class="models-header">
            <span id="models-title">${t("Models")}</span>
            <button class="models-refresh" type="button" aria-label=${t("Refresh models")}
              title=${this.loading ? t("Loading models…") : t("Refresh models")}
              ?disabled=${this.loading || !this.canFetchModels()} ?data-loading=${this.loading}
              @click=${this.fetchModels}
            ><span class="models-refresh-icon" aria-hidden="true">${ribbonIcon("Refresh")}</span></button>
          </div>
          ${draft.models.length ? html`
            <div class="model-list" role="list" aria-label=${t("Available models")}>
              ${draft.models.map(model => this.renderModelCard(model))}
            </div>
          ` : html`<p class="model-empty">${t("The cloud service lists no models for this provider.")}</p>`}
        </section>
        ${this.error ? html`<p class="feedback error" role="alert">${this.error}</p>` : nothing}
        ${this.notice ? html`<p class="feedback notice" role="status">${this.notice}</p>` : nothing}
        ${this.embedded ? nothing : html`<div class="actions">
          <button class="dialog-button" type="button" @click=${this.close}>${t("Close")}</button>
        </div>`}
      </div>
    `
  }

  private renderProviderForm() {
    if(!this.draft) return nothing
    if(this.draft.managed) return this.renderManagedProvider()
    const existing = Boolean(this.store?.provider(this.draft.id))
    const encryptedStored = Boolean(this.store?.vault.hasEncrypted(this.draft.id))
    const modelFetchReady = this.canFetchModels()
    // Hosted presets have a fixed endpoint; custom endpoints need it up front.
    const {keyUrl} = AI_PROVIDER_PRESETS[this.draft.preset]
    const hosted = Boolean(keyUrl)
    return html`
            <form @submit=${this.save}>
              <label>
                ${t("Name")}
                <input required .value=${this.draft.name} @input=${(event: Event) => this.updateDraft("name", (event.currentTarget as HTMLInputElement).value)}>
              </label>
              ${hosted ? nothing : this.renderEndpointField()}

              ${this.draft.auth !== "none" ? html`
                <fieldset class="credential-panel">
                  <legend>${t("API key")}</legend>
                  <span class="credential-status" id="credential-status">${this.credentialText()}</span>
                  <label for="api-key">${existing ? t("Replace API key (leave blank to keep it)") : t("API key")}</label>
                  <div class="secret-field">
                    <input
                      id="api-key"
                      type=${this.keyVisible ? "text" : "password"}
                      autocomplete="off"
                      autocorrect="off"
                      autocapitalize="none"
                      spellcheck="false"
                      aria-describedby="credential-status"
                      .value=${this.apiKey}
                      ?disabled=${this.loading}
                      @input=${this.updateAPIKey}
                    >
                    <button class="secret-toggle" type="button" aria-pressed=${this.keyVisible}
                      ?disabled=${this.loading}
                      @click=${() => { this.keyVisible = !this.keyVisible }}>${this.keyVisible ? t("Hide") : t("Show")}</button>
                  </div>
                  ${keyUrl ? html`<a class="key-link" href=${keyUrl} target="_blank" rel="noopener noreferrer">${t("Get an API key from")} ${AI_PROVIDER_PRESETS[this.draft.preset].name}</a>` : nothing}
                  <fieldset class="key-storage" aria-describedby="key-storage-hint">
                    <legend>${t("Key storage")}</legend>
                    ${([["device", "Save in this browser"], ["encrypted", "Encrypted with a passphrase"], ["memory", "None"]] as const).map(([mode, label]) => html`
                      <label class="choice">
                        <input type="radio" name="key-storage" value=${mode} .checked=${live(this.draft!.keyMode === mode)}
                          @change=${() => this.updateDraft("keyMode", mode as AIKeyMode)}>
                        ${label}
                      </label>`)}
                    <span class="hint" id="key-storage-hint">${this.keyStorageHint()}</span>
                  </fieldset>
                  ${this.draft.keyMode === "encrypted" || encryptedStored ? html`
                    <label>
                      ${encryptedStored && !this.apiKey ? t("Unlock passphrase") : t("Encryption passphrase")}
                      <input
                        type="password"
                        minlength="8"
                        autocomplete="new-password"
                        .value=${this.passphrase}
                        @input=${(event: Event) => { this.passphrase = (event.currentTarget as HTMLInputElement).value }}
                      >
                    </label>
                    ${encryptedStored ? html`
                      <button class="dialog-button" type="button" ?disabled=${this.loading || !this.passphrase} @click=${this.unlock}>${t("Unlock existing key")}</button>
                    ` : nothing}
                  ` : nothing}
                </fieldset>
              ` : nothing}

              <section class="models-section" aria-labelledby="models-title">
                <div class="models-header">
                  <span id="models-title">${t("Models")}</span>
                  <button
                    class="models-refresh"
                    type="button"
                    aria-label=${t("Refresh models")}
                    title=${this.loading ? t("Loading models…") : t("Refresh models")}
                    ?disabled=${this.loading || !modelFetchReady}
                    ?data-loading=${this.loading}
                    @click=${this.fetchModels}
                  ><span class="models-refresh-icon" aria-hidden="true">${ribbonIcon("Refresh")}</span></button>
                </div>
                ${this.draft.models.length ? html`
                  <div class="model-list" role="list" aria-label=${t("Available models")}>
                    ${this.draft.models.map(model => this.renderModelCard(model))}
                  </div>
                ` : html`<p class="model-empty">${hosted
                  ? t("Enter your API key to load the models available to you.")
                  : t("Load the models from the endpoint, or add model IDs below.")}</p>`}
                ${hosted ? nothing : html`
                  <label for="model-entry">${t("Add a model ID")}</label>
                  <div class="model-entry">
                    <input id="model-entry" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false"
                      enterkeyhint="done" .value=${this.modelEntry} ?disabled=${this.loading}
                      @input=${(event: Event) => { this.modelEntry = (event.currentTarget as HTMLInputElement).value }}
                      @keydown=${(event: KeyboardEvent) => {
                        // Enter adds the model instead of saving the provider, but never mid-composition.
                        if(event.key !== "Enter" || event.isComposing) return
                        event.preventDefault()
                        this.addModel()
                      }}>
                    <button class="dialog-button" type="button" ?disabled=${this.loading || !this.modelEntry.trim()}
                      @click=${() => this.addModel()}>${t("Add")}</button>
                  </div>`}
              </section>

              <details class="advanced-options">
                <summary>${t("Advanced options")}</summary>
                <div class="advanced-options-content">
                  ${hosted ? this.renderEndpointField() : nothing}
                  <label>
                    ${t("Authentication")}
                    <select ?disabled=${this.loading} .value=${this.draft.auth} @change=${this.updateAuth}>
                      <option value="bearer">${t("Bearer API key")}</option>
                      <option value="api-key">${t("api-key header")}</option>
                      <option value="x-api-key">${t("x-api-key header")}</option>
                      <option value="none">${t("No authentication")}</option>
                    </select>
                  </label>
                  <label>
                    ${t("Additional model instructions (optional)")}
                    <textarea ?disabled=${this.loading} .value=${this.draft.customInstructions ?? ""} @input=${(event: Event) => this.updateDraft("customInstructions", (event.currentTarget as HTMLTextAreaElement).value)}></textarea>
                  </label>
                </div>
              </details>

              ${this.error ? html`<p class="feedback error" role="alert">${this.error}</p>` : nothing}
              ${this.notice ? html`<p class="feedback notice" role="status">${this.notice}</p>` : nothing}
              <div class="actions">
                ${existing ? html`
                  <button class="dialog-button danger" type="button" ?disabled=${this.loading} @click=${this.removeProvider}>
                    ${this.pendingDelete ? t("Confirm delete") : t("Delete provider")}
                  </button>
                ` : nothing}
                <button class="dialog-button" type="button" @click=${this.embedded ? this.cancelProviderDraft : this.close}>${t("Cancel")}</button>
                <button class="dialog-button primary" type="submit" ?disabled=${this.loading}>${this.loading ? t("Saving…") : t("Save provider")}</button>
              </div>
            </form>
    `
  }

  private renderPresetButtons() {
    return html`<div class="presets">${AI_PROVIDER_PRESET_CHOICES.map(preset => html`
      <button class="preset-button" type="button" ?disabled=${this.loading}
        aria-pressed=${this.embedded && (this.addingProvider || !this.store?.providers.length) && this.draft?.preset === preset ? "true" : "false"}
        @click=${() => this.startProvider(preset)}>${providerLogo(preset)}<span>${preset === "custom" ? t("Custom provider") : AI_PROVIDER_PRESETS[preset].name}</span></button>`)}</div>`
  }

  private renderProviderCards() {
    const providers = this.store?.providers ?? []
    return html`<section class="provider-cards" aria-labelledby="ai-settings-title">
      <h2 id="ai-settings-title">${t("AI providers")}</h2>
      <p class="hint provider-intro">${t("Use your own API key. The editor sends AI requests straight from this browser to the provider; documents and widgets cannot read your key.")}${
        providers.some(provider => provider.managed) ? ` Providers from ${this.store?.backendHost || "your cloud service"} run on the service's key instead.` : ""}</p>
      <div>
        <div class="providers" aria-label=${t("Configured providers")}>
          ${repeat(providers.filter(provider => !(this.loading && provider.id === this.draft?.id)), provider => provider.id, provider => html`
            <div class="provider-row" ?data-active=${this.store?.activeProviderId === provider.id}>
            <input type="radio" class="provider-radio" name="active-ai-provider" aria-label=${t("Use {provider}", {provider: provider.name})}
              .checked=${live(this.store?.activeProviderId === provider.id)} ?disabled=${this.loading}
              @change=${() => this.activateProvider(provider.id)}>
            <details class="provider-card"
              .open=${this.expandedProviders.has(provider.id)} @toggle=${(event: Event) => {
                const open = (event.currentTarget as HTMLDetailsElement).open
                if(open === this.expandedProviders.has(provider.id)) return
                const expanded = new Set(this.expandedProviders)
                if(open) expanded.add(provider.id)
                else expanded.delete(provider.id)
                this.expandedProviders = expanded
              }}>
              <summary class="provider-card-header">
                ${providerLogo(provider.preset)}
                <span class="provider-card-name">${provider.name}</span>
                ${provider.managed ? html`<span class="provider-badge managed">${t("Cloud service")}</span>` : nothing}
                ${this.store?.activeProviderId === provider.id ? html`<span class="provider-badge">${t("In use")}</span>` : nothing}
              </summary>
              <ai-settings-dialog embedded .providerId=${provider.id} .store=${this.store}
                .open=${this.open && this.expandedProviders.has(provider.id)}></ai-settings-dialog>
            </details>
            </div>
          `)}
        </div>
        <h3>${t("Add an AI provider")}</h3>
        ${this.renderPresetButtons()}
        ${this.addingProvider || !providers.length ? html`<div class="content new-provider-card">
          <header class="content-header"><h2>${t("Add")} ${this.draft?.name}</h2></header>${this.renderProviderForm()}
        </div>` : nothing}
        ${!this.addingProvider && providers.length && this.error ? html`<p class="feedback error" role="alert">${this.error}</p>` : nothing}
        ${!this.addingProvider && providers.length && this.notice ? html`<p class="feedback notice" role="status">${this.notice}</p>` : nothing}
      </div>
    </section>`
  }

  render() {
    if(!this.open || !this.draft) return nothing
    if(this.embedded) return this.providerId ? this.renderProviderForm() : this.renderProviderCards()
    const providers = this.store?.providers ?? []
    const existing = Boolean(this.store?.provider(this.draft.id))
    const content = html`
        <section class="dialog" tabindex="-1" @click=${(event: Event) => event.stopPropagation()}>
          <aside class="sidebar">
            <h2 id="ai-settings-title">${t("AI providers")}</h2>
            <div class="providers" aria-label=${t("Configured providers")}>
              ${providers.length ? providers.map(provider => html`
                <button
                  type="button"
                  aria-current=${provider.id === this.draft!.id}
                  ?disabled=${this.loading}
                  @click=${() => this.selectProvider(provider.id)}
                >${this.embedded ? html`<span class="provider-icon" aria-hidden="true">${ribbonIcon("AI")}</span>` : nothing}${provider.name}</button>
              `) : html`<p class="hint">${t("No providers configured yet.")}</p>`}
            </div>
            <h3>${t("Add provider")}</h3>
            ${this.renderPresetButtons()}
          </aside>
          <main class="content">
            <header class="content-header">
              <h2>${this.draft.managed ? this.draft.name : existing ? `Edit ${this.draft.name}` : `Add ${this.draft.name}`}</h2>
              ${this.embedded ? nothing : html`<button class="close" type="button" aria-label=${t("Close AI settings")} title=${t("Close AI settings")} @click=${this.close}>${ribbonIcon("Reject")}</button>`}
            </header>
            ${this.renderProviderForm()}
          </main>
        </section>
    `
    return this.embedded ? content : html`
      <dialog class="backdrop" aria-labelledby="ai-settings-title"
        @click=${this.handleBackdropClick}
        @cancel=${(event: Event) => { event.preventDefault(); this.close() }}
        @close=${(event: Event) => { if(this.open && !(event.currentTarget as HTMLDialogElement).open) this.close() }}
      >${content}</dialog>
    `
  }
}

if(!customElements.get("ai-settings-dialog")) {
  customElements.define("ai-settings-dialog", AISettingsDialog)
}

declare global {
  interface HTMLElementTagNameMap {
    "ai-settings-dialog": AISettingsDialog
  }
}
