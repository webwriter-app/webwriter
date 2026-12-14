import {normalizeURLInput} from "../url-input.js"
import {LitElement, css, html} from "lit"
import {repeat} from "lit/directives/repeat.js"
import {keyed} from "lit/directives/keyed.js"
import {
  appCommands,
  isDefaultLayout,
  defaultAppSettings,
  getShortcutLayout,
  effectiveShortcutLayout,
  isDefaultHistoryShortcut,
  physicalShortcutForCommand,
  type KeyboardLayoutPreference,
  type ShortcutLayout,
  reservedShortcutReason,
  shortcutFromEvent,
  shortcutParts,
  type AppSettings,
  type AppCommand,
} from "../app-settings"
import {documentLanguageName, orderedLanguageOptions} from "../language-suggestions"
import {appIconUrl, ribbonIcon} from "../ribbon-icons"
import {documentLayoutLabel, documentLayoutModes, layoutKey, layoutForPreference, type WidgetLayout} from "./layout-preview"
import {cloudServiceURL, EDUMIX_URL, cloudServiceExpired, type CloudService} from "../cloud-services"
import {CloudProviderSignIn, connectCloudService} from "../backend-client"
import {forgetCloudSignIn, openCloudSignInWindow, startCloudSignIn} from "../cloud-sign-in"
import {normalizeProofreadingDictionary} from "../proofreading"
import componentLicenses from "virtual:component-licenses"
import {editorInteractionStyles} from "./editing-controls.styles"
import {language as interfaceLanguage, languageDirection, SiteLanguageController, t} from "../site-language"
import "./site-language-switcher"

const EDUMIX_HOST = new URL(EDUMIX_URL).host

function commandCopy(command: AppCommand) {
  const subject = command.messages ? t(command.messages.subject) : ""
  const translate = (source: string, template?: string) =>
    template && t(template) !== template ? t(template, {subject}) : t(source)
  return {
    label: translate(command.label, command.messages?.label),
    description: translate(command.description, command.messages?.description),
  }
}

export type SettingsTab = "Editor" | "AI" | "Cloud" | "Commands"

export class SettingsPanel extends LitElement {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    widgetLayouts: {attribute: false},
    settings: {attribute: false},
    tab: {attribute: false},
    recordingCommandId: {type: String, state: true},
    message: {type: String, state: true},
    error: {type: String, state: true},
    signingIn: {type: String, state: true},
    cloudError: {type: String, state: true},
    providerType: {type: String, state: true},
  }

  tab: SettingsTab = "Editor"

  static styles = css`
    ${editorInteractionStyles}
    :host {
      box-sizing: border-box;
      display: block;
      width: 100%;
      min-height: 0;
      color: #2f3742;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    [hidden] { display: none !important; }
    .settings-tab-panel { min-width: 0; }
    slot[name="ai"] { display: block; padding-top: 1.5rem; }

    #licenses-dialog {
      box-sizing: border-box;
      width: min(48rem, calc(100vw - 2rem));
      max-height: calc(100dvh - 2rem);
      padding: 1rem;
      border: 1px solid #c4ccd6;
      border-radius: .65rem;
      color: inherit;
      background: white;
      overflow: hidden;
    }
    #licenses-dialog[open] { display: flex; flex-direction: column; }
    #licenses-dialog::backdrop { background: rgb(15 23 42 / 45%); }
    #licenses-dialog header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
    #licenses-dialog h2 { margin: 0; font-size: 1rem; }
    .licenses-close { display: grid; flex: 0 0 auto; place-items: center; width: 2rem; height: 2rem; padding: 0; border: 0; border-radius: .35rem; color: inherit; background: transparent; cursor: pointer; }
    .licenses-close svg { display: block; width: 1.1rem; height: 1.1rem; }
    .licenses-close:hover { background: #f1f5f9; }
    .licenses-close:focus-visible { outline: 2px solid #3977c7; outline-offset: 2px; }
    #licenses-dialog pre {
      min-height: 0;
      margin: 1rem 0 0;
      overflow: auto;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      font-size: .72rem;
      line-height: 1.5;
    }

    .command-icon {
      display: block;
      flex: 0 0 auto;
      width: 1rem;
      height: 1rem;
      color: #526b86;
    }

    .command-icon svg {
      display: block;
      width: 100%;
    }

    select {
      box-sizing: border-box;
      width: 100%;
      min-height: 2.25rem;
      padding-block: 0.35rem;
      padding-inline: 0.55rem 2rem;
      border: 1px solid #c4ccd6;
      border-radius: 0.35rem;
      color: #2f3742;
      background: #ffffff;
      appearance: none;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2 4l4 4 4-4' fill='none' stroke='%23526b86' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right .875rem center;
      background-size: .75rem .75rem;
      font: inherit;
      font-size: 0.75rem;
    }

    .settings-tab-panel[dir="rtl"] select {background-position: left .875rem center}

    .setting-description,
    .command-description,
    .shortcut-help {
      color: #687383;
      font-size: 0.66rem;
      line-height: 1.35;
    }

    .setting-description {
      margin: 0.3rem 0 0;
    }

    .setting-label {
      display: block;
      margin-bottom: 0.35rem;
      font-size: 0.72rem;
      font-weight: 600;
    }

    #settings-commands > .setting-card { margin-bottom: 1rem; }

    .setting-card + .setting-card {
      margin-top: 1rem;
    }

    .cloud-service {
      position: relative;
      margin-top: .7rem;
      padding: .75rem;
      border: 1px solid #c4ccd6;
      border-radius: .45rem;
    }
    .cloud-service[data-active] { border-color: #93b9e8; background: #f8fbff; }
    .cloud-service-header {
      display: flex;
      align-items: center;
      gap: .5rem;
      margin: 0;
      padding-right: 1.5rem;
      overflow-wrap: anywhere;
    }
    .cloud-service-header input { margin: 0; accent-color: #3977c7; }
    .local-settings { display: flex; align-items: center; gap: .75rem; }
    .local-settings > .setting-label { display: flex; align-items: center; gap: .5rem; flex: 0 0 auto; margin: 0; }
    .local-settings input[type="radio"] { margin: 0; accent-color: #3977c7; }
    .local-settings #local-username { flex: 1 1 18rem; width: 0; max-width: 18rem; min-width: 0; margin: 0; }
    #local-username:disabled { color: #8993a1; background: #f2f4f7; }
    .cloud-service-header .provider-icon { flex: 0 0 1.1rem; }
    .dictionary-words { display: flex; flex-wrap: wrap; gap: .4rem; margin: .65rem 0; padding: 0; list-style: none; }
    .dictionary-word { display: inline-flex; align-items: center; gap: .35rem; padding: .2rem .35rem; border: 1px solid #c4ccd6; border-radius: .3rem; font-size: .72rem; overflow-wrap: anywhere; }
    .dictionary-word button { border: 0; padding: 0; color: #687383; background: transparent; font: inherit; cursor: pointer; }
    .dictionary-form { display: flex; gap: .4rem; }
    .dictionary-form input { box-sizing: border-box; min-width: 0; flex: 1; padding: .4rem; border: 1px solid #c4ccd6; border-radius: .35rem; font: inherit; font-size: .75rem; }
    .provider-icon { display: block; width: 1.1rem; height: 1.1rem; }
    .provider-icon svg { display: block; width: 100%; height: 100%; }
    .cloud-service form, .cloud-identity, .new-provider { margin-top: .75rem; }
    .cloud-service input:not([type="radio"]), .new-provider input, #local-username {
      box-sizing: border-box; width: 100%; padding: .4rem; margin: .25rem 0;
      border: 1px solid #c4ccd6; border-radius: .35rem; font: inherit; font-size: .75rem;
    }
    .cloud-actions { display: flex; flex-wrap: wrap; gap: .4rem; margin-top: .4rem; }
    .cloud-button, .provider-types button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: .45rem;
      min-height: 2rem;
      padding: .4rem .65rem;
      border: 1px solid #c4ccd6;
      border-radius: .35rem;
      color: #2f3742;
      background: #f7f8fa;
      font: inherit;
      font-size: .72rem;
      font-weight: 600;
      cursor: pointer;
    }
    .cloud-button:hover, .provider-types button:hover { background: #eef4fb; border-color: #93b9e8; }
    .cloud-button.primary { color: white; background: #3977c7; border-color: #3977c7; }
    .cloud-button.primary:hover { background: #2e65ad; }
    .cloud-button:disabled, .provider-types button:disabled { opacity: .55; cursor: default; }
    .cloud-remove {
      position: absolute;
      top: .4rem;
      right: .4rem;
      width: 1.6rem;
      height: 1.6rem;
      padding: 0;
      border: 0;
      border-radius: .3rem;
      color: #687383;
      background: transparent;
      font: inherit;
      font-size: 1.1rem;
      line-height: 1;
      cursor: pointer;
    }
    .cloud-remove:hover { color: #9a3412; background: #fff0e8; }
    .provider-types { display: inline-flex; max-width: 100%; }
    .provider-types button { border-radius: 0; }
    .provider-types button:first-child { border-radius: .35rem 0 0 .35rem; }
    .provider-types button:last-child { border-radius: 0 .35rem .35rem 0; margin-left: -1px; }
    .provider-types button[aria-pressed="true"] { position: relative; color: #1e4f87; background: #e8f2fd; border-color: #3977c7; }
    .add-cloud-service { display: flex; flex-wrap: wrap; align-items: center; gap: .65rem; margin-top: 1rem; }
    .add-provider-label { flex: 0 0 auto; margin: 0; }
    .cloud-button:focus-visible, .cloud-remove:focus-visible, .provider-types button:focus-visible,
    .cloud-service input:focus-visible, .new-provider input:focus-visible, #local-username:focus-visible,
    .dictionary-form input:focus-visible, .dictionary-word button:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 2px;
    }

    .checkbox-setting {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 0.1rem 0.5rem;
      align-items: start;
      margin-top: 0.7rem;
      cursor: pointer;
    }

    .checkbox-setting input {
      width: 1rem;
      height: 1rem;
      margin: 0.05rem 0 0;
      accent-color: #3977c7;
    }

    .checkbox-label {
      font-size: 0.72rem;
      font-weight: 650;
    }

    .checkbox-description {
      grid-column: 2;
      color: #687383;
      font-size: 0.64rem;
      line-height: 1.35;
    }

    .shortcut-help {
      margin: 0 0 0.5rem;
    }

    .status {
      min-height: 1.15rem;
      margin: 0.35rem 0;
      padding: 0.25rem 0.45rem;
      border-radius: 0.3rem;
      color: #1e4f87;
      background: #e6f1ff;
      font-size: 0.65rem;
      line-height: 1.25;
    }

    .status[data-error] {
      color: #9a3412;
      background: #fff0e8;
    }

    .cloud-heading {
      margin: 1.5rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 700;
      text-transform: uppercase;
    }

    .settings-panel > :first-child {
      margin-top: 0;
    }
    #settings-cloud > .setting-card > .cloud-heading { margin-top: 0; }

    .command-section + .command-section {
      margin-top: 0.32rem;
    }

    .command-list {
      display: grid;
      gap: 0.32rem;
    }

    .command-category {
      margin-top: 0.5rem;
    }

    .command-category summary {
      padding: 0.5rem 0.2rem;
      color: #202a36;
      font-size: 0.72rem;
      font-weight: 700;
      cursor: pointer;
    }

    .command-row {
      display: grid;
      grid-template-columns: minmax(9rem, 1fr) minmax(10rem, 0.8fr);
      align-items: stretch;
      gap: 0.5rem;
    }

    .command-details {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      grid-template-rows: auto auto;
      align-content: center;
      gap: 0.05rem 0.45rem;
      min-width: 0;
      padding: 0.3rem 0.2rem;
    }

    .command-icon {
      grid-row: 1 / 3;
      align-self: center;
    }

    .command-label {
      overflow: hidden;
      color: #202a36;
      font-size: 0.7rem;
      font-weight: 700;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .command-description {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .shortcut-button {
      box-sizing: border-box;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.25rem;
      min-height: 2.6rem;
      padding: 0.35rem 0.5rem;
      border: 1px solid #aeb8c4;
      border-radius: 0.3rem;
      color: #2f3742;
      background: #f7f8fa;
      font: inherit;
      cursor: pointer;
    }

    .shortcut-button:hover,
    .shortcut-button[data-recording] {
      border-color: #3977c7;
      color: #1e4f87;
      background: #e8f2fd;
    }

    .command-category summary:focus-visible,
    .shortcut-button:focus-visible,
    select:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 1px;
    }

    kbd {
      min-width: 1rem;
      padding: 0.12rem 0.3rem;
      border: 1px solid #ccd3dc;
      border-bottom-width: 2px;
      border-radius: 0.25rem;
      color: inherit;
      background: #ffffff;
      box-shadow: 0 1px 0 rgb(0 0 0 / 6%);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.64rem;
      font-weight: 650;
      white-space: nowrap;
    }

    .shortcut-empty,
    .shortcut-recording {
      color: #687383;
      font-size: 0.66rem;
      font-weight: 600;
    }

    @media (max-width: 34rem) {
      .command-row {
        grid-template-columns: minmax(0, 1fr);
        gap: 0.1rem;
      }

      .shortcut-button {
        min-height: 2.1rem;
      }
    }
  `

  widgetLayouts: WidgetLayout[] = []
  settings: AppSettings = defaultAppSettings()
  private recordingCommandId = ""
  private suppressSettingsDialogCancel = false
  private settingsDialogCancelTimer: ReturnType<typeof setTimeout> | undefined
  private settingsDialog: HTMLDialogElement | null = null
  private message = ""
  private error = ""
  private signingIn = ""
  private cloudError = ""
  private providerType: CloudService["type"] | null = null
  private signInController: AbortController | null = null

  private shortcutLayout?: ShortcutLayout
  private refreshShortcutLayout = async () => {
    this.shortcutLayout = await getShortcutLayout()
    if(this.isConnected) this.requestUpdate()
  }

  connectedCallback() {
    super.connectedCallback()
    void this.refreshShortcutLayout()
    this.ownerDocument.defaultView?.addEventListener("focus", this.refreshShortcutLayout)
    this.settingsDialog = this.closest("dialog")
    this.settingsDialog?.addEventListener("cancel", this.handleSettingsDialogCancel, true)
  }

  disconnectedCallback() {
    this.ownerDocument.defaultView?.removeEventListener("focus", this.refreshShortcutLayout)
    this.settingsDialog?.removeEventListener("cancel", this.handleSettingsDialogCancel, true)
    this.settingsDialog = null
    clearTimeout(this.settingsDialogCancelTimer)
    this.suppressSettingsDialogCancel = false
    const licenses = this.renderRoot.querySelector<HTMLDialogElement>("#licenses-dialog")
    if(licenses?.open) licenses.close()
    this.signInController?.abort()
    this.signingIn = ""
    this.providerType = null
    this.renderRoot.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(input => {input.value = ""})
    super.disconnectedCallback()
  }

  private handleSettingsDialogCancel = (event: Event) => {
    if(!this.recordingCommandId && !this.suppressSettingsDialogCancel) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.suppressSettingsDialogCancel = false
    clearTimeout(this.settingsDialogCancelTimer)
  }

  private changeCloudServices(cloudServices: CloudService[], activeCloudServiceId = this.settings.activeCloudServiceId) {
    this.emitSettings({...this.settings, cloudServices, activeCloudServiceId, cloudServicesConfigured: true})
  }

  private async chooseProvider(type: CloudService["type"] | null) {
    this.cloudError = ""
    this.providerType = type
    await this.updateComplete
    this.renderRoot.querySelector<HTMLInputElement>('.new-provider input')?.focus()
  }

  private async addCloudService(event: SubmitEvent) {
    event.preventDefault()
    if(!this.providerType || this.signingIn) return
    const form = event.currentTarget as HTMLFormElement
    try {
      const type = this.providerType
      const url = cloudServiceURL(type === "edumix" ? EDUMIX_URL : normalizeURLInput(form.querySelector<HTMLInputElement>('[name="url"]')!.value))
      const service = {id: crypto.randomUUID(), type, url, username: form.querySelector<HTMLInputElement>('[name="username"]')?.value.trim() ?? ""}
      this.changeCloudServices([...this.settings.cloudServices, service])
      this.cloudError = ""
      this.providerType = null
      await this.signIn(service, event)
    }
    catch(error) {this.cloudError = error instanceof Error ? error.message : String(error)}
  }

  private renderProviderIcon(type: CloudService["type"]) {
    return type === "edumix" ? html`<img class="provider-icon" src=${appIconUrl} alt="">`
      : html`<span class="provider-icon" aria-hidden="true">${ribbonIcon("Cloud")}</span>`
  }

  /** Edumix and services that advertised an identity provider sign in there, not with a password here. */
  private signsInWithProvider(service?: CloudService) {
    return (service?.type ?? this.providerType) === "edumix" || Boolean(service?.oidc)
  }

  private renderCredentials(service?: CloudService) {
    if(service?.authentication !== "none" && this.signsInWithProvider(service)) {
      const host = service ? new URL(service.oidc?.issuer ?? service.url).host : EDUMIX_HOST
      return html`<p class="setting-description">${t("You sign in on {host}; WebWriter never sees your password.", {host})}</p>`
    }
    const required = (service?.type ?? this.providerType) === "edumix" && service?.authentication !== "none"
    return html`
      <label class="setting-label">${t("Username")}
        <input name="username" autocomplete="username" aria-label=${service ? `Username for ${service.url}` : t("Username")}
          ?required=${required} .value=${service?.username ?? ""}
          @input=${(event: Event) => service && this.changeCloudServices(this.settings.cloudServices.map(value => value.id === service.id
            ? {...value, username: (event.currentTarget as HTMLInputElement).value, accessToken: undefined, expiresAt: undefined} : value))}>
      </label>
      ${service?.authentication !== "none" ? html`<label class="setting-label">${t("Password")}
        <input name="password" type="password" autocomplete="current-password" aria-label=${service ? `Password for ${service.url}` : t("Password")} ?required=${required}>
      </label>` : ""}`
  }

  private async signIn(service: CloudService, event: SubmitEvent) {
    event.preventDefault()
    if(this.signingIn) return
    const form = event.currentTarget as HTMLFormElement
    const password = form.querySelector<HTMLInputElement>('input[type="password"]')
    // Opened inside the click, before any request, so the browser does not block the window.
    const closeSignInWindow = this.signsInWithProvider(service) ? openCloudSignInWindow() : () => {}
    const controller = new AbortController()
    this.signInController = controller
    this.signingIn = service.id
    this.cloudError = ""
    try {
      if(service.oidc) {
        await this.signInOnProvider(service, service.oidc)
        return
      }
      const result = await connectCloudService(service, {password: password?.value ?? "", signal: controller.signal})
      closeSignInWindow()
      if(controller.signal.aborted || !this.isConnected
        || this.settings.cloudServices.find(value => value.id === service.id) !== service) return
      this.changeCloudServices(this.settings.cloudServices.map(value => value.id === service.id ? result.service : value), service.id)
    }
    catch(error) {
      if(!(error instanceof CloudProviderSignIn)) closeSignInWindow()
      if(controller.signal.aborted) return
      // The session names an identity provider: sign in there instead of with a password.
      if(error instanceof CloudProviderSignIn && this.isConnected) {
        try {await this.signInOnProvider(service, error.oidc)}
        catch(providerError) {
          closeSignInWindow()
          this.cloudError = providerError instanceof Error ? providerError.message : String(providerError)
        }
        return
      }
      this.cloudError = error instanceof Error ? error.message : String(error)
    }
    finally {
      if(password) password.value = ""
      if(this.signInController === controller) {
        this.signInController = null
        this.signingIn = ""
      }
    }
  }

  /** Signs in on the provider's login window and keeps its token on the selected service. */
  private async signInOnProvider(service: CloudService, oidc: NonNullable<CloudService["oidc"]>) {
    const withProvider = {...service, oidc}
    this.changeCloudServices(this.settings.cloudServices.map(value => value.id === service.id ? withProvider : value), service.id)
    let signedIn
    try {
      signedIn = await startCloudSignIn(withProvider)
    }
    catch(error) {
      // Closing the window is a change of mind, not an error.
      if(error instanceof Error && /closed/i.test(error.message)) return
      throw error
    }
    const current = this.settings.cloudServices.find(value => value.id === service.id)
    if(!current || !this.isConnected) return
    this.changeCloudServices(this.settings.cloudServices.map(value => value.id === service.id
      ? {...current, oidc, accessToken: signedIn.accessToken, expiresAt: signedIn.expiresAt} : value), service.id)
  }

  private removeCloudService(service: CloudService) {
    void forgetCloudSignIn(service)
    this.changeCloudServices(this.settings.cloudServices.filter(value => value.id !== service.id),
      this.settings.activeCloudServiceId === service.id ? null : this.settings.activeCloudServiceId)
  }

  private signOut(service: CloudService) {
    void forgetCloudSignIn(service)
    this.changeCloudServices(this.settings.cloudServices.map(value => value.id === service.id
      ? {...value, accessToken: undefined, expiresAt: undefined} : value))
  }

  private renderCloudSettings() {
    return html`<section class="setting-card" aria-label=${t("Identity and cloud services")}>
      <h2 class="cloud-heading">${t("Cloud services")}</h2>
      <div class="cloud-service local-settings" ?data-active=${!this.settings.activeCloudServiceId}>
        <label class="setting-label"><input type="radio" name="active-cloud" .checked=${!this.settings.activeCloudServiceId}
          @change=${() => this.changeCloudServices(this.settings.cloudServices, null)}> ${t("Local")}</label>
        <input id="local-username" aria-label=${t("Local username")} placeholder=${t("Username")} autocomplete="nickname"
          ?disabled=${Boolean(this.settings.activeCloudServiceId)} .value=${this.settings.localUsername}
          @input=${(event: Event) => this.emitSettings({...this.settings, localUsername: (event.currentTarget as HTMLInputElement).value})}>
      </div>
      ${repeat(this.settings.cloudServices, service => service.id, service => html`<div class="cloud-service" ?data-active=${this.settings.activeCloudServiceId === service.id}>
        <button class="cloud-remove" type="button" aria-label=${t("Remove {label}", {label: service.type === "edumix" ? EDUMIX_HOST : service.url})}
          title=${t("Remove provider")} @click=${() => this.removeCloudService(service)}>×</button>
        <label class="setting-label cloud-service-header"><input type="radio" name="active-cloud"
          .checked=${this.settings.activeCloudServiceId === service.id}
          @change=${() => this.changeCloudServices(this.settings.cloudServices, service.id)}>
          ${this.renderProviderIcon(service.type)}
          ${service.type === "edumix" ? EDUMIX_HOST : service.url}</label>
        ${service.authentication === "none" ? html`
          <p class="setting-description">${t("Available on this host · no sign-in required")}</p>
          <div class="cloud-identity">${this.renderCredentials(service)}</div>` : html`
          <form @submit=${(event: SubmitEvent) => this.signIn(service, event)}>
            ${this.renderCredentials(service)}
            <p class="setting-description">${cloudServiceExpired(service) ? t("Session expired. Sign in again.")
              : service.accessToken ? t("Signed in") : t("Sign in to connect.")}</p>
            <div class="cloud-actions"><button class="cloud-button primary" type="submit" ?disabled=${Boolean(this.signingIn)}>
              ${this.signingIn === service.id ? t("Signing in…") : t("Sign in")}</button>
              ${service.accessToken ? html`<button class="cloud-button" type="button" @click=${() => this.signOut(service)}>${t("Sign out")}</button>` : ""}
            </div>
          </form>`}
      </div>`)}
      <div class="add-cloud-service">
      <p class="setting-label add-provider-label">${t("Add a cloud service")}</p>
      <div class="provider-types" role="group" aria-label=${t("Provider type")}>
        <button type="button" aria-pressed=${this.providerType === "edumix"} aria-controls="new-cloud-provider"
          ?disabled=${Boolean(this.signingIn)} @click=${() => this.chooseProvider("edumix")}>${this.renderProviderIcon("edumix")}${EDUMIX_HOST}</button>
        <button type="button" aria-pressed=${this.providerType === "url"} aria-controls="new-cloud-provider"
          ?disabled=${Boolean(this.signingIn)} @click=${() => this.chooseProvider("url")}>${this.renderProviderIcon("url")}${t("Custom provider")}</button>
      </div>
      </div>
      <div id="new-cloud-provider">
        ${this.providerType ? keyed(this.providerType, html`<form class="new-provider" @submit=${this.addCloudService}>
          ${this.providerType === "url" ? html`<label class="setting-label">${t("Provider URL")}
            <input name="url" inputmode="url" aria-label=${t("Provider URL")} placeholder="https://cloud.example.org" required>
          </label>` : ""}
          ${this.renderCredentials()}
          <div class="cloud-actions">
            <button class="cloud-button primary" type="submit">${t("Sign in")}</button>
            <button class="cloud-button" type="button" @click=${() => this.chooseProvider(null)}>${t("Cancel")}</button>
          </div>
        </form>`) : ""}
      </div>
      ${this.cloudError ? html`<div class="status" data-error role="alert">${this.cloudError}</div>` : ""}
    </section>`
  }

  private emitSettings(settings: AppSettings) {
    this.settings = settings
    this.dispatchEvent(new CustomEvent<AppSettings>("settings-change", {
      detail: settings,
      bubbles: true,
      composed: true,
    }))
  }

  private addDictionaryWord(event: SubmitEvent) {
    event.preventDefault()
    const input = (event.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>("input")!
    const word = normalizeProofreadingDictionary([input.value])
    if(!word.length) return
    const proofreadingDictionary = normalizeProofreadingDictionary([...this.settings.proofreadingDictionary, ...word])
    if(proofreadingDictionary.length === this.settings.proofreadingDictionary.length) return
    this.emitSettings({...this.settings, proofreadingDictionary})
    input.value = ""
  }

  private renderProofreadingDictionary() {
    const words = this.settings.proofreadingDictionary
    return html`<section class="setting-card" aria-label=${t("Local dictionary")}>
      <h2 class="cloud-heading">${t("Local dictionary")}</h2>
      <p class="setting-description">${t("Words in this list are accepted by proofreading for this browser.")}</p>
      ${words.length ? html`<ul class="dictionary-words">${words.map((word, index) => html`<li class="dictionary-word">
        <span>${word}</span><button type="button" aria-label=${t("Remove {label}", {label: word})} @click=${() => this.emitSettings({...this.settings,
          proofreadingDictionary: this.settings.proofreadingDictionary.filter((_, wordIndex) => wordIndex !== index)})}>×</button>
      </li>`)}</ul>` : html`<p class="setting-description">${t("No words added.")}</p>`}
      <form class="dictionary-form" @submit=${this.addDictionaryWord}>
        <input aria-label=${t("Add dictionary word")} autocomplete="off" placeholder=${t("Add a word")} required>
        <button class="cloud-button primary" type="submit">${t("Add")}</button>
      </form>
      <div class="cloud-actions"><button class="cloud-button" type="button" ?disabled=${!words.length}
        @click=${() => this.emitSettings({...this.settings, proofreadingDictionary: []})}>${t("Clear dictionary")}</button></div>
    </section>`
  }

  private changeLanguage(event: Event) {
    this.message = ""
    this.error = ""
    this.emitSettings({...this.settings, language: (event.currentTarget as HTMLSelectElement).value})
  }

  private get selectedLayout() {
    const current = layoutForPreference(this.widgetLayouts, this.settings.defaultLayout)
    return current ? layoutKey(current) : this.settings.defaultLayout
  }

  private changeDefaultLayout(event: Event) {
    const mode = (event.currentTarget as HTMLSelectElement).value
    if(!isDefaultLayout(mode)) return
    this.emitSettings({...this.settings, defaultLayout: mode})
  }

  private changeDocumentLanguageUpdate(event: Event) {
    this.message = ""
    this.error = ""
    this.emitSettings({
      ...this.settings,
      updateDocumentLanguage: (event.currentTarget as HTMLInputElement).checked,
    })
  }

  private changeDisableAnimations(event: Event) {
    this.emitSettings({
      ...this.settings,
      disableAnimations: (event.currentTarget as HTMLInputElement).checked,
    })
  }

  private startRecording(commandId: string, event: MouseEvent) {
    // Ribbon pointer handling preserves editor focus; recording needs keyboard focus.
    const button = event.currentTarget as HTMLButtonElement
    button.focus({preventScroll: true})
    this.recordingCommandId = commandId
    this.message = "Press a new shortcut. Escape cancels; Backspace removes it."
    this.error = ""
  }

  private recordShortcut(commandId: string, event: KeyboardEvent) {
    if(this.recordingCommandId !== commandId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if(event.key === "Escape") {
      this.suppressSettingsDialogCancel = true
      clearTimeout(this.settingsDialogCancelTimer)
      this.settingsDialogCancelTimer = setTimeout(() => {
        this.suppressSettingsDialogCancel = false
      }, 0)
      this.recordingCommandId = ""
      this.message = "Shortcut change cancelled."
      this.error = ""
      return
    }
    if(event.key === "Backspace" || event.key === "Delete") {
      this.emitSettings({
        ...this.settings,
        shortcuts: {...this.settings.shortcuts, [commandId]: ""},
      })
      this.recordingCommandId = ""
      this.message = "Shortcut removed."
      this.error = ""
      return
    }

    const shortcut = shortcutFromEvent(event)
    if(!shortcut) {
      this.error = "Include Control, Command, Alt, or use a function key."
      return
    }
    const reserved = reservedShortcutReason(shortcut)
    if(reserved) {
      this.error = reserved
      return
    }

    const layout = effectiveShortcutLayout(this.settings.keyboardLayout, this.shortcutLayout)
    const previous = physicalShortcutForCommand(commandId, this.settings.shortcuts[commandId] ?? "", layout)
    const conflict = appCommands.find(command => (
      command.id !== commandId && physicalShortcutForCommand(command.id, this.settings.shortcuts[command.id] ?? "", layout) === shortcut
    ))
    const asRecorded = (id: string, value: string) => isDefaultHistoryShortcut(id, value) ? `Physical:${value}` : value
    const shortcuts = {...this.settings.shortcuts, [commandId]: asRecorded(commandId, shortcut)}
    if(conflict) shortcuts[conflict.id] = asRecorded(conflict.id, previous)
    this.emitSettings({...this.settings, shortcuts})
    this.recordingCommandId = ""
    this.error = ""
    this.message = conflict
      ? `${conflict.label} was using that shortcut, so the two shortcuts were swapped.`
      : "Shortcut updated."
  }

  showLicenses() {
    this.renderRoot.querySelector<HTMLDialogElement>("#licenses-dialog")?.showModal()
  }

  resetSettings() {
    this.providerType = null
    this.recordingCommandId = ""
    this.error = ""
    this.message = "Settings reset to their defaults."
    this.emitSettings(defaultAppSettings())
  }

  private renderShortcut(commandId: string) {
    if(this.recordingCommandId === commandId) {
      return html`<span class="shortcut-recording">${t("Press shortcut…")}</span>`
    }
    const shortcut = this.settings.shortcuts[commandId] ?? ""
    const layout = isDefaultHistoryShortcut(commandId, shortcut) ? undefined : effectiveShortcutLayout(this.settings.keyboardLayout, this.shortcutLayout)
    return shortcut
      ? shortcutParts(shortcut, undefined, layout).map(part => html`<kbd>${part}</kbd>`)
      : html`<span class="shortcut-empty">${t("Not set")}</span>`
  }

  protected updated() {
    const keyboard = this.renderRoot.querySelector<HTMLSelectElement>("#keyboard-layout")
    if(keyboard && keyboard.value !== (this.settings.keyboardLayout ?? "auto")) keyboard.value = this.settings.keyboardLayout ?? "auto"
    const language = this.renderRoot.querySelector<HTMLSelectElement>("#document-language")
    if(language && language.value !== this.settings.language) language.value = this.settings.language
    const layout = this.renderRoot.querySelector<HTMLSelectElement>("#default-layout")
    if(layout && layout.value !== this.selectedLayout) layout.value = this.selectedLayout
  }

  private renderCommands(section: AppCommand["section"]) {
    return html`
      <div class="command-list">
        ${appCommands.filter(command => command.section === section).map(command => {
          const {label, description} = commandCopy(command)
          return html`
            <div class="command-row">
              <div class="command-details">
                <span class="command-icon" aria-hidden="true">${ribbonIcon(command.icon)}</span>
                <span class="command-label">${label}</span>
                <span class="command-description">${description}</span>
              </div>
              <button
                class="shortcut-button"
                type="button"
                aria-label=${t("Configure shortcut for {command}", {command: label})}
                aria-pressed=${this.recordingCommandId === command.id}
                ?data-recording=${this.recordingCommandId === command.id}
                @click=${(event: MouseEvent) => this.startRecording(command.id, event)}
                @keydown=${(event: KeyboardEvent) => this.recordShortcut(command.id, event)}
              >${this.renderShortcut(command.id)}</button>
            </div>
          `
        })}
      </div>
    `
  }

  render() {
    const sections = ["Document", "Editor", "Text", "Insert"] as const
    const elementSections = ["Table", "Graphic"] as const
    const language = this.settings.language
    const languageOptions = orderedLanguageOptions()
    return html`
      <div class="settings-panel">
        ${this.message || this.error ? html`
          <div class="status" role="status" aria-live="polite" ?data-error=${Boolean(this.error)}>
            ${t(this.error || this.message)}
          </div>
        ` : ""}
        <section id="settings-editor" role="tabpanel" aria-label=${t("Editor")} dir=${languageDirection(interfaceLanguage())} class="settings-tab-panel" ?hidden=${this.tab !== "Editor"}>
        <div class="setting-card"><site-language-switcher label=${t("Editor language")}></site-language-switcher></div>
        <section class="setting-card" aria-label=${t("Language")}>
          <label class="setting-label" for="document-language">${t("Document language")}</label>
          <select id="document-language" aria-label=${t("Document language")} .value=${language} @change=${this.changeLanguage}>
            ${language && !languageOptions.some(option => option.value === language)
              ? html`<option value=${language} selected disabled>${documentLanguageName(language)} ${t("(current)")}</option>` : ""}
            ${languageOptions.map(option => html`
              ${option.dividerBefore ? html`<hr>` : ""}
              <option value=${option.value} ?selected=${option.value === language}>${option.label}</option>
            `)}
          </select>
          <p class="setting-description">${t("Language for new documents and widgets.")}</p>
          <label class="checkbox-setting">
            <input
              type="checkbox"
              .checked=${this.settings.updateDocumentLanguage}
              @change=${this.changeDocumentLanguageUpdate}
            />
            <span class="checkbox-label">${t("Update language across document")}</span>
            <span class="checkbox-description">${t("When the language changes, update the active document language so its content and widgets inherit it.")}</span>
          </label>
        </section>

        <section class="setting-card" aria-label=${t("New documents")}>
          <label class="setting-label" for="default-layout">${t("Default layout")}</label>
          <select id="default-layout" .value=${this.selectedLayout} @change=${this.changeDefaultLayout}>
            ${documentLayoutModes.filter(mode => mode === "document" || !this.widgetLayouts.length)
              .map(mode => html`<option value=${mode}>${t(documentLayoutLabel(mode))}</option>`)}
            ${this.widgetLayouts.map(layout => html`<option value=${layoutKey(layout)}>${layout.label}</option>`)}
          </select>
          <p class="setting-description">${t("Layout used when creating a new document.")}</p>
        </section>

        <section class="setting-card" aria-label=${t("Text keyboard")}>
          <label class="checkbox-setting">
            <input type="checkbox" .checked=${this.settings.alwaysShowTextKeyboard}
              @change=${(event: Event) => this.emitSettings({...this.settings, alwaysShowTextKeyboard: (event.currentTarget as HTMLInputElement).checked})}
            />
            <span class="checkbox-label">${t("Offer the text keyboard on all devices")}</span>
            <span class="checkbox-description">${t("Use the on-screen keyboard for text editing on desktop as well as touch devices.")}</span>
          </label>
        </section>

        <section class="setting-card" aria-label=${t("Guided tour")}>
          <label class="checkbox-setting">
            <input
              type="checkbox"
              .checked=${this.settings.showGuidedTour}
              @change=${(event: Event) => this.emitSettings({...this.settings, showGuidedTour: (event.currentTarget as HTMLInputElement).checked})}
            />
            <span class="checkbox-label">${t("Show guided tour")}</span>
            <span class="checkbox-description">${t("A quick tour of the editor. Editing dismisses it.")}</span>
          </label>
        </section>

        <section class="setting-card" aria-label=${t("Widget updates")}>
          <label class="checkbox-setting">
            <input type="checkbox" .checked=${this.settings.autoUpdatePackages}
              @change=${(event: Event) => this.emitSettings({...this.settings, autoUpdatePackages: (event.currentTarget as HTMLInputElement).checked})}
            />
            <span class="checkbox-label">${t("Automatically update installed widgets")}</span>
            <span class="checkbox-description">${t("Install minor and patch updates for published widgets.")}</span>
          </label>
        </section>

        <section class="setting-card" aria-label=${t("Motion")}>
          <label class="checkbox-setting">
            <input
              type="checkbox"
              .checked=${this.settings.disableAnimations}
              @change=${this.changeDisableAnimations}
            />
            <span class="checkbox-label">${t("Disable animations and transitions")}</span>
            <span class="checkbox-description">${t("Make the editing interface respond instantly, including menus, panels, and selection indicators.")}</span>
          </label>
        </section>

        <section class="setting-card" aria-label=${t("Issues")}>
          <label class="checkbox-setting">
            <input type="checkbox" .checked=${!this.settings.proofreadingEnabledByDefault}
              @change=${(event: Event) => this.emitSettings({...this.settings, proofreadingEnabledByDefault: !(event.currentTarget as HTMLInputElement).checked})}
            />
            <span class="checkbox-label">${t("Disable checking for issues")}</span>
            <span class="checkbox-description">${t("Disable spelling, grammar, style, and accessibility checks.")}</span>
          </label>
        </section>
        ${this.renderProofreadingDictionary()}
        <details class="command-category developer-settings">
          <summary>${t("Developer settings")}</summary>
          <section class="setting-card" aria-label=${t("Local packages")}>
            <label class="checkbox-setting">
              <input type="checkbox" .checked=${this.settings.autoReloadPackages}
                @change=${(event: Event) => this.emitSettings({...this.settings, autoReloadPackages: (event.currentTarget as HTMLInputElement).checked})}
              />
              <span class="checkbox-label">${t("Auto-reload packages")}</span>
              <span class="checkbox-description">${t("Reload installed local packages when their files change.")}</span>
            </label>
            <label class="checkbox-setting">
              <input type="checkbox" .checked=${this.settings.autosaveCloudOnBundleChange}
                @change=${(event: Event) => this.emitSettings({...this.settings, autosaveCloudOnBundleChange: (event.currentTarget as HTMLInputElement).checked})}
              />
              <span class="checkbox-label">${t("Autosave cloud on bundle change")}</span>
              <span class="checkbox-description">${t("Advanced: When a bundle inside a package changes and a cloud-saved document is open, automatically save that document (use to debug on remote devices, e.g. mobile).")}</span>
            </label>
          </section>
        </details>

        </section>
        <section id="settings-ai" role="tabpanel" aria-label="AI" class="settings-tab-panel" ?hidden=${this.tab !== "AI"}>
        <section class="setting-card" aria-label=${t("AI availability")}>
          <label class="checkbox-setting">
            <input type="checkbox" .checked=${this.settings.disableAI}
              @change=${(event: Event) => this.emitSettings({...this.settings, disableAI: (event.currentTarget as HTMLInputElement).checked})}
            />
            <span class="checkbox-label">${t("Disable AI")}</span>
            <span class="checkbox-description">${t("Hide the AI bar and AI toolbox tab.")}</span>
          </label>
          <label class="checkbox-setting">
            <input type="checkbox" .checked=${this.settings.allowAIPackageInstall}
              @change=${(event: Event) => this.emitSettings({...this.settings, allowAIPackageInstall: (event.currentTarget as HTMLInputElement).checked})}
            />
            <span class="checkbox-label">${t("Let AI install widget packages")}</span>
            <span class="checkbox-description">${t("The AI can add up to three packages from the widget catalog for a change. Rejecting the change removes them again.")}</span>
          </label>
        </section>
          <slot name="ai"></slot>
        </section>
        <section id="settings-cloud" role="tabpanel" aria-label=${t("Cloud")} class="settings-tab-panel" ?hidden=${this.tab !== "Cloud"}>
          ${this.renderCloudSettings()}
        </section>
        <section id="settings-commands" role="tabpanel" aria-label=${t("Commands")} class="settings-tab-panel" ?hidden=${this.tab !== "Commands"}>
        <p class="shortcut-help">${t("Select a shortcut, then press its replacement. Reserved system and browser shortcuts cannot be assigned.")}</p>
        <section class="setting-card" aria-label=${t("Keyboard layout")}>
          <label class="setting-label" for="keyboard-layout">${t("Keyboard layout")}</label>
          <select id="keyboard-layout" .value=${this.settings.keyboardLayout ?? "auto"}
            @change=${(event: Event) => this.emitSettings({...this.settings, keyboardLayout: (event.currentTarget as HTMLSelectElement).value as KeyboardLayoutPreference})}>
            <option value="auto">${t("Automatic")}</option>
            <option value="qwerty">${t("QWERTY")}</option>
            <option value="qwertz">${t("QWERTZ (German)")}</option>
            <option value="azerty">${t("AZERTY (French)")}</option>
            <option value="awerty">${t("ÄWERTY (Turkmen)")}</option>
            <option value="querty">${t("QÜERTY (Azerbaijani Latin)")}</option>
            <option value="dvorak">${t("Dvorak (US)")}</option>
            <option value="colemak">${t("Colemak")}</option>
            <option value="workman">${t("Workman")}</option>
          </select>
          <p class="setting-description">${t("Controls shortcut labels. Automatic uses your browser's keyboard layout when available, or guesses from your browser language.")}</p>
        </section>
        ${sections.map(section => html`
          <section class="command-section" aria-label=${t("{section} commands", {section: t(section)})}>
            ${this.renderCommands(section)}
          </section>
        `)}
        ${elementSections.map(section => html`
          <details class="command-category">
            <summary>${section} ${t("commands")}</summary>
            ${this.renderCommands(section)}
          </details>
        `)}
        </section>
      </div>
      <dialog id="licenses-dialog" aria-labelledby="licenses-title">
        <header>
          <h2 id="licenses-title">${t("Licenses of components")}</h2>
          <button class="licenses-close" type="button" aria-label=${t("Close licenses")} title=${t("Close licenses")}
            @click=${() => this.renderRoot.querySelector<HTMLDialogElement>("#licenses-dialog")?.close()}
          >${ribbonIcon("Reject")}</button>
        </header>
        <pre>${componentLicenses}</pre>
      </dialog>
    `
  }
}

if(!customElements.get("settings-panel")) {
  customElements.define("settings-panel", SettingsPanel)
}

declare global {
  interface HTMLElementTagNameMap {
    "settings-panel": SettingsPanel
  }
}
