import type {DomEditorToolbox} from "./toolbox"
import {cloudConnectionRequired} from "../cloud-services"
import {normalizeURLInput} from "../url-input.js"
import {css, html, noChange, nothing, render} from "lit"
import {guard} from "lit/directives/guard.js"
import {repeat} from "lit/directives/repeat.js"
import {when} from "lit/directives/when.js"
import "./qr-code"
import type {QRCodeElement} from "./qr-code"
import {styleMap} from "lit/directives/style-map.js"
import {aiChatStyles} from "./ai-chat.styles"
import {sharingLinkStyles, switchInputStyles} from "./dropdown-content.styles"
import {documentDialogStyles} from "./document-dialog.styles"
import type {LrsStatus} from "../live-session-lrs"
import type {ReplayLrsProgress} from "../live-session-replay-lrs"
import type {RecoveredSession} from "../live-session-recovery"
import {version} from "../../package.json"
import {
  aiReplyHistory,
  completeAIConversation,
  prepareAIConversation,
  runAITurn,
  type AIChatReply,
  type AIAttachment,
  type AIConversationMessage,
  type AIConversationMemory,
  type AIDocumentToolCall,
  type AIDocumentToolHandler,
  type AIEffort,
  type AICompletionOptions,
  type AIChangeDecision,
} from "../ai-client"
import {AIProviderStore, DEFAULT_AI_EFFORT, aiModelDisplayName, aiModelEffort, isAIChatModel, sortAIChatModels, splitAIChatModelVersions, type AIProviderConfig} from "../ai-provider"
import {isAIEditTool} from "../ai-tools"
import {persistAppSettings, type AppSettings} from "../app-settings"
import type {BackendClient} from "../backend-client"
import {type AIEditReviewAction as AIReviewChoice, type PresenceUser, type UndoState} from "../editor-bridge"
import {isMediaCaptureMode, mediaCaptureModes, mediaCaptureOptions, type MediaType} from "../media"
import {primaryDrawerMarkNames} from "../marks"
import {packageKeywordPresentations} from "../package-keywords"
import {packagePreviewCandidates} from "../package-preview"
import type {PackageMember, WebWriterPackage} from "../packages"
import {isCompatibleSnippet, packageAction, packageCompatibleSnippets, packageDisplayText, packageMemberAction, packageMemberCategory, packageMemberIcon, packageToggleAction, packageUpdateAction, packageUpdateKind} from "../packages"
import {groupInsertablesByCategory} from "../insertion"
import {safeCssColor} from "../css-color"
import {ribbonIcon} from "../ribbon-icons"
import {uiMotionDisabled} from "../utility"
import {t, SiteLanguageController, language, siteLanguageRevision} from "../site-language"
import "./ai-settings"
import "./element-attribute-editor"
import "./element-style-editor"
import {emptyElementHTML, insertionMenuItems, ribbonElementTag} from "./insertion-menu"
import {fixedPopupPosition} from "./popup-position"
import "./package-search"
import "./ribbon-button"
import {type RibbonButton, type RibbonButtonDetails} from "./ribbon-button"
import "./ribbon-combobox"
import type {RibbonCombobox} from "./ribbon-combobox"
import "./ribbon-drawer"
import {RibbonDrawer} from "./ribbon-drawer"
import "./ribbon-menu"
import {type RibbonMenu, type RibbonMenuButton, type RibbonMenuGroup} from "./ribbon-menu"
import {
  aiEfforts,
  aiStockPrompts,
  contextDrawerPolicy,
  listInsertionOptions,
  menuGroups,
  fileFormatButtons,
  menuTabs,
  orderedListStyles,
  insertMathStructureButtons,
  type RibbonMenuName,
} from "./ribbon-menu-config"
import "./ribbon-tab"
import {layoutKey, type WidgetLayout} from "./layout-preview"
import "./settings-panel"
import {type SettingsPanel, type SettingsTab} from "./settings-panel"
import {EditingControls} from "./editing-controls"

/** Searches openly licensed media of a media type (media-search-dialog.ts). */
const mediaSearchButton = (type: MediaType) => ({label: "Find online", action: `media-search:${type === "picture" || type === "img" ? "image" : type}`, icon: "Search"})

export type LiveLearnerRibbonItem = {
  id: string
  name: string
  initials: string
  color: string
  connected: boolean
  enabled: boolean
  submitted?: boolean
}

type PackageSearchResult = {pkg: WebWriterPackage, members: PackageMember[], match?: PackageMember}

type AIChatMessage = {
  id: string
  role: "user" | "assistant" | "event"
  content: string
  attachments?: AIAttachment[]
  edit?: AIEditProtocol
  question?: Pick<AIChatReply, "suggestions">
  queueState?: "queued" | "cancelled"
  todos?: AITodo[]
}

type AITodo = {
  title: string
  state: "pending" | "working" | "review" | "done" | "rejected" | "failed" | "stopped" | "skipped"
  findings?: string[]
}
type AIPlanLocation = {chatId: string, messageId: string}
type AIStepDecision = AIChangeDecision

type QueuedAIPrompt = {prompt: string, chatId: string, messageId: string, attachments: AIAttachment[]}

type AIChat = {
  id: string
  messages: AIChatMessage[]
  memory?: AIConversationMemory
  prompt?: string
  attachments?: AIAttachment[]
  error?: string
  dismissedReplyId?: string
  autoMode?: boolean
}

type AIPromptSubmitDetail = {
  prompt: string
  chatId: string
  providerId: string
  model: string
  effort: AIEffort
  attachments: {name: string, mimeType: string, size: number}[]
}

type PendingAIEdit = {
  call: AIDocumentToolCall
  chatId: string
  summary: string
  packages?: string[]
  previewing: boolean
  deciding: boolean
  queuedDecision?: AIReviewChoice
  comment?: string
  resolve: (value: unknown) => void
  onDecision?: (decision: AIStepDecision) => void
}

type AIEditProtocol = {
  call: AIDocumentToolCall
  editId: string
  summary: string
  decision: "queued" | "review" | "accepted" | "rejected" | "revision-requested" | "failed" | "undone"
  busy?: boolean
  /** Widget packages the AI installed for this change. */
  packages?: string[]
  /** Packages it installed that the document no longer uses after an undo. */
  unusedPackages?: {name: string, label: string}[]
}

export type AIEditReviewAction = "preview" | "accept" | "reject" | "goto" | "undo" | "redo" | "remove-packages"
export type AIEditReviewHandler = (action: AIEditReviewAction, call: AIDocumentToolCall, options?: {signal?: AbortSignal, revising?: boolean}) => Promise<unknown>


/** Embedded (embed-entry.ts), the host page owns the file: Save without format choices, and Print. */
export function embeddedFileButtons(buttons: RibbonMenuButton[]): RibbonMenuButton[] {
  return buttons.flatMap(button => {
    const label = typeof button === "string" ? button : button.label
    if(label === "Save") return [{...(typeof button === "string" ? {label} : button), submenu: []}]
    return label === "Print" ? [button] : []
  })
}

/** The editor's tabbed, responsive ribbon toolbar. */
export class AppRibbon extends EditingControls {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    ...EditingControls.properties,
    expanded: {type: Boolean, reflect: true},
    fullscreenControls: {type: Boolean, attribute: "fullscreen-controls", reflect: true},
    fullscreenToolbox: {attribute: false},
    heightConstrained: {state: true},
    menuOpen: {type: Boolean, reflect: true},
    documentDialog: {state: true},
    settingsTab: {state: true},
    logoUrl: {type: String, attribute: "logo-url"},
    presenceUsers: {attribute: false},
    undoState: {attribute: false},
    collaborationLink: {attribute: false},
    linkSharingEnabled: {type: Boolean},
    linkSharingBusy: {type: Boolean},
    collaborationStatus: {type: String},
    collaborationError: {type: String},
    packages: {attribute: false},
    interfaceLanguage: {attribute: false},
    documentLanguage: {attribute: false},
    editingSnippetId: {attribute: false},
    widgetLayouts: {attribute: false},
    installedPackages: {attribute: false},
    recentDocuments: {attribute: false},
    localPackagesLoading: {type: Boolean, attribute: false},
    localPackageError: {type: String, attribute: false},
    packagesLoading: {type: Boolean, attribute: "packages-loading"},
    busyPackageNames: {attribute: false},
    packageError: {type: String, attribute: "package-error"},
    packageSearchQuery: {type: String, state: true},
    breadcrumbVisible: {type: Boolean},
    packageDrawerOpen: {type: Boolean, reflect: true, attribute: "package-drawer-open"},
    packageVisibleCount: {type: Number, state: true},
    fileName: {type: String, attribute: "file-name"},
    fileDirty: {type: Boolean, attribute: "file-dirty"},
    embedded: {type: Boolean},
    closeLabel: {type: String, attribute: "close-label"},
    previewLocked: {type: Boolean, attribute: "preview-locked"},
    previewActive: {type: Boolean, attribute: "preview-active"},
    previewTransitioning: {type: Boolean, attribute: "preview-transition", reflect: true},
    liveSessionActive: {type: Boolean, attribute: "live-session-active"},
    liveSessionRole: {type: String, attribute: "live-session-role"},
    liveSessionLink: {type: String, attribute: "live-session-link"},
    sessionSetActive: {type: Boolean, attribute: false},
    completedLiveReplayCount: {type: Number, attribute: false},
    recoveredReplay: {attribute: false},
    recoveredReplayCount: {type: Number, attribute: false},
    recoveryBusy: {type: Boolean, attribute: false},
    restoredRecoveryId: {type: String, attribute: false},
    savingLiveReplay: {type: Boolean, attribute: false},
    replayActive: {type: Boolean, attribute: false},
    lrsStatus: {attribute: false},
    lrsError: {type: String, attribute: false},
    replayLrsStatus: {attribute: false},
    exportingReplayDataset: {type: Boolean, attribute: false},
    replaySelectedLearner: {type: String, attribute: false},
    replayPackageNote: {type: Boolean, attribute: false},
    liveLearners: {attribute: false},
    aiChatOpen: {type: Boolean, attribute: false},
    aiStockPromptsOpen: {state: true},
    aiChatSearch: {state: true},
    aiToolboxTarget: {attribute: false},
    aiExpandedModelProviders: {state: true},
    activeAIChat: {attribute: false, state: true},
    aiModel: {type: String, state: true},
    aiEffort: {type: String, state: true},
    aiProviders: {attribute: false, state: true},
    aiBusy: {type: Boolean, state: true},
    queuedAIPrompts: {state: true},
    aiProgress: {type: String, state: true},
    aiInstallProgress: {state: true},
    pendingAIEdit: {attribute: false, state: true},
    aiClarification: {attribute: false, state: true},
    aiDocumentToolHandler: {attribute: false},
    aiEditReviewHandler: {attribute: false},
    backendClient: {attribute: false},
    aiBackendClient: {attribute: false},
    backendState: {type: String, attribute: "backend-state"},
    cloudSessionWarning: {type: String},
  }

  static styles = css`
    ${EditingControls.styles}

    :host {
      box-sizing: border-box;
      display: block;
      position: relative;
      /* Ribbon menus and drawers must paint above the toolbox and its tabs. */
      z-index: 3;
      width: 100%;
      height: 140px;
      max-height: 140px;
      overflow: visible;
      color: #2f3742;
      background: #ffffff;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      -webkit-user-select: none;
      user-select: none;
      transition: none;
    }

    :host([preview-transition]) {
      overflow: hidden;
    }

    :host(:not([expanded])) {
      height: 120px;
      max-height: 40px;
    }

    :host([expanded][drawers-collapsed]) {
      height: 90px;
      max-height: 90px;
      --ribbon-drawer-summary-direction: row;
    }

    :host(:not([expanded])) .ribbon {
      background: #f2f2f2;
    }

    :host([fullscreen-controls]) {
      height: 40px;
      max-height: 40px;
      background: rgb(242 242 242 / 50%);
    }

    :host([fullscreen-controls]) .ribbon { background: transparent; }

    .ribbon {
      box-sizing: border-box;
      container: ribbon / inline-size;
      display: flex;
      flex-direction: column;
      position: relative;
      height: 100%;
      border-bottom: 0.5px solid #d8dee6;
      background: #ffffff;
      --ribbon-area-background: #f2f2f2;
      --ribbon-area-border: #d8dee6;
      --ribbon-compact-bar-height: 24px;
      --ribbon-preview-tab-width: 2.5rem;
      --ribbon-preview-tab-radius: 0.35rem;
      transition: var(--ww-ui-transition, background-color 180ms ease);
    }

    .ribbon.preview {
      --ribbon-control-color: #000;
      --ribbon-qr-filter: brightness(0);
    }

    :host([expanded]) .ribbon.preview {
      background: var(--ribbon-area-background);
    }

    :host([expanded]) .ribbon.preview .ribbon-top {
      background:
        linear-gradient(white, white) left top / calc(100% - var(--ribbon-preview-tab-width)) 100% no-repeat,
        linear-gradient(white, white) right top / var(--ribbon-preview-tab-width) var(--ribbon-preview-tab-radius) no-repeat;
    }

    :host([expanded]) .ribbon.preview:dir(rtl) .ribbon-top {
      background-position: right top, left top;
    }

    .ribbon-top {
      box-sizing: border-box;
      display: flex;
      flex: 0 0 40px;
      position: relative;
      align-items: center;
      height: 40px;
      min-height: 40px;
      padding: 0;
      gap: 0;
      z-index: 1;
    }

    :host([menuopen]) .ribbon-top {
      /* Let the active tab cover the menu's top border at their shared edge. */
      z-index: 5;
    }

    .brand {
      box-sizing: border-box;
      display: flex;
      flex: 0 100 50px;
      position: relative;
      width: 50px;
      align-items: center;
      justify-content: flex-start;
      min-width: 37px;
      height: 40px;
      padding: 0 0 0 13px;
      border: 0;
      color: inherit;
      background: transparent;
      cursor: pointer;
    }

    .brand:hover:not(:disabled) .brand-logo {
      opacity: 0.8;
    }

    .ribbon-top[data-app-menu-tab] .brand::before {
      content: "";
      position: absolute;
      inset: 1px 0 -1px;
      box-sizing: border-box;
      background: #ffffff;
      border: solid #a8a8a8;
      border-width: 1px 0 0 1px;
      border-radius: 0.45rem 0 0 0;
      pointer-events: none;
    }

    .ribbon-top[data-app-menu-tab] .brand-logo {
      position: relative;
    }

    .ribbon-top[data-app-menu-tab] ribbon-tab[label="File"]::part(button) {
      border-left-color: transparent;
      border-top-left-radius: 0;
    }

    .brand:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: -2px;
    }

    .brand:disabled {
      cursor: default;
      opacity: 0.55;
    }

    .brand-logo {
      display: block;
      width: auto;
      height: 1.5rem;
    }

    .login-button {
      display: none;
      flex: 0 0 auto;
      align-items: center;
      gap: 0.35rem;
      min-width: 0;
      height: 1.65rem;
      margin: 0 0.35rem;
      padding: 0 0.55rem;
      border: 1px solid #c8d2df;
      border-radius: 999px;
      color: #526b86;
      background: #ffffff;
      font: inherit;
      font-size: 0.66rem;
      white-space: nowrap;
      cursor: pointer;
    }

    .login-button::before {
      content: "";
      width: 0.45rem;
      height: 0.45rem;
      border-radius: 50%;
      background: #94a3b8;
    }

    .login-button[data-state="connected"] {
      color: #166534;
      border-color: #bbf7d0;
      background: #f0fdf4;
    }

    .login-button[data-state="connected"]::before {
      background: #22c55e;
    }

    .login-button[data-state="probing"]::before {
      background: #eab308;
    }

    .ribbon-navigation {
      box-sizing: border-box;
      display: flex;
      flex: 1 1 auto;
      align-items: flex-start;
      min-width: 0;
      height: 40px;
    }

    .tabs {
      display: flex;
      flex: 0 1 auto;
      align-items: flex-start;
      align-self: flex-start;
      height: 41px;
      /* Prefer a 100px filename and roomy actions, leaving room for the AI bar. */
      min-width: calc(100px + 1.7rem + 4.6rem);
      /* Extend the file tab toward the brand without moving its filename. */
      margin-left: -0.5rem;
      overflow: clip;
      --ribbon-active-tab-background: #f2f2f2;
      --ribbon-active-tab-border: #d8dee6;
    }

    :host(:not([expanded])) .tabs {
      --ribbon-active-tab-background: #ffffff;
      --ribbon-active-tab-border: #a8a8a8;
    }

    .tabs > ribbon-tab[active] {
      anchor-name: --active-ribbon-tab;
    }

    .tabs > ribbon-tab[label="File"] {
      /* Reserve filename text space in addition to its menu chevron. */
      min-width: calc(100px + 1.7rem);
    }

    .file-quick-actions {
      box-sizing: border-box;
      display: flex;
      flex: 0 1 4.6rem;
      width: 4.6rem;
      min-width: 4.35rem;
      align-items: center;
      align-self: flex-start;
      justify-content: space-between;
      gap: .2rem;
      padding-inline: .2rem;
      height: 40px;
    }

    ribbon-button.file-quick-action {
      flex: 0 1 1.75rem;
      min-width: 1.5rem;
      width: 1.75rem;
    }

    .ai-bar-slot {
      box-sizing: border-box;
      /* Let the AI bar absorb almost all top-row compression before the tabs. */
      flex: 1 100 600px;
      width: auto;
      max-width: 600px;
      min-width: 24px;
      height: 40px;
      min-height: 40px;
      margin: 0 0.35rem 0 auto;
      anchor-name: --ai-bar-slot;
    }

    ${aiChatStyles}

    @container ribbon (max-width: 42rem) {
      .embedded-back {padding-inline: .5rem}
      .embedded-back-label {display: none}
      .tabs {min-width: 0}
      .tabs > ribbon-tab[label="File"] {min-width: 0; --file-label-min-width: 0px}
    }

    @container ribbon (max-width: 28rem) {
      .ai-bar-slot {flex: 0 0 24px; width: 24px; max-width: 24px}
      .ai-chat-panel:not([data-open]) {width: 24px}
      .ai-chat-panel:not([data-open]) .ai-chat-brand-button {inset: 0; width: 100%; height: 100%; padding: 3px}
      .ai-chat-panel:not([data-open]) .ai-chat-composer {display: none}
    }

    ${documentDialogStyles}
    .confirmation-list {
      max-height: 35dvh;
      overflow: auto;
      overflow-wrap: anywhere;
      margin-block: 0 1rem;
      padding-inline-start: 1.25rem;
      font-size: .875rem;
    }
    #unsupported-widget-packages-dialog:modal { overscroll-behavior: contain; }
    #unsupported-widget-packages-dialog::backdrop { overflow: hidden; overscroll-behavior: contain; }
    #settings-dialog {
      height: min(45rem, calc(100dvh - 2rem));
      padding: 0;
      overflow: hidden;
    }

    #settings-dialog[open] {
      display: flex;
      flex-direction: column;
    }

    .settings-dialog-nav {
      display: flex;
      flex-wrap: wrap;
      flex: 0 0 auto;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      padding: 0.85rem 1.25rem;
      border-bottom: 1px solid #e2e8f0;
    }

    .settings-dialog-heading { display: flex; flex-wrap: wrap; align-items: center; gap: 1rem; min-width: 0; }
    .settings-tabs { display: flex; gap: .25rem; }
    .settings-dialog-nav .settings-tabs button { border-color: transparent; }
    .settings-dialog-nav .settings-tabs button[aria-selected="true"] { color: #1e4f87; background: #e8f2fd; border-color: #93b9e8; }
    @media (max-width: 42rem) {
      .settings-dialog-nav { flex-wrap: wrap; gap: .5rem; padding: .75rem; }
      .settings-dialog-heading { flex-wrap: wrap; gap: .5rem; }
      .settings-dialog-nav form { margin-left: auto; }
      .settings-dialog-main { padding: .75rem; }
    }

    .settings-dialog-nav form {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
    }

    .settings-version {
      color: #687383;
      font-size: 0.75rem;
      white-space: nowrap;
    }
    .settings-version-info { display: grid; justify-items: center; gap: .1rem; }
    .settings-dialog-nav .licenses-link {
      min-height: 0; padding: 0; border: 0; color: #3977c7;
      background: transparent; font-size: .6rem; line-height: 1.2; text-decoration: underline;
    }
    .settings-dialog-nav .licenses-link:hover { background: transparent; }

    .settings-dialog-nav button {
      min-height: 2rem;
      padding: 0.35rem 0.65rem;
      border: 1px solid #cbd5e1;
      border-radius: 0.35rem;
      color: inherit;
      background: transparent;
      font: inherit;
      font-size: 0.75rem;
      cursor: pointer;
    }

    .settings-dialog-nav button:hover { background: #eef4fb; }
    .settings-dialog-nav button:focus-visible { outline: 2px solid #3977c7; outline-offset: 1px; }

    .settings-dialog-nav .settings-close-button {
      display: grid;
      place-items: center;
      width: 2rem;
      padding: 0;
      border: 0;
    }

    .settings-close-button svg { width: 1.1rem; height: 1.1rem; }

    .settings-dialog-main {
      flex: 1 1 auto;
      min-height: 0;
      padding: 1.25rem;
      overflow-y: auto;
      scrollbar-color: #b8c1cc transparent;
      scrollbar-width: thin;
    }

    ribbon-menu {
      top: 39px;
      left: 0;
    }

    @supports (top: anchor(bottom)) {
      ribbon-menu {
        position-anchor: --active-ribbon-tab;
        top: calc(anchor(bottom) - 1px);
        left: anchor(left);
        width: max(200px, anchor-size(width));
      }
    }

    .ribbon-top[data-app-menu-tab] ~ ribbon-menu {
      left: 0;
    }

    .history-button {
      display: grid;
      flex: 0 0 2rem;
      place-items: center;
      width: 2rem;
      height: 40px;
      padding: 0;
      border: 0;
      border-radius: 0.35rem;
      color: #5e6977;
      background: transparent;
      cursor: pointer;
    }

    .history-controls {
      box-sizing: border-box;
      display: flex;
      align-items: stretch;
      height: var(--ribbon-compact-bar-height);
      margin-inline: 0.15rem;
      padding: 0;
      overflow: hidden;
      border: 1px solid #c4ccd6;
      border-radius: 0.62rem;
      color: #5e6977;
      background: transparent;
    }

    .history-controls .history-button {
      height: auto;
      border-radius: 0;
    }

    .ribbon-top-actions {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      margin-left: auto;
    }

    :host([fullscreen-controls]) .ribbon-top-actions { min-width: 0; max-width: calc(100% - 50px); overflow-x: auto; scrollbar-width: thin; }
    .ribbon-top-actions .toolbox-tabs { display: flex; flex: 0 0 auto; align-items: center; height: 40px; gap: 1px; padding-inline: 3px; }
    .ribbon-top-actions .toolbox-tab { flex: 0 0 auto; }
    .ribbon-top-actions .toolbox-tab-button { display: grid; place-items: center; position: relative; width: 30px; height: 30px; padding: 6px; border: 0; border-radius: .2rem; background: transparent; color: #526b86; cursor: pointer; }
    .ribbon-top-actions .toolbox-tab-button:is(:hover, [aria-pressed="true"]):not([aria-disabled="true"]) { background: #dbe7f2; color: #243447; }
    .ribbon-top-actions .toolbox-tab-button:focus-visible { outline: 2px solid #3977c7; outline-offset: -2px; }
    .ribbon-top-actions .toolbox-tab-button:disabled { opacity: .4; cursor: default; }
    .ribbon-top-actions .toolbox-tab-button[aria-disabled="true"] { opacity: .45; cursor: not-allowed; filter: grayscale(1); }
    .ribbon-top-actions .toolbox-tab-icon { display: block; position: relative; width: 17px; height: 17px; }
    .ribbon-top-actions .toolbox-tab-icon svg { display: block; width: 100%; height: 100%; }
    .ribbon-top-actions .toolbox-tab-label { display: none; }
    .ribbon-top-actions :is(.toolbox-tab-accessibility-badge, .toolbox-tab-comment-count, .proofreading-error-badge) { position: absolute; inset: -5px -5px auto auto; display: grid; place-items: center; min-width: 12px; height: 12px; padding: 0 1px; border: 1px solid white; border-radius: 99px; background: #087f5b; color: white; font: 700 8px/1 system-ui; }
    .ribbon-top-actions .toolbox-tab-comment-count { background: #b7791f; }
    .ribbon-top-actions .proofreading-error-badge { background: #b42318; }

    .file-share-action:has(.presence-user + .presence-user) { width: 2.25rem; min-width: 2.25rem; flex-basis: 2.25rem; }

    .presence-users {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      height: 1.75rem;
      margin: 0;
    }

    .presence-user,
    .presence-more {
      box-sizing: border-box;
      display: grid;
      flex: 0 0 1.5rem;
      place-items: center;
      width: 1.5rem;
      height: 1.5rem;
      border: 2px solid #ffffff;
      border-radius: 50%;
      box-shadow: 0 1px 3px rgb(0 0 0 / 25%);
    }

    .presence-user {
      margin-left: -0.9rem;
      color: #ffffff;
      background: var(--presence-color);
      font-size: 0.55rem;
      font-weight: 700;
      line-height: 1;
      text-align: center;
      text-transform: uppercase;
    }

    .presence-user:first-child {
      margin-left: 0;
    }

    .presence-more {
      margin-left: -0.9rem;
      flex-basis: 1.25rem;
      width: 1.25rem;
      height: 1.25rem;
      color: #5e6977;
      background: #e8eef5;
      font-size: 0.45rem;
      font-weight: 700;
      line-height: 1;
    }

    .presence-more-content {
      display: flex;
      align-items: center;
      gap: 0.02rem;
    }

    .presence-more-icon,
    .presence-more-icon svg {
      display: block;
      width: 0.45rem;
      height: 0.45rem;
    }

    .preview-button {
      box-sizing: border-box;
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      justify-content: center;
      gap: 0.3rem;
      min-inline-size: var(--ribbon-preview-tab-width);
      height: 40px;
      margin-inline-start: 10px;
      padding: 0 0.5rem;
      border: 1px solid transparent;
      border-radius: 0.35rem;
      color: #5e6977;
      background: transparent;
      cursor: pointer;
    }

    .preview-button[active] {
      inline-size: var(--ribbon-preview-tab-width);
      border-color: #d8dee6;
      color: var(--ribbon-control-color, #1e4f87);
      background: var(--ribbon-area-background);
      box-shadow: none;
    }

    :host([expanded]) .preview-button[active] {
      border-bottom-color: transparent;
      border-radius: var(--ribbon-preview-tab-radius) var(--ribbon-preview-tab-radius) 0 0;
    }

    .preview-button {position: relative}
    /* Embedded: back to the page around the editor, a large button before WebWriter's icon, in the
       page's colour where it names one (--embedded-back-background, inherited into the shadow). */
    .embedded-back {box-sizing: border-box; display: flex; flex: 0 0 auto; align-items: center; gap: .35rem; height: 32px; margin-inline: 6px 0; padding: 0 .8rem 0 .55rem; border: none; border-radius: .45rem; background: var(--embedded-back-background, var(--ribbon-control-color, #1e4f87)); color: white; font: 600 .875rem/1 system-ui, sans-serif; white-space: nowrap; cursor: pointer; transition: filter .12s, transform .12s}
    .embedded-back:hover {filter: brightness(1.15)}
    .embedded-back:active {filter: brightness(.9); transform: scale(.97)}
    .embedded-back:focus-visible {outline: 2px solid var(--embedded-back-background, var(--ribbon-control-color, #1e4f87)); outline-offset: 2px}
    .embedded-back-icon {display: inline-flex}
    .embedded-back-icon svg {width: 1rem; height: 1rem}
    .ribbon-top[data-embedded-back] .brand {padding-inline-start: 8px}
    /* The AI bar gives the back button its room. */
    .ribbon-top[data-embedded-back] .ai-bar-slot {flex-basis: 440px; max-width: 440px}
    .preview-recovery-alert {position: absolute; top: 1px; right: 1px; display: grid; place-items: center; width: .8rem; height: .8rem; border: 1px solid white; border-radius: 50%; background: #3977c7; color: white; font: bold .6rem/1 system-ui, sans-serif}
    .recovery-popover {box-sizing: border-box; position: fixed; inset: auto; margin: 0; width: min(21rem, calc(100vw - 1rem)); max-width: none; padding: .7rem .8rem; border: 1px solid #a9cce8; border-radius: .45rem; background: #edf5fc; color: #263f55; box-shadow: 0 4px 16px rgb(31 52 72 / 20%); font: .75rem/1.4 system-ui, sans-serif; overflow: visible}
    .recovery-popover[data-fallback] {display: block; z-index: 10000}
    .recovery-popover::before {content: ""; position: absolute; top: -6px; left: calc(var(--recovery-arrow-x, 90%) - 6px); width: 10px; height: 10px; transform: rotate(45deg); border-top: 1px solid #a9cce8; border-left: 1px solid #a9cce8; background: #edf5fc}
    .recovery-popover-header {display: flex; align-items: start; justify-content: space-between; gap: .5rem}
    .recovery-popover-header strong {min-width: 0; overflow-wrap: anywhere}
    .recovery-popover p {margin: .35rem 0 .55rem}
    .recovery-popover button {font: inherit; cursor: pointer}
    .recovery-close {flex: 0 0 auto; border: 0; background: transparent; color: inherit; font-size: 1.05rem !important; line-height: 1; padding: 0 .2rem}
    .recovery-restore {padding: .3rem .55rem; border: 1px solid #3977c7; border-radius: .3rem; background: #3977c7; color: white}
    .recovery-popover button:disabled {opacity: .55; cursor: default}
    .recovery-popover button:focus-visible {outline: 2px solid #3977c7; outline-offset: 2px}

    .preview-button:hover:not(:disabled) {
      color: var(--ribbon-control-color, #243447);
      background: #e8eef5;
    }

    .preview-button[active]:hover:not(:disabled) {
      background: var(--ribbon-area-background);
    }

    :host([fullscreen-controls]) .preview-button:disabled {
      color: #9ca3af;
      opacity: .35;
      cursor: default;
    }

    .preview-button:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: -2px;
    }

    .learners-summary {
      display: flex;
      flex: 1 1 auto;
      align-items: center;
      gap: 0.35rem;
      min-width: 0;
      padding: 0 0.3rem;
      color: #7b8795;
      font-size: 0.68rem;
    }

    .reader-learners:has(.learners-summary) .learner-list {
      display: none;
    }

    .live-session-switch {
      display: flex;
      flex-direction: row;
      flex: 0 1 auto;
      min-width: 0;
      align-self: center;
      align-items: center;
      gap: 0.35rem;
      min-height: 1.55rem;
      padding: 0.25rem 0.25rem 0.25rem 0;
      border-radius: 0.3rem;
      color: var(--ribbon-control-color, #334155);
      font-size: 0.66rem;
      cursor: pointer;
    }

    .live-session-switch-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .live-session-share-icon {display: inline-flex; flex: 0 0 auto}
    .live-session-share-icon svg {display: block; width: 1rem; height: 1rem}

    .live-session-switch:hover {
      color: var(--ribbon-control-color, #1e4f87);
    }

    .live-session-switch:has(input:focus-visible) {
      outline: 2px solid #3977c7;
      outline-offset: -2px;
    }

    ${switchInputStyles}

    ${sharingLinkStyles}

    .live-session-switch[data-cloud-disabled], .sharing-link-field[data-cloud-disabled] {
      opacity: .55;
      filter: grayscale(1);
      cursor: not-allowed;
    }
    .live-session-switch[data-cloud-disabled] input,
    .sharing-link-field[data-cloud-disabled] :is(input, button) {pointer-events: none;}

    .reader-sharing-bar {
      display: flex;
      align-items: center;
      gap: 0.3rem;
      min-width: 0;
      padding: 0 0.25rem 0 0;
    }

    .reader-sharing-bar .session-share {
      flex: 1 1 0;
      min-width: 0;
    }

    .reader-replay-open, .reader-replay-save, .reader-xapi-export {display: inline-flex; flex: 0 0 auto; align-items: center; gap: .3rem; height: 1.75rem; margin-left: auto; padding: 0 .45rem; border: 1px solid transparent; border-radius: .35rem; background: transparent; color: var(--ribbon-control-color, #334155); font: .7rem system-ui, sans-serif; white-space: nowrap; cursor: pointer}
    .reader-replay-open:hover:not(:disabled), .reader-replay-save:hover:not(:disabled), .reader-xapi-export:hover:not(:disabled) {border-color: #c8d2df; background: #e8f1fa}
    .reader-replay-open:focus-visible, .reader-replay-save:focus-visible, .reader-xapi-export:focus-visible {outline: 2px solid #3977c7; outline-offset: -1px}
    .reader-replay-open:disabled, .reader-replay-save:disabled, .reader-xapi-export:disabled {opacity: .55; cursor: default}
    .reader-lrs {display: inline-flex; flex: 0 0 auto; align-items: center; gap: .3rem; height: 1.75rem; margin-left: auto; padding: 0 .45rem; border: 1px solid transparent; border-radius: .35rem; background: transparent; color: var(--ribbon-control-color, #334155); font: .7rem system-ui, sans-serif; cursor: pointer; white-space: nowrap}
    .reader-lrs:hover:not(:disabled) {border-color: #c8d2df; background: #e8f1fa}
    .reader-lrs:focus-visible {outline: 2px solid #3977c7; outline-offset: -1px}
    .reader-lrs:disabled {opacity: .55; cursor: default}
    .reader-lrs[data-error] {color: #9f321c}
    .reader-lrs[data-active]::after {content: ""; width: .35rem; height: .35rem; border-radius: 50%; background: #24814c}
    .reader-lrs[data-error]::after {background: #b54a31}
    .reader-xapi-export + .reader-lrs, .reader-lrs + .reader-replay-save, .reader-replay-save + .reader-replay-open {margin-left: 0}
    .lrs-form {display: grid; gap: .8rem}
    .lrs-form label {display: grid; gap: .25rem}
    .lrs-form input {box-sizing: border-box; width: 100%; padding: .45rem; font: inherit}
    .lrs-error {color: #9f321c}
    .reader-replay-open svg, .reader-replay-save svg, .reader-xapi-export svg, .reader-lrs svg {display: block; width: 1rem; height: 1rem}

    .reader-sharing-bar .sharing-link-input {
      text-overflow: ellipsis;
      border-color: var(--reader-link-border-color, #c8d2df);
    }

    .reader-sharing-bar .sharing-link-copy {
      background: var(--sharing-link-copy-background, var(--ribbon-area-background));
    }

    .reader-link-popup {
      display: none;
    }

    .reader-learners {
      display: flex;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
    }

    .replay-document-select {display: flex; align-items: center; gap: .35rem; padding: .2rem .25rem; font: .7rem system-ui, sans-serif;}
    .replay-document-select select {min-width: 0; max-width: 12rem; font: inherit;}
    .replay-package-note {overflow: hidden; padding: .15rem .25rem; color: #4d5968; font: .65rem system-ui, sans-serif; text-overflow: ellipsis; white-space: nowrap;}

    @container reader-sharing (max-width: 36rem) {
      .reader-lrs span, .reader-replay-save span, .reader-replay-open span, .reader-xapi-export span {display: none}
    }

    @container reader-sharing (max-width: 20rem) {
      .live-session-switch-label {display: none}
      .reader-sharing-bar .session-share > .sharing-link-field {
        display: none;
      }

      .reader-sharing-bar .session-share {
        flex: 0 0 1.75rem;
      }

      .reader-link-popup {
        display: block;
      }
    }

    @container reader-sharing (max-width: 13rem) {
      .reader-sharing-bar {gap: 0}
      .live-session-switch {flex: 0 0 auto; gap: .05rem; padding-inline-end: 0}
      .live-session-switch input {--switch-width: 1.55rem; --switch-travel: .48rem}
      .live-session-share-icon svg {width: .875rem; height: .875rem}
      .reader-lrs, .reader-replay-save, .reader-replay-open, .reader-xapi-export {padding-inline: .1rem}
    }

    .learner-avatar {
      box-sizing: border-box;
      display: grid;
      place-items: center;
      width: 1.35rem;
      height: 1.35rem;
      margin-inline-start: -0.35rem;
      border: 2px solid #f2f2f2;
      border-radius: 50%;
      color: white;
      background: var(--learner-color);
      font-size: 0.48rem;
      font-weight: 700;
    }

    .learner-avatar:first-child {
      margin-inline-start: 0;
    }

    .learner-list {
      box-sizing: border-box;
      display: grid;
      flex: 1 1 0;
      align-content: start;
      /* Two complete learner rows fill the remaining drawer height. */
      grid-auto-rows: calc((100% - 0.25rem) / 2);
      grid-template-columns: repeat(auto-fill, minmax(min(9rem, 100%), 1fr));
      gap: 0.25rem;
      width: 100%;
      min-height: 0;
      overflow: auto;
      padding: 0.125rem 0.25rem;
    }

    .learner-toggle {
      box-sizing: border-box;
      display: flex;
      align-items: center;
      gap: 0.35rem;
      min-width: 0;
      height: 100%;
      padding: 0 0.4rem;
      border: 1px solid #cbd5e1;
      border-radius: 0.35rem;
      color: #334155;
      background: white;
      font: inherit;
      font-size: 0.66rem;
      cursor: pointer;
    }

    .learner-toggle .learner-avatar {
      position: relative;
      width: 1.1rem;
      height: 1.1rem;
      flex-shrink: 0;
    }

    .learner-submitted {
      position: absolute;
      top: -0.24rem;
      right: -0.24rem;
      box-sizing: border-box;
      display: grid;
      place-items: center;
      width: 0.75rem;
      height: 0.75rem;
      border: 1px solid white;
      border-radius: 50%;
      background: #15803d;
      color: white;
    }

    .learner-submitted svg {
      width: 0.56rem;
      height: 0.56rem;
      stroke-width: 3;
    }

    @media (forced-colors: active) {
      .learner-submitted {
        background: ButtonFace;
        border-color: ButtonText;
        color: ButtonText;
      }
    }

    .learner-toggle[aria-pressed="false"] {
      color: #7b8795;
      background: #eef1f4;
      opacity: 0.72;
    }

    .learner-toggle:hover {
      border-color: #8eb6df;
      background: #eef4fb;
    }

    .learner-toggle:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 1px;
    }

    .learner-toggle-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .learner-connection {
      flex: 0 0 0.42rem;
      width: 0.42rem;
      height: 0.42rem;
      margin-inline-start: auto;
      border-radius: 50%;
      background: #94a3b8;
    }

    .learner-connection[data-connected] {
      background: #22c55e;
    }

    .history-button:hover:not(:disabled) {
      color: #243447;
      background: #e8eef5;
    }

    .history-button:active:not(:disabled) {
      color: #243447;
      background: #d8e3ef;
    }

    .history-button:disabled {
      color: #a4acb6;
      cursor: default;
    }

    .history-button:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: -2px;
    }

    .history-icon {
      display: block;
      width: 1rem;
      height: 1rem;
    }

    .history-icon svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .preview-icon {
      box-sizing: border-box;
      display: grid;
      place-items: center;
      flex-shrink: 0;
      width: 1.2rem;
      height: 1.2rem;
      padding: 0.1rem;
      border: 1.5px solid currentColor;
      border-radius: 50%;
    }

    .preview-icon svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .ribbon-content {
      display: flex;
      flex: 1 1 auto;
      flex-wrap: nowrap;
      align-items: stretch;
      justify-content: flex-start;
      gap: 0;
      min-height: 0;
      overflow-x: clip;
      overflow-y: visible;
      padding: 0.25rem 0.5rem 0.2rem;
      border-top: 1px solid var(--ribbon-area-border);
      background: var(--ribbon-area-background);
    }

    .ribbon-content[hidden] {
      display: none;
    }

    @media (prefers-reduced-motion: no-preference) {
      :host([transitions-ready]) .ribbon-content {
        transition: var(--ww-ui-transition, transform 180ms ease, opacity 180ms ease);
      }

      @starting-style {
        .ribbon-content {transform: translateY(-0.5rem); opacity: 0;}
      }
    }

    .ribbon.preview .ribbon-content {
      border-top-color: transparent;
      background-image: linear-gradient(var(--ribbon-area-border), var(--ribbon-area-border));
      background-origin: border-box;
      background-position: left top;
      /* Carry the divider through the tab's 1px side border. */
      background-size: calc(100% - var(--ribbon-preview-tab-width) + 1px) 1px;
      background-repeat: no-repeat;
    }

    .ribbon.preview:dir(rtl) .ribbon-content {
      background-position: right top;
    }

    .ribbon-content:has(> ribbon-drawer[layout="learners"]) {
      padding-inline-start: 0.35rem;
    }

    .ribbon-content > ribbon-drawer:not(:first-child) {
      --ribbon-drawer-inline-start: auto;
      --ribbon-drawer-inline-end: 0;
    }

    .file-name-row {
      box-sizing: border-box;
      display: flex;
      grid-column: 1 / -1;
      grid-row: 1;
      align-items: center;
      min-width: 0;
      padding: 0.1rem 0.25rem;
    }

    .file-name-field {
      display: flex;
      flex: 1 1 auto;
      align-items: center;
      gap: 0;
      min-width: 0;
      max-width: 100%;
    }

    .file-name {
      box-sizing: border-box;
      flex: 1 1 auto;
      field-sizing: content;
      width: auto;
      min-width: 0;
      max-width: 12.75rem;
      height: 1.55rem;
      padding: 0 0.4rem;
      overflow: hidden;
      border: 1px solid transparent;
      border-radius: 0.25rem;
      color: #2f3742;
      background: transparent;
      font: inherit;
      font-size: 0.7rem;
      font-weight: 700;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .file-name:hover {
      border-color: #8eb6df;
      background: #eef4fb;
    }

    .file-name:focus {
      border-color: #3977c7;
      outline: 1px solid #3977c7;
    }

    .storage-location {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      gap: 0.15rem;
      margin-left: auto;
      min-width: 0;
      color: #526b86;
    }

    .storage-location-icon {
      display: block;
      flex: 0 0 0.9rem;
      width: 0.9rem;
      height: 0.9rem;
    }

    .storage-location-icon svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    ribbon-button.file-action {
      grid-row: 2;
      min-width: 0;
    }

`

  expanded = true
  fullscreenControls = false
  fullscreenToolbox: DomEditorToolbox | null = null

  menuOpen = false

  private documentDialog: "settings" | null = null
  private confirmation?: {dialogId: string, resolve: (confirmed: boolean) => void}
  private largeAttachmentFiles: Array<{name: string, size: number}> = []
  private packageMajorChanges: Array<{name: string, from: string, to: string}> = []
  private unsupportedWidgetPackageWarnings: string[] = []
  private settingsTab: SettingsTab = "Editor"

  logoUrl = ""

  presenceUsers: PresenceUser[] = []
  undoState: UndoState = {canUndo: false, canRedo: false}
  collaborationLink = ""
  linkSharingEnabled = false
  linkSharingBusy = false
  collaborationStatus = "disconnected"
  collaborationError = ""

  packages: WebWriterPackage[] = []
  interfaceLanguage = "en"
  documentLanguage = ""
  editingSnippetId: string | null = null

  widgetLayouts: WidgetLayout[] = []
  installedPackages: WebWriterPackage[] = []

  recentDocuments: {id: string, title: string}[] = []

  packagesLoading = false
  localPackagesLoading = false
  localPackageError = ""

  busyPackageNames: string[] = []

  packageError = ""


  private tableGridRows = 2

  private tableGridColumns = 2

  private sharingCopyLinkActive = false

  private sharingCopyLinkSuccess = false

  private sharingCopyLinkActiveTimer: ReturnType<typeof setTimeout> | undefined

  private sharingCopyLinkSuccessTimer: ReturnType<typeof setTimeout> | undefined

  fileName = ""

  fileDirty = false

  /** In a page that embeds WebWriter (embed-entry.ts): that page owns the file, so File only saves and prints. */
  embedded = false

  /** Embedded: a close button with this label, beside Preview, asks the page to close the editor (`close`). */
  closeLabel = ""
  /** Embedded: a preview to read only (`<dom-editor>`'s `previewLocked`): no Preview button. */
  previewLocked = false

  previewActive = false

  liveSessionActive = false

  liveSessionRole: "host" | "learner" | "" = ""

  private readerSharingCopyPending = false

  liveSessionLink = ""
  sessionSetActive = false
  completedLiveReplayCount = 0
  recoveredReplay: RecoveredSession | null = null
  recoveredReplayCount = 0
  recoveryBusy = false
  restoredRecoveryId = ""
  savingLiveReplay = false
  replayActive = false
  lrsStatus: LrsStatus | null = null
  lrsError = ""
  replayLrsStatus: ReplayLrsProgress | {state: "done" | "error" | "stopped", confirmed: number, message?: string} | null = null
  exportingReplayDataset = false
  replaySelectedLearner = ""
  replayPackageNote = false

  liveLearners: LiveLearnerRibbonItem[] = []


  breadcrumbVisible = true

  private packageSearchQuery = ""

  private packageDrawerOpen = false

  private packageVisibleCount = 2

  aiDocumentToolHandler: AIDocumentToolHandler | undefined

  aiEditReviewHandler: AIEditReviewHandler | undefined

  /** Told when a turn ends without a proposal to review, so the editor can
   * remove widget packages it installed for that turn. */
  aiTurnEndHandler: (() => void) | undefined

  /** Progress of a widget package installation the AI started, if any. */
  private aiInstallProgress = ""

  backendClient: BackendClient | null = null
  /**
   * Embedded: a cloud service the page signed in to for its AI providers only (`<dom-editor>`'s
   * `aiService`); the signed-in `backendClient` wins when there is one.
   */
  aiBackendClient: BackendClient | null = null

  backendState: "probing" | "connected" | "unavailable" = "probing"
  cloudSessionWarning = ""

  private readonly aiProviderStore = new AIProviderStore()
  private aiBackendSequence = 0


  aiChatOpen = false
  private aiStockPromptsOpen = false
  private aiChatSearch = ""
  aiToolboxTarget: HTMLElement | null = null



  private activeAIChat: AIChat = {id: "chat-1", messages: []}
  private aiDocumentId: string | null = null
  private readonly aiDocumentChats = new Map<string, AIChat>()

  private aiProviders: AIProviderConfig[] = this.aiProviderStore.providers

  private aiModel = this.aiProviderStore.activeProvider?.defaultModel ?? ""

  private aiEffort: AIEffort = DEFAULT_AI_EFFORT

  private aiExpandedModelProviders = new Set<string>()

  /** The model default the current effort was last aligned with; an effort
   * picked in the bar that differs from it is the user's own choice. */
  private appliedAIEffortDefault: AIEffort = DEFAULT_AI_EFFORT


  private aiBusy = false
  private queuedAIPrompts: QueuedAIPrompt[] = []
  private aiProgress = "AI is working…"
  private aiRunningPlan: AIPlanLocation | null = null


  private pendingAIEdit: PendingAIEdit | null = null
  private pendingAIQueue: Promise<unknown> | null = null
  private aiClarification: {draft: string, resolve: (answer: string) => void} | null = null

  private aiAbortController: AbortController | null = null

  private aiChatSequence = 1

  private aiMessageSequence = 0

  private aiAttachmentSequence = 0

  private ribbonContentObserver: ResizeObserver | undefined

  private responsiveLayoutQueued = false

  private previewTransitioning = false

  private previewExpandedBefore = true

  private previewMenuBefore: RibbonMenuName = "Start"

  private previewTransitionTimer: ReturnType<typeof setTimeout> | undefined
  private transitionReadyFrame = 0

  private heightConstrained = false
  private expandedBeforeHeightConstraint = true
  private readonly coarsePointer = window.matchMedia("(pointer: coarse)")

  private updateHeightConstraint() {
    const constrained = this.fullscreenControls || !this.coarsePointer.matches && window.innerHeight <= 600
    if(constrained === this.heightConstrained) return
    this.heightConstrained = constrained
    if(constrained) {
      this.expandedBeforeHeightConstraint = this.expanded
      this.expanded = false
      this.menuOpen = false
      this.renderRoot.querySelectorAll<RibbonDrawer>("ribbon-drawer").forEach(drawer => drawer.closeDrawer())
    }
    else this.expanded = this.expandedBeforeHeightConstraint
  }

  private readonly handleWindowResize = () => {
    this.updateHeightConstraint()
    this.scheduleResponsiveLayout()
    this.positionRecoveryNotice()
  }

  private readonly positionRecoveryNotice = () => {
    const notice = this.renderRoot.querySelector<HTMLElement>(".recovery-popover")
    const anchor = this.renderRoot.querySelector<HTMLButtonElement>(".reader-replay-open")
    if(!notice || !anchor || !this.previewActive || !this.expanded) return
    if(typeof notice.showPopover === "function") {
      try { if(!notice.matches(":popover-open")) notice.showPopover() }
      catch { notice.setAttribute("data-fallback", "") }
    }
    else notice.setAttribute("data-fallback", "")
    const target = anchor.getBoundingClientRect(), width = notice.getBoundingClientRect().width
    const left = Math.max(8, Math.min(target.right - width, window.innerWidth - width - 8))
    notice.style.left = `${left}px`
    notice.style.top = `${target.bottom + 9}px`
    notice.style.setProperty("--recovery-arrow-x", `${Math.max(10, Math.min(width - 10, target.left + target.width / 2 - left))}px`)
  }

  private readonly handleAIProviderChange = () => {
    this.aiProviders = this.aiProviderStore.providers
    const provider = this.aiProviderStore.activeProvider
    if(!provider) {
      this.aiModel = ""
      return
    }
    const previousModel = this.aiModel
    if(!provider.models.includes(this.aiModel) || !isAIChatModel(this.aiModel)) {
      const compatibleModels = sortAIChatModels(provider.models)
      this.aiModel = isAIChatModel(provider.defaultModel) && provider.models.includes(provider.defaultModel)
        ? provider.defaultModel
        : compatibleModels[0] || ""
    }
    const defaultEffort = aiModelEffort(provider, this.aiModel)
    // Follow the model's default effort unless the bar holds a different choice for the same model.
    if(this.aiModel !== previousModel || this.aiEffort === this.appliedAIEffortDefault) this.aiEffort = defaultEffort
    this.appliedAIEffortDefault = defaultEffort
    this.aiError = ""
  }

  /** Lists the AI providers a signed-in cloud service offers (capability `providers`) next to the
   * user's own, and drops them when its session ends. */
  private connectAIBackend = async (client: BackendClient | null) => {
    const sequence = ++this.aiBackendSequence
    try {
      if(client?.session.capabilities.includes("providers")) await this.aiProviderStore.connectBackend(client)
      else this.aiProviderStore.disconnectBackend()
    }
    catch(error) {
      if(sequence !== this.aiBackendSequence || this.aiUnavailable) return
      this.aiError = `Could not load the cloud service's AI providers. ${error instanceof Error ? error.message : String(error)}`
    }
  }

  private schedulePreviewTransitionEnd() {
    if(this.previewTransitionTimer !== undefined) clearTimeout(this.previewTransitionTimer)
    this.previewTransitionTimer = setTimeout(() => {
      this.previewTransitionTimer = undefined
      this.previewTransitioning = false
    }, uiMotionDisabled(this) ? 0 : 180)
  }

  private readonly handleDocumentKeydown = (event: KeyboardEvent) => {
    if(event.key !== "Escape" || event.isComposing) return
    if(this.pendingAIEdit?.comment !== undefined && this.aiChatOpen) {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.cancelAIRevision()
      return
    }
    const search = this.aiToolboxTarget?.querySelector(".ai-chat-search input")
    if(this.aiChatSearch && search && event.composedPath().includes(search)) {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.aiChatSearch = ""
      return
    }
    if(event.composedPath().some(target => target instanceof HTMLElement
      && target.matches("font-combobox[open], font-size-combobox[open]"))) return
    if(this.aiToolboxTarget?.querySelector(".ai-model-menu:not([hidden])")) return
    if(this.renderRoot.querySelector(".document-dialog[open]")) return
    if(this.aiChatOpen) {
      event.stopImmediatePropagation()
      this.closeAIChat(true)
      return
    }
    if(this.renderRoot.querySelector(".ai-bar-reply")) {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.dismissAIBarReply()
    }
  }

  private readonly handleDocumentPointerDown = (event: PointerEvent) => {
    if(typeof HTMLElement.prototype.showPopover !== "function") {
      const modelMenu = this.aiToolboxTarget?.querySelector<RibbonMenu>(".ai-model-menu:not([hidden])")
      if(modelMenu && !event.composedPath().includes(modelMenu.parentElement!)) this.closeAIModelMenu(modelMenu)
    }
    if(!this.menuOpen) return

    const path = event.composedPath()
    const menu = this.renderRoot.querySelector("ribbon-menu")
    if(menu && path.includes(menu)) return
    // Let the invoker's click toggle the menu. Closing it on pointerdown would
    // make that click reopen it, so a real click could never close the menu.
    const brand = this.renderRoot.querySelector(".brand")
    const fileTab = this.renderRoot.querySelector('ribbon-tab[label="File"]')
    if(brand && path.includes(brand) || fileTab && path.includes(fileTab)) return

    this.menuOpen = false
  }

  connectedCallback() {
    super.connectedCallback()
    this.aiProviderStore.addEventListener("change", this.handleAIProviderChange)
    this.handleAIProviderChange()
    document.addEventListener("pointerdown", this.handleDocumentPointerDown)
    document.addEventListener("keydown", this.handleDocumentKeydown, true)
    window.addEventListener("resize", this.handleWindowResize)
    window.addEventListener("scroll", this.positionRecoveryNotice, true)
    this.coarsePointer.addEventListener("change", this.handleWindowResize)
    this.updateHeightConstraint()
  }

  disconnectedCallback() {
    this.finishConfirmation(this.confirmation?.dialogId, false)
    this.readerSharingCopyPending = false
    if(this.aiToolboxTarget) render(nothing, this.aiToolboxTarget)
    this.aiProviderStore.removeEventListener("change", this.handleAIProviderChange)
    void this.cancelAIWork()
    if(this.previewTransitionTimer !== undefined) clearTimeout(this.previewTransitionTimer)
    this.previewTransitionTimer = undefined
    cancelAnimationFrame(this.transitionReadyFrame)
    this.transitionReadyFrame = 0
    if(this.sharingCopyLinkActiveTimer !== undefined) clearTimeout(this.sharingCopyLinkActiveTimer)
    if(this.sharingCopyLinkSuccessTimer !== undefined) clearTimeout(this.sharingCopyLinkSuccessTimer)
    this.ribbonContentObserver?.disconnect()
    this.ribbonContentObserver = undefined
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown)
    document.removeEventListener("keydown", this.handleDocumentKeydown, true)
    window.removeEventListener("resize", this.handleWindowResize)
    window.removeEventListener("scroll", this.positionRecoveryNotice, true)
    this.coarsePointer.removeEventListener("change", this.handleWindowResize)
    super.disconnectedCallback()
  }

  protected firstUpdated() {
    // Paint the initial layout before enabling the content's entry transition.
    this.transitionReadyFrame = requestAnimationFrame(() => {
      this.transitionReadyFrame = requestAnimationFrame(() => {
        this.transitionReadyFrame = 0
        if(this.isConnected) this.setAttribute("transitions-ready", "")
      })
    })
    const content = this.renderRoot.querySelector<HTMLElement>(".ribbon-content")
    if(content && typeof ResizeObserver !== "undefined") {
      this.ribbonContentObserver = new ResizeObserver(() => { this.scheduleResponsiveLayout(); this.positionRecoveryNotice() })
      this.ribbonContentObserver.observe(content)
    }
    this.scheduleResponsiveLayout()
  }

  private scheduleResponsiveLayout() {
    if(this.responsiveLayoutQueued) return
    this.responsiveLayoutQueued = true
    queueMicrotask(async () => {
      this.responsiveLayoutQueued = false
      const drawers = Array.from(
        this.renderRoot.querySelectorAll<RibbonDrawer>(
          ".ribbon-content > ribbon-drawer",
        ),
      )
      await Promise.all(drawers.map(drawer => drawer.updateComplete))
      this.updateResponsiveLayout(drawers)
      await Promise.all(drawers.map(drawer => drawer.updateComplete))
      this.updatePackageCapacity()
    })
  }

  private updateResponsiveLayout(drawers: RibbonDrawer[]) {
    const content = this.renderRoot.querySelector<HTMLElement>(".ribbon-content")
    if(!content || content.hidden || !drawers.length) {
      this.removeAttribute("drawers-collapsed")
      return
    }

    const contentStyle = getComputedStyle(content)
    const inlinePadding =
      (Number.parseFloat(contentStyle.paddingLeft) || 0) +
      (Number.parseFloat(contentStyle.paddingRight) || 0)
    const availableWidth = content.clientWidth - inlinePadding
    if(availableWidth <= 0) return

    // Reader controls fill the remaining ribbon width and adapt inside the
    // drawer instead of being exchanged for a collapsed summary.
    if(this.previewActive && this.liveSessionRole !== "learner") {
      this.removeAttribute("drawers-collapsed")
      drawers.forEach(drawer => {
        drawer.compact = false
        drawer.collapsed = false
      })
      return
    }

    const widths = drawers.map(drawer => drawer.layoutWidths)
    const layouts: Array<"collapsed" | "compact" | "expanded"> = drawers
      .map(drawer => drawer.layout === "settings" ? "collapsed" : "expanded")
    const effectiveWidths = widths.map((width, index) => (
      layouts[index] === "collapsed" ? width.collapsed : width.expanded
    ))
    let requiredWidth = effectiveWidths.reduce((total, width) => total + width, 0)

    // Prefer each drawer's purpose-built compact layout before squeezing
    // flexible drawers or replacing any drawer with its pullout summary.
    for(let index = drawers.length - 1; index >= 0 && requiredWidth > availableWidth + 0.5; index--) {
      const compactWidth = widths[index].compact
      if(layouts[index] !== "expanded" || compactWidth === undefined || compactWidth >= effectiveWidths[index]) continue
      layouts[index] = "compact"
      requiredWidth -= effectiveWidths[index] - compactWidth
      effectiveWidths[index] = compactWidth
    }

    // Flexible drawers, currently Packages, may then give up width gradually
    // down to the minimum that still supports their authored compact layout.
    for(let index = drawers.length - 1; index >= 0 && requiredWidth > availableWidth + 0.5; index--) {
      const minimumWidth = widths[index].minimum
      if(layouts[index] === "collapsed" || minimumWidth === undefined || minimumWidth >= effectiveWidths[index]) continue
      requiredWidth -= effectiveWidths[index] - minimumWidth
      effectiveWidths[index] = minimumWidth
    }

    for(let index = drawers.length - 1; index >= 0 && requiredWidth > availableWidth + 0.5; index--) {
      if(layouts[index] === "collapsed") continue
      layouts[index] = "collapsed"
      requiredWidth -= effectiveWidths[index] - widths[index].collapsed
      effectiveWidths[index] = widths[index].collapsed
    }

    drawers.forEach((drawer, index) => {
      drawer.compact = layouts[index] === "compact"
      drawer.collapsed = layouts[index] === "collapsed"
    })
    this.toggleAttribute("drawers-collapsed", layouts.every(layout => layout === "collapsed"))
  }

  private updatePackageCapacity() {
    const drawer = this.renderRoot.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')
    if(!drawer) return
    // Search occupies one cell of the same three-row grid at every width.
    const visibleCount = drawer.packageColumnCount * 3 - 1
    if(this.packageVisibleCount !== visibleCount) this.packageVisibleCount = visibleCount
  }

  private toggleExpanded() {
    if(this.heightConstrained) {
      this.toggleFileMenu()
      return
    }
    if(this.previewActive) {
      this.selectStart()
      return
    }
    this.expanded = !this.expanded
    this.menuOpen = false
    this.renderRoot.querySelectorAll<RibbonDrawer>("ribbon-drawer")
      .forEach(drawer => drawer.closeDrawer())
    if(!this.expanded) this.selectStart()
  }

  private handleTopButtonClick(action: "Preview" | "Undo" | "Redo") {
    if(action === "Preview" && this.fullscreenControls) return
    this.dispatchEvent(new CustomEvent<{label: string}>("ribbon-button-click", {
      detail: {label: action},
      bubbles: true,
      composed: true,
    }))
  }

  private selectStart() {
    if(this.previewActive) {
      this.dispatchEvent(new Event("ribbon-preview-exit", {bubbles: true, composed: true}))
      return
    }
    this.activeMenu = "Start"
    this.menuOpen = false
  }

  async openFontPicker(name: "font-family" | "font-size") {
    await this.updateComplete
    if(!this.isConnected || this.styleMarkDisabled(name) || this.previewActive || this.liveSessionActive
      || this.historyState.preview || this.pendingAIEdit) return
    let root: ParentNode
    if(this.expanded) {
      this.selectStart()
      await this.updateComplete
      const drawer = this.renderRoot.querySelector<RibbonDrawer>('ribbon-drawer[layout="marks"]')
      if(!drawer) return
      await drawer.updateComplete
      if(drawer.collapsed) {
        drawer.openDrawer()
        await drawer.updateComplete
      }
      root = drawer
    }
    else {
      this.menuOpen = true
      await this.updateComplete
      const format = await this.renderRoot.querySelector<RibbonMenu>("#ribbon-file-menu")?.revealSubmenu("Format")
      if(!format || !this.menuOpen) return
      await format.updateComplete
      root = format.renderRoot
    }
    await root.querySelector<RibbonCombobox>(`ribbon-combobox[name="${name}"]`)?.focusAndOpen()
  }

  private get cloudDisabledReason() {
    return this.backendState === "connected" ? "" : cloudConnectionRequired
  }

  private get aiUnavailable() {
    return this.settings.disableAI
  }

  async focusAIBar() {
    if(this.aiUnavailable) return
    this.dismissCollapsedMenu()
    await this.updateComplete
    if(!this.aiUnavailable) this.renderRoot.querySelector<HTMLTextAreaElement>(".ai-prompt-input:not(:disabled)")?.focus({preventScroll: true})
  }

  private updateAIPrompt(event: Event) {
    const draft = (event.currentTarget as HTMLTextAreaElement).value
    if(this.pendingAIEdit?.comment !== undefined) this.pendingAIEdit = {...this.pendingAIEdit, comment: draft}
    else if(this.aiClarification) this.aiClarification = {...this.aiClarification, draft}
    else this.aiPrompt = draft
  }

  /** A suggested or stock prompt goes into the composer for the author to send or change. */
  private useAIPrompt(prompt: string) {
    if(this.aiClarification) {
      this.aiClarification = {...this.aiClarification, draft: prompt}
      this.focusAIFeedback()
      return
    }
    this.aiPrompt = prompt
    this.aiStockPromptsOpen = false
    void this.updateComplete.then(() => {
      const input = (this.aiToolboxTarget ?? this.renderRoot).querySelector<HTMLTextAreaElement>(".ai-chat-panel[data-open] .ai-prompt-input")
      input?.focus()
      input?.setSelectionRange(prompt.length, prompt.length)
    })
  }

  /** The next prompt the AI suggested with the change the author accepted last, while nothing has followed it. */
  private get aiNextPromptSuggestion() {
    const last = this.activeAIChat.messages.at(-1)
    const prompt = last?.edit?.decision === "accepted" ? last.edit.call.arguments.nextPrompt : undefined
    return typeof prompt === "string" && prompt.trim() ? prompt.trim() : undefined
  }

  private renderAIPromptChips(label: string, prompts: {label: string, prompt: string}[], kind: "stock" | "next" | "reply") {
    return html`<div class="ai-prompt-chips" role="group" aria-label=${t(label)} data-kind=${kind}>
      ${prompts.map(item => {
        const prompt = kind === "stock" ? t(item.prompt) : item.prompt
        const label = kind === "stock" ? t(item.label) : item.label
        return html`<button class="ai-prompt-chip" type="button" title=${prompt}
          @click=${() => this.useAIPrompt(prompt)}>${label}</button>`
      })}
    </div>`
  }

  get aiWorkActive() {
    return this.aiBusy || this.queuedAIPrompts.length > 0
  }

  private get activeAIChatId() { return this.activeAIChat.id }

  private updateAIChat(chatId: string, changes: Partial<AIChat>) {
    if(this.activeAIChatId === chatId) this.activeAIChat = {...this.activeAIChat, ...changes}
  }

  private get aiPrompt() { return this.activeAIChat.prompt ?? "" }
  private set aiPrompt(prompt: string) { this.updateAIChat(this.activeAIChatId, {prompt}) }
  private get aiAttachments() { return this.activeAIChat.attachments ?? [] }
  private set aiAttachments(attachments: AIAttachment[]) { this.updateAIChat(this.activeAIChatId, {attachments}) }
  private get aiError() { return this.activeAIChat.error ?? "" }
  private set aiError(error: string) { this.updateAIChat(this.activeAIChatId, {error}) }
  private get dismissedAIBarReplyId() { return this.activeAIChat.dismissedReplyId ?? "" }
  private set dismissedAIBarReplyId(dismissedReplyId: string) {
    if(dismissedReplyId !== this.dismissedAIBarReplyId) this.updateAIChat(this.activeAIChatId, {dismissedReplyId})
  }

  private get latestAIBarReply() {
    const messages = this.activeAIChat.messages
    let index = messages.length - 1
    while(index >= 0 && messages[index].queueState === "queued") index--
    const message = messages[index]
    return message?.role === "assistant" ? message : undefined
  }

  private dismissAIBarReply() {
    this.dismissedAIBarReplyId = this.latestAIBarReply?.id ?? ""
    this.aiError = ""
  }

  private get activeAIProvider() {
    return this.aiProviderStore.activeProvider
  }

  private appendAIMessage(
    role: AIChatMessage["role"],
    content: string,
    chatId = this.activeAIChatId,
    attachments: AIAttachment[] = [],
    queueState?: AIChatMessage["queueState"],
    todos?: AITodo[],
    question?: AIChatMessage["question"],
  ) {
    const message: AIChatMessage = {
      id: `message-${++this.aiMessageSequence}`,
      role,
      content,
      ...(attachments.length ? {attachments: attachments.map(attachment => ({...attachment}))} : {}),
      ...(queueState ? {queueState} : {}),
      ...(todos ? {todos} : {}),
      ...(question ? {question} : {}),
    }
    this.updateAIChat(chatId, {messages: this.insertAIMessage(this.activeAIChat.messages, message)})
    void this.updateComplete.then(() => {
      this.scrollAIChatToEnd()
    })
    return message.id
  }

  private insertAIMessage(messages: AIChatMessage[], message: AIChatMessage) {
    const index = messages.findIndex(current => current.queueState === "queued")
    return index < 0 || message.queueState ? [...messages, message]
      : [...messages.slice(0, index), message, ...messages.slice(index)]
  }

  private clearQueuedAIPrompts() {
    if(!this.queuedAIPrompts.length) return
    const ids = new Set(this.queuedAIPrompts.map(prompt => prompt.messageId))
    this.queuedAIPrompts = []
    this.updateAIChat(this.activeAIChatId, {messages: this.activeAIChat.messages.map(message => ids.has(message.id)
      ? {...message, queueState: "cancelled"} : message)})
  }

  private runNextQueuedAIPrompt() {
    if(this.aiBusy || this.pendingAIEdit || this.aiUnavailable || !this.isConnected) return
    // A message queued before the question was visible is not an answer to it.
    if(this.latestAIBarReply?.question) return
    const next = this.queuedAIPrompts[0]
    if(!next) return
    void this.runAIPrompt(next.prompt, next)
  }

  private scrollAIChatToEnd() {
    if(this.aiChatSearch.trim()) return
    const messages = (this.aiToolboxTarget ?? this.renderRoot).querySelector<HTMLElement>(".ai-chat-messages")
    if(messages) messages.scrollTop = messages.scrollHeight
  }

  private appendAIEditProtocol(pending: PendingAIEdit, decision: Exclude<AIEditProtocol["decision"], "undone">) {
    const packages = decision !== "failed" && pending.packages?.length ? ` ${decision === "rejected" || decision === "revision-requested" ? "Removed" : "Installs"} widget package${pending.packages.length === 1 ? "" : "s"}: ${pending.packages.join(", ")}.` : ""
    const content = (decision === "queued" ? `Queued: ${pending.summary}`
      : decision === "review" ? `Review document change: ${pending.summary}`
      : decision === "revision-requested" ? `${t("Revision requested")}: ${pending.summary}`
      : decision === "accepted"
      ? `Accepted: ${pending.summary}`
      : decision === "rejected"
        ? `Rejected: ${pending.summary}`
        : `${t("Review failed")}: ${pending.summary}`) + packages
    const messages = this.activeAIChat.messages
    const existing = messages.find(message => message.edit?.editId === pending.call.id)
    const message: AIChatMessage = {
      id: existing?.id ?? `message-${++this.aiMessageSequence}`,
      role: "event",
      content,
      edit: {
        call: pending.call,
        editId: pending.call.id,
        summary: pending.summary,
        decision,
        ...(pending.packages?.length ? {packages: pending.packages} : {}),
      },
    }
    this.updateAIChat(pending.chatId, {messages: existing ? messages.map(current => current.id === existing.id ? message : current) : this.insertAIMessage(messages, message)})
    void this.updateComplete.then(() => this.scrollAIChatToEnd())
  }

  private removePendingAIEditMessage(callId: string, chatId: string) {
    this.updateAIChat(chatId, {messages: this.activeAIChat.messages.filter(message =>
      message.edit?.editId !== callId || !["queued", "review"].includes(message.edit.decision))})
  }

  appendAIResponse(content: string, chatId = this.activeAIChatId, question?: AIChatMessage["question"]) {
    const response = content.trim()
    if(response && this.activeAIChatId === chatId) {
      return this.appendAIMessage("assistant", response, chatId, [], undefined, undefined, question)
    }
  }

  private dispatchAIPrompt(
    prompt: string,
    provider: AIProviderConfig,
    attachments: AIAttachment[],
    chatId: string,
  ) {
    this.dispatchEvent(new CustomEvent<AIPromptSubmitDetail>("ai-prompt-submit", {
      detail: {
        prompt,
        chatId,
        providerId: provider.id,
        model: this.aiModel,
        effort: this.aiEffort,
        attachments: attachments.map(({name, mimeType, size}) => ({name, mimeType, size})),
      },
      bubbles: true,
      composed: true,
    }))
  }

  private submitAIPrompt(event: SubmitEvent) {
    event.preventDefault()
    if(this.aiUnavailable) return
    if(this.pendingAIEdit?.comment !== undefined) {
      const comment = this.pendingAIEdit.comment.trim()
      if(comment) void this.decideAIEdit("reject", comment)
      return
    }
    if(this.aiClarification) {
      const answer = this.aiClarification.draft.trim()
      if(answer) this.aiClarification.resolve(answer)
      return
    }
    const prompt = this.aiPrompt.trim() || (this.aiAttachments.length ? t("Please review the attached file(s).") : "")
    if(!prompt) return
    this.aiChatSearch = ""
    if(this.aiBusy || this.pendingAIEdit) {
      const attachments = this.aiAttachments.map(attachment => ({...attachment}))
      const chatId = this.activeAIChatId
      const messageId = this.appendAIMessage("user", prompt, chatId, attachments, "queued")
      this.queuedAIPrompts = [...this.queuedAIPrompts, {prompt, attachments, chatId, messageId}]
      this.aiPrompt = ""
      this.aiAttachments = []
      return
    }
    void this.runAIPrompt(prompt)
  }

  private toggleAIChat = () => {
    if(this.aiUnavailable) return
    if(this.aiChatOpen) {
      this.closeAIChat(true)
      return
    }
    this.aiChatOpen = true
    this.focusAIComposer()
  }

  private closeAIChat(restoreFocus = false) {
    if(!this.aiChatOpen) return
    this.aiChatOpen = false
    if(restoreFocus) void this.updateComplete.then(() => {
      this.renderRoot.querySelector<HTMLButtonElement>(".ai-chat-brand-button")?.focus()
    })
  }

  private blankAIChat(): AIChat {
    return {id: `chat-${++this.aiChatSequence}`, messages: []}
  }

  private focusAIComposer() {
    void this.updateComplete.then(() => {
      (this.aiToolboxTarget ?? this.renderRoot).querySelector<HTMLTextAreaElement>(".ai-prompt-input, .ai-feedback-input")?.focus()
    })
  }

  private get canClearAIChat() {
    const chat = this.activeAIChat
    return Boolean(chat.messages.length || chat.prompt || chat.attachments?.length || chat.error || chat.autoMode)
      && !this.aiBusy && !this.pendingAIEdit && !chat.messages.some(message => message.edit?.busy)
  }

  private resetAIChat = () => {
    if(!this.canClearAIChat) return
    this.clearQueuedAIPrompts()
    this.activeAIChat = this.blankAIChat()
    this.aiChatSearch = ""
    this.aiStockPromptsOpen = false
    this.focusAIComposer()
  }

  /** File switches isolate chats. Frame reloads for packages or recovery keep the current chat. */
  switchAIDocument(id: string | null) {
    if(this.aiDocumentId !== null) this.aiDocumentChats.set(this.aiDocumentId, {
      ...this.activeAIChat,
      // Edit targets only exist in the frame that made the edit.
      messages: this.activeAIChat.messages.map(message => message.edit ? {...message, edit: undefined} : message),
    })
    this.aiDocumentId = id
    const saved = id === null ? undefined : this.aiDocumentChats.get(id)
    this.activeAIChat = saved ?? this.blankAIChat()
    this.aiChatSearch = ""
    this.aiStockPromptsOpen = false
  }

  identifyAIDocument(id: string | null) {
    if(this.aiDocumentId !== null && this.aiDocumentId !== id) this.aiDocumentChats.delete(this.aiDocumentId)
    this.aiDocumentId = id
  }

  private updateAIModelAndEffort(providerId: string, model: string, effort: AIEffort) {
    const provider = this.aiProviderStore.provider(providerId)
    if(this.aiBusy || !provider?.models.includes(model) || !isAIChatModel(model)) return
    try {
      this.aiProviderStore.setActive(providerId)
      this.aiModel = model
      this.aiEffort = effort
      this.appliedAIEffortDefault = aiModelEffort(provider, model)
      this.aiError = ""
    }
    catch(error) {
      this.aiError = error instanceof Error ? error.message : String(error)
    }
  }

  private closeAIModelMenu(menu: RibbonMenu, restoreFocus = false) {
    const trigger = menu.previousElementSibling
    menu.hidden = true
    menu.closeSubmenus()
    if(menu.matches(":popover-open")) menu.hidePopover()
    if(this.aiExpandedModelProviders.size) this.aiExpandedModelProviders = new Set()
    if(trigger instanceof HTMLButtonElement) {
      trigger.setAttribute("aria-expanded", "false")
      if(restoreFocus) trigger.focus()
    }
  }

  private openAIModelMenu(trigger: HTMLButtonElement, focusFirst: boolean) {
    const menu = trigger.nextElementSibling as RibbonMenu | null
    if(!menu || trigger.disabled) return
    if(menu.hidden) {
      menu.hidden = false
      const showPopover = menu.showPopover as ((options: {source: HTMLElement}) => void) | undefined
      showPopover?.call(menu, {source: trigger})
      // Older popover implementations need explicit coordinates for the top-level menu.
      if(!CSS.supports("position-area", "block-start") || !("source" in (window.ToggleEvent?.prototype ?? {}))) {
        const {left, top} = fixedPopupPosition(trigger.getBoundingClientRect(), menu.getBoundingClientRect(),
          {width: window.innerWidth, height: window.innerHeight}, 8, 4, "above")
        Object.assign(menu.style, {positionArea: "none", inset: `${top}px auto auto ${left}px`})
      }
      trigger.setAttribute("aria-expanded", "true")
    }
    if(focusFirst) void menu.updateComplete.then(() => {
      if(!menu.hidden && menu.isConnected) menu.shadowRoot?.querySelector<HTMLButtonElement>('button[role^="menuitem"]:not(:disabled)')?.focus()
    })
  }

  private readonly handleAIModelMenuKeydown = (event: KeyboardEvent) => {
    const control = event.currentTarget as HTMLElement
    const trigger = control.querySelector<HTMLButtonElement>(".ai-model-trigger")!
    const menu = control.querySelector<RibbonMenu>(".ai-model-menu")
    if(event.key === "ArrowDown" && event.target === trigger && !trigger.disabled) {
      event.preventDefault()
      this.openAIModelMenu(trigger, true)
    }
    if(event.key === "Escape" && menu && !menu.hidden) {
      event.preventDefault()
      event.stopPropagation()
      this.closeAIModelMenu(menu, true)
    }
    if(event.key === "Tab" && menu && !menu.hidden) this.closeAIModelMenu(menu, true)
  }

  private renderAIModelPicker() {
    const activeProvider = this.activeAIProvider
    const selectedModelLabel = this.aiModel
      ? `${aiModelDisplayName(this.aiModel)} · ${t(aiEfforts.find(option => option.value === this.aiEffort)?.label ?? this.aiEffort)}`
      : t("Set up AI…")
    const choices = new Map<string, {providerId: string, model: string, effort: AIEffort}>()
    const showOlder = new Map<string, {providerId: string, first: string}>()
    const choiceAction = (providerId: string, model: string, effort: AIEffort) =>
      `ai-model:${JSON.stringify([providerId, model, effort])}`
    const groups: RibbonMenuGroup[] = this.aiProviders.flatMap(provider => {
      const {current, older} = splitAIChatModelVersions(provider.models)
      if(!current.length) return []
      const makeChoice = (model: string, effort: AIEffort, label: string, literalLabel: boolean, selected: boolean) => {
        const action = choiceAction(provider.id, model, effort)
        choices.set(action, {providerId: provider.id, model, effort})
        return {action, label, literalLabel, selected, icon: selected ? "Accept" : ""}
      }
      const modelButton = (model: string): RibbonMenuButton => {
        const selected = activeProvider?.id === provider.id && this.aiModel === model
        return {
          ...makeChoice(model, DEFAULT_AI_EFFORT, aiModelDisplayName(model), true, selected),
          title: model,
          submenu: aiEfforts.map(({label, value}) => makeChoice(model, value, label, false, selected && this.aiEffort === value)),
        }
      }
      const buttons = current.map(modelButton)
      if(this.aiExpandedModelProviders.has(provider.id)) buttons.push(...older.map(modelButton))
      else if(older.length) {
        const action = `ai-older-models:${provider.id}`
        showOlder.set(action, {providerId: provider.id, first: choiceAction(provider.id, older[0], DEFAULT_AI_EFFORT)})
        buttons.push({label: "Show more…", action, icon: ""})
      }
      return [{label: provider.name, literalLabel: true, showLabel: true, buttons}]
    })
    const disabled = this.aiBusy || !groups.length
    const available = this.aiChatOpen && !disabled && !this.previewActive && this.historyState.preview === null
    return html`
      <div class="ai-model-control"
        @keydown=${this.handleAIModelMenuKeydown}
        @focusout=${(event: FocusEvent) => {
          const control = event.currentTarget as HTMLElement
          const menu = control.querySelector<RibbonMenu>(".ai-model-menu")
          if(menu && !menu.hidden && event.relatedTarget instanceof Node && !control.contains(event.relatedTarget)) this.closeAIModelMenu(menu)
        }}>
        <button type="button" class="ai-model-trigger"
          aria-label=${t("AI model and effort")} aria-description=${selectedModelLabel}
          aria-haspopup="menu" aria-expanded=${available ? "false" : nothing} aria-controls=${available ? "ai-model-menu" : nothing}
          title=${this.aiModel || selectedModelLabel} ?disabled=${disabled}
          @click=${(event: MouseEvent) => {
            const trigger = event.currentTarget as HTMLButtonElement
            const menu = trigger.nextElementSibling as RibbonMenu | null
            if(menu && !menu.hidden) this.closeAIModelMenu(menu)
            else this.openAIModelMenu(trigger, event.detail === 0)
          }}>
          <span class="ai-composer-model-label" dir="auto">${selectedModelLabel}</span>
        </button>
        ${available ? html`
          <ribbon-menu id="ai-model-menu" class="ai-model-menu" variant="button" popover="auto" hidden
            label="AI model and effort" .groups=${groups} .hoverSubmenus=${true}
            @toggle=${(event: ToggleEvent) => {
              const menu = event.currentTarget as RibbonMenu
              if(event.newState === "closed" && !menu.hidden && menu.isConnected) this.closeAIModelMenu(menu)
            }}
            @ribbon-button-click=${(event: CustomEvent<{label: string}>) => {
              event.stopPropagation()
              const menu = event.currentTarget as RibbonMenu
              const reveal = showOlder.get(event.detail.label)
              if(reveal) {
                this.aiExpandedModelProviders = new Set([...this.aiExpandedModelProviders, reveal.providerId])
                void this.updateComplete.then(() => menu.updateComplete).then(() => {
                  if(menu.hidden || !menu.isConnected) return
                  menu.shadowRoot?.querySelector<HTMLButtonElement>(`button[data-action="${CSS.escape(reveal.first)}"]`)?.focus()
                })
                return
              }
              const choice = choices.get(event.detail.label)
              if(!choice) return
              this.closeAIModelMenu(menu, true)
              this.updateAIModelAndEffort(choice.providerId, choice.model, choice.effort)
            }}>
          </ribbon-menu>
        ` : nothing}
      </div>
    `
  }

  private dispatchAIBarAction(action: "attachments" | "settings") {
    this.dispatchEvent(new CustomEvent<{action: string}>("ai-bar-action", {
      detail: {action},
      bubbles: true,
      composed: true,
    }))
  }

  private showAISettings = () => {
    this.dispatchAIBarAction("settings")
    this.settingsTab = "AI"
    void this.showRibbonDialog("settings")
  }

  private chooseAIAttachments = () => {
    this.dispatchAIBarAction("attachments")
    const root = this.aiToolboxTarget ?? this.renderRoot
    root.querySelector<HTMLInputElement>(".ai-attachment-input")?.click()
  }

  private attachmentDataURL(file: File) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.addEventListener("load", () => typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error(`Could not read ${file.name}`)))
      reader.addEventListener("error", () => reject(reader.error ?? new Error(`Could not read ${file.name}`)))
      reader.readAsDataURL(file)
    })
  }

  private async attachmentFromFile(file: File): Promise<AIAttachment> {
    const mimeType = file.type || "application/octet-stream"
    const image = mimeType.startsWith("image/")
    const textType = mimeType.startsWith("text/")
      || /\.(?:csv|css|html?|js|json|jsx|md|mjs|ts|tsx|xml|ya?ml)$/i.test(file.name)
    const kind = image ? "image" : textType ? "text" : "file"
    return {
      id: `attachment-${++this.aiAttachmentSequence}`,
      name: file.name,
      mimeType,
      size: file.size,
      kind,
      file,
      data: kind === "text" ? await file.text() : image || mimeType === "application/pdf" ? await this.attachmentDataURL(file) : "",
    }
  }

  private addAIAttachments = async (event: Event) => {
    const chatId = this.activeAIChatId
    const input = event.currentTarget as HTMLInputElement
    const files = Array.from(input.files ?? [])
    input.value = ""
    if(!files.length) return
    this.aiError = ""
    const maximumFileSize = 10 * 1024 * 1024
    const maximumTotalSize = 20 * 1024 * 1024
    const accepted: File[] = []
    let total = this.aiAttachments.reduce((sum, attachment) => sum + attachment.size, 0)
    for(const file of files) {
      if(this.aiAttachments.length + accepted.length >= 8) {
        this.aiError = "You can attach up to 8 files to one message."
        break
      }
      if(file.size > maximumFileSize) {
        this.aiError = `${file.name} is larger than the 10 MB attachment limit.`
        continue
      }
      if(total + file.size > maximumTotalSize) {
        this.aiError = "Attachments for one message cannot exceed 20 MB."
        break
      }
      accepted.push(file)
      total += file.size
    }
    try {
      const attachments = await Promise.all(accepted.map(file => this.attachmentFromFile(file)))
      this.updateAIChat(chatId, {attachments: [...this.aiAttachments, ...attachments]})
      if(this.activeAIChatId === chatId) this.aiChatOpen = true
    }
    catch(error) {
      this.updateAIChat(chatId, {error: error instanceof Error ? error.message : String(error)})
    }
  }

  private removeAIAttachment(attachmentId: string) {
    this.aiAttachments = this.aiAttachments.filter(attachment => attachment.id !== attachmentId)
  }

  private conversationFor(chatId: string): AIConversationMessage[] {
    if(this.activeAIChatId !== chatId) return []
    return this.activeAIChat.messages
      .filter(message => !message.queueState && !message.todos)
      .map(message => ({
      id: message.id,
      role: message.role === "event" ? "assistant" as const : message.role,
      content: message.edit ? `Document change ${message.edit.editId}: ${message.edit.decision}. ${message.edit.summary}`
        : aiReplyHistory(message.content, message.question?.suggestions),
      ...(message.attachments?.length
        ? {attachments: message.attachments.map(attachment => ({...attachment}))}
        : {}),
      }))
  }

  private updateAITodos(plan: AIPlanLocation, update: (todo: AITodo, index: number) => AITodo) {
    this.updateAIChat(plan.chatId, {messages: this.activeAIChat.messages.map(message =>
      message.id === plan.messageId && message.todos ? {...message, todos: message.todos.map(update)} : message)})
  }

  private finishAITodos(plan: AIPlanLocation, state: "failed" | "stopped" | "rejected") {
    this.updateAITodos(plan, todo => todo.state === "working" || todo.state === "review" ? {...todo, state}
      : todo.state === "pending" ? {...todo, state: "skipped"} : todo)
  }

  private handleAIDocumentTool(call: AIDocumentToolCall, chatId: string, signal = this.aiAbortController?.signal, progress?: (message: string) => void,
    onDecision?: PendingAIEdit["onDecision"]): Promise<unknown> {
    signal?.throwIfAborted()
    if(this.activeAIChatId !== chatId) return Promise.resolve({status: "error", message: "The document chat changed"})
    if(!isAIEditTool(call.name)) {
      if(!this.aiDocumentToolHandler) return Promise.resolve({status: "unavailable", message: "The document editor is not connected"})
      if(call.name !== "install_widget_packages") return this.aiDocumentToolHandler(call, {signal, progress})
      // Installation can take a while: show its steps with a way to cancel.
      this.aiInstallProgress = "Preparing widget packages…"
      return this.aiDocumentToolHandler(call, {signal, progress: message => {
        this.aiInstallProgress = message
        progress?.(message)
      }}).finally(() => { this.aiInstallProgress = "" })
    }
    const html = call.arguments.html
    const summary = call.arguments.summary
    if((call.name !== "queue_document_change" && typeof html !== "string") || typeof summary !== "string") {
      return Promise.resolve({status: "error", message: "The proposed edit is missing its HTML or summary"})
    }
    if(this.pendingAIEdit) {
      return this.pendingAIEdit.call.id === call.id && JSON.stringify(this.pendingAIEdit.call) === JSON.stringify(call)
        ? this.pendingAIQueue!
        : Promise.resolve({status: "error", message: "Another document change is awaiting review"})
    }
    this.pendingAIQueue = new Promise(resolve => {
      this.pendingAIEdit = {call, chatId, summary, previewing: true, deciding: false, resolve, onDecision}
      this.appendAIEditProtocol(this.pendingAIEdit, "queued")
      const cancel = () => {
        if(this.pendingAIEdit?.call.id === call.id) {
          this.pendingAIEdit = null
          this.removePendingAIEditMessage(call.id, chatId)
        }
        resolve({status: "error", message: "The document preview was cancelled"})
      }
      signal?.addEventListener("abort", cancel, {once: true})
      const preview = this.aiEditReviewHandler
        ? this.aiEditReviewHandler("preview", call, {signal})
        : Promise.reject(new Error("The document editor cannot preview AI changes"))
      void preview.then(
        result => {
          const status = (result as {status?: string})?.status
          if(status !== "previewing") throw new Error("The editor did not create a document preview")
          if(this.pendingAIEdit?.call.id === call.id) {
            const queuedDecision = this.pendingAIEdit.queuedDecision
              ?? (this.activeAIChat.autoMode ? "accept" : undefined)
            const packages = (result as {packages?: unknown}).packages
            this.pendingAIEdit = {...this.pendingAIEdit, previewing: false, queuedDecision: undefined,
              ...(Array.isArray(packages) && packages.length ? {packages: packages.filter((label): label is string => typeof label === "string")} : {})}
            if(!this.activeAIChat.autoMode) this.appendAIEditProtocol(this.pendingAIEdit, "review")
            resolve({status: "queued", proposalId: call.id, summary})
            if(queuedDecision) queueMicrotask(() => this.reviewPendingAIEdit(queuedDecision, call.id))
          }
          else void this.aiEditReviewHandler?.("reject", call).catch(() => {})
        },
      ).catch(error => {
          if(this.pendingAIEdit?.call.id === call.id) {
            this.pendingAIEdit = null
            this.removePendingAIEditMessage(call.id, chatId)
          }
          resolve({status: "error", message: error instanceof Error ? error.message : String(error)})
      }).finally(() => signal?.removeEventListener("abort", cancel))
      void this.updateComplete.then(() => this.scrollAIChatToEnd())
    })
    return this.pendingAIQueue
  }

  private approveAIEdit = () => this.decideAIEdit("accept")
  private rejectAIEdit = () => this.decideAIEdit("reject")

  private focusAIFeedback() {
    this.aiChatSearch = ""
    this.aiChatOpen = true
    void this.updateComplete.then(() => {
      this.scrollAIChatToEnd()
      this.aiToolboxTarget?.querySelector<HTMLTextAreaElement>(".ai-feedback-input")?.focus()
    })
  }

  private requestAIRevision = () => {
    const pending = this.pendingAIEdit
    if(!pending?.onDecision || pending.previewing || pending.deciding || this.activeAIChat.autoMode) return
    this.pendingAIEdit = {...pending, comment: pending.comment ?? ""}
    this.focusAIFeedback()
  }

  private cancelAIRevision = () => {
    const pending = this.pendingAIEdit
    if(!pending || pending.deciding) return
    this.pendingAIEdit = {...pending, comment: undefined}
    void this.updateComplete.then(() =>
      this.aiToolboxTarget?.querySelector<HTMLButtonElement>('[data-kind="revise"]')?.focus())
  }

  private async decideAIEdit(action: "accept" | "reject", comment?: string) {
    const pending = this.pendingAIEdit
    if(!pending || pending.previewing || pending.deciding) return
    this.pendingAIEdit = {...pending, deciding: true}
    this.updateAIChat(pending.chatId, {error: ""})
    const accepting = action === "accept"
    const decision = accepting ? "accepted" : "rejected"
    try {
      const result = comment ? await this.aiEditReviewHandler?.("reject", pending.call, {revising: true})
        : await this.aiEditReviewHandler?.(action, pending.call)
      if((result as {status?: string})?.status !== (accepting ? "applied" : "rejected")) {
        throw new Error(accepting ? t("The document change could not be accepted") : t("The document change could not be rejected"))
      }
    }
    catch(error) {
      if(this.pendingAIEdit?.call.id !== pending.call.id) return
      // The frame usually already discarded the preview. Dismiss it if the
      // request failed before reaching the frame, and clean up its packages.
      await this.aiEditReviewHandler?.("reject", pending.call).catch(() => {})
      if(this.pendingAIEdit?.call.id !== pending.call.id) return
      this.updateAIChat(pending.chatId, {error: error instanceof Error ? error.message : String(error)})
      this.appendAIEditProtocol(pending, "failed")
      this.pendingAIEdit = null
      this.pendingAIQueue = null
      pending.onDecision?.("cancelled")
      this.runNextQueuedAIPrompt()
      return
    }
    if(this.pendingAIEdit?.call.id !== pending.call.id) return
    this.appendAIEditProtocol(pending, comment ? "revision-requested" : decision)
    this.pendingAIEdit = null
    this.pendingAIQueue = null
    if(comment) {
      this.appendAIMessage("user", comment, pending.chatId)
      pending.onDecision?.({kind: "revise", comment, proposal: pending.call})
    }
    else pending.onDecision?.(decision)
    this.runNextQueuedAIPrompt()
  }

  private gotoPendingAIEdit = () => {
    const pending = this.pendingAIEdit
    if(pending && !pending.previewing) void this.aiEditReviewHandler?.("goto", pending.call)
  }

  private gotoProtocolAIEdit = (edit: AIEditProtocol) => {
    void this.aiEditReviewHandler?.("goto", edit.call)
  }

  private updateAIEditMessage(chatId: string, messageId: string, update: Partial<AIEditProtocol>, content?: string) {
    this.updateAIChat(chatId, {messages: this.activeAIChat.messages.map(message => message.id === messageId && message.edit
      ? {...message, content: content ?? message.content, edit: {...message.edit, ...update}} : message)})
  }

  private applyProtocolAIEditHistory = async (messageId: string, edit: AIEditProtocol, action: "undo" | "redo") => {
    const undoing = action === "undo"
    if(edit.decision !== (undoing ? "accepted" : "undone") || edit.busy || this.pendingAIEdit || this.aiBusy) return
    const chatId = this.activeAIChatId
    this.updateAIChat(chatId, {error: ""})
    this.updateAIEditMessage(chatId, messageId, {busy: true})
    try {
      const result = await this.aiEditReviewHandler?.(action, edit.call) as {status?: unknown, unusedPackages?: unknown} | undefined
      if(result?.status !== (undoing ? "undone" : "redone")) {
        throw new Error(undoing ? t("This AI change can no longer be undone") : t("This AI change can no longer be redone"))
      }
      const unusedPackages = Array.isArray(result.unusedPackages) ? result.unusedPackages.filter((item): item is {name: string, label: string} =>
        Boolean(item) && typeof item.name === "string" && typeof item.label === "string") : []
      this.updateAIEditMessage(chatId, messageId, {
        decision: undoing ? "undone" : "accepted", busy: false,
        unusedPackages: unusedPackages.length ? unusedPackages : undefined,
      }, `${undoing ? "Undone" : "Accepted"}: ${edit.summary}`)
    }
    catch(error) {
      this.updateAIChat(chatId, {error: error instanceof Error ? error.message : String(error)})
      this.updateAIEditMessage(chatId, messageId, {busy: false})
    }
  }

  /** Removes widget packages the AI installed for a change that was undone. */
  private removeUnusedAIPackages = async (messageId: string, edit: AIEditProtocol) => {
    if(!edit.unusedPackages?.length || edit.busy) return
    const chatId = this.activeAIChatId
    const setEdit = (update: Partial<AIEditProtocol>) => this.updateAIEditMessage(chatId, messageId, update)
    setEdit({busy: true})
    try {
      const result = await this.aiEditReviewHandler?.("remove-packages", edit.call) as {status?: unknown} | undefined
      if(result?.status !== "removed") throw new Error("The widget packages could not be removed")
      setEdit({busy: false, unusedPackages: undefined})
    }
    catch(error) {
      this.updateAIChat(chatId, {error: error instanceof Error ? error.message : String(error)})
      setEdit({busy: false})
    }
  }

  reviewPendingAIEdit(action: AIReviewChoice, editId: string) {
    if(this.pendingAIEdit?.call.id !== editId) return
    if(action === "revise" && (this.activeAIChat.autoMode || !this.pendingAIEdit.onDecision)) return
    if(this.pendingAIEdit.previewing) {
      this.pendingAIEdit = {...this.pendingAIEdit, queuedDecision: action}
      return
    }
    if(action === "revise") this.requestAIRevision()
    else if(action === "accept") void this.approveAIEdit()
    else void this.rejectAIEdit()
  }

  private stopAIRequest = () => {
    if(this.pendingAIEdit) {
      this.aiError = "Accept or reject the pending document change before stopping the request."
      return
    }
    if(!this.aiBusy) return
    this.clearQueuedAIPrompts()
    this.aiAbortController?.abort()
  }

  /** Called before an iframe is replaced, and when the ribbon is destroyed. */
  async cancelAIWork() {
    const hadRequest = this.aiAbortController !== null
    this.clearQueuedAIPrompts()
    this.aiAbortController?.abort()
    this.aiAbortController = null
    this.aiBusy = false
    if(this.aiRunningPlan) this.finishAITodos(this.aiRunningPlan, "stopped")
    this.aiRunningPlan = null
    const pending = this.pendingAIEdit
    this.pendingAIEdit = null
    this.pendingAIQueue = null
    pending?.resolve({status: "error", message: "The document change was cancelled"})
    pending?.onDecision?.("cancelled")
    if(pending) this.removePendingAIEditMessage(pending.call.id, pending.chatId)
    if(pending && !pending.previewing) {
      await this.aiEditReviewHandler?.("reject", pending.call).catch(() => {})
    }
    if(hadRequest && !pending) this.aiTurnEndHandler?.()
  }

  private async runAIPlannedChange(chatId: string, options: AICompletionOptions, onPreview: () => void) {
    let resolveDecision!: (value: AIStepDecision) => void
    const decisionReady = new Promise<AIStepDecision>(resolve => { resolveDecision = resolve })
    let queued = false
    try {
      await completeAIConversation({
        ...options,
        toolHandler: async (call, toolOptions) => {
          const result = await this.handleAIDocumentTool(call, chatId, toolOptions?.signal, toolOptions?.progress, resolveDecision)
          if((result as {status?: string})?.status === "queued") {
            queued = true
            onPreview()
          }
          return result
        },
      })
    }
    finally {
      if(!queued && !options.signal?.aborted) this.aiTurnEndHandler?.()
    }
    if(!queued) throw new Error(t("The assistant did not propose a change for this todo."))
    return decisionReady
  }

  /** While revising, wait for the author's answer without locking the document or consuming a queued prompt. */
  private clarifyAIRevision(question: AIChatReply, chatId: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const id = this.appendAIResponse(question.message, chatId, {suggestions: question.suggestions})
    return new Promise<string>((resolve, reject) => {
      const cancel = () => {
        this.aiClarification = null
        this.updateAIChat(chatId, {messages: this.activeAIChat.messages.map(message =>
          message.id === id ? {...message, question: undefined} : message)})
        reject(signal.reason)
      }
      signal.addEventListener("abort", cancel, {once: true})
      this.aiClarification = {draft: "", resolve: answer => {
        signal.removeEventListener("abort", cancel)
        this.aiClarification = null
        this.appendAIMessage("user", answer, chatId)
        resolve(answer)
      }}
      this.focusAIFeedback()
    })
  }

  private async runAIChatTurn(chatId: string, options: AICompletionOptions, signal: AbortSignal) {
    let plan: AIPlanLocation | undefined
    const reply = await runAITurn(options, {
      change: (change, onPreview) => this.runAIPlannedChange(chatId, change, onPreview),
      clarify: question => this.clarifyAIRevision(question, chatId, signal),
      plan: titles => {
        plan = {chatId, messageId: this.appendAIMessage("event", "", chatId, [], undefined, titles.map(title => ({title, state: "pending"})))}
        this.aiRunningPlan = plan
      },
      split: (index, titles) => {
        if(plan) this.updateAIChat(chatId, {messages: this.activeAIChat.messages.map(message =>
          message.id !== plan!.messageId || !message.todos ? message : {...message,
            todos: [...message.todos.slice(0, index), ...titles.map(title => ({title, state: "pending" as const})), ...message.todos.slice(index + 1)]})})
      },
      step: (index, state, findings) => {
        if(plan) this.updateAITodos(plan, (todo, i) => i === index ? {...todo, state, findings} : todo)
      },
      finish: state => {
        if(plan) this.finishAITodos(plan, state)
      },
      notice: message => this.updateAIChat(chatId, {error: message}),
      progress: message => { this.aiProgress = message },
      translate: t,
    })
    if(reply && !signal.aborted && this.activeAIChatId === chatId) {
      this.appendAIResponse(reply.message, chatId, reply.kind === "ask" ? {suggestions: reply.suggestions} : undefined)
      if(reply.kind === "ask") {
        this.aiChatSearch = ""
        this.aiChatOpen = true
        this.focusAIComposer()
      }
    }
  }

  private async runAIPrompt(prompt: string, queued?: QueuedAIPrompt) {
    if(this.aiUnavailable) return
    if(this.pendingAIEdit) {
      this.aiError = "Accept or reject the pending document change before continuing the chat."
      return
    }
    const chatId = queued?.chatId ?? this.activeAIChatId
    const provider = this.activeAIProvider
    if(!provider) {
      if(queued) this.clearQueuedAIPrompts()
      this.updateAIChat(chatId, {error: "Set up an AI provider before sending a message."})
      this.aiChatOpen = true
      this.showAISettings()
      return
    }
    if(!this.aiModel) {
      if(queued) this.clearQueuedAIPrompts()
      this.updateAIChat(chatId, {error: "Add or load a model for this provider."})
      this.aiChatOpen = true
      this.showAISettings()
      return
    }
    // A cloud service's provider needs no key here: the service holds it and signs its requests.
    const managed = provider.managed === "backend"
    const apiKey = this.aiProviderStore.keyFor(provider)
    if(managed ? this.aiProviderStore.credentialStatus(provider) === "missing" : provider.auth !== "none" && !apiKey) {
      if(queued) this.clearQueuedAIPrompts()
      this.updateAIChat(chatId, {error: managed
        ? `The cloud service cannot run ${provider.name} right now. Choose another provider in AI settings, or try again later.`
        : this.aiProviderStore.credentialStatus(provider) === "locked"
          ? "Unlock this provider's encrypted API key in AI settings."
          : "Enter an API key for this provider in AI settings."})
      this.aiChatOpen = true
      this.showAISettings()
      return
    }

    const attachments = queued?.attachments ?? this.aiAttachments.map(attachment => ({...attachment}))
    if(queued) {
      this.queuedAIPrompts = this.queuedAIPrompts.slice(1)
      this.updateAIChat(chatId, {messages: this.activeAIChat.messages.map(message =>
        message.id === queued.messageId ? {...message, queueState: undefined} : message)})
    }
    else this.appendAIMessage("user", prompt, chatId, attachments)
    this.dispatchAIPrompt(prompt, provider, attachments, chatId)
    if(!queued) {
      this.updateAIChat(chatId, {prompt: "", attachments: []})
    }
    this.updateAIChat(chatId, {error: ""})
    this.aiBusy = true
    this.aiProgress = "Reading editor capabilities…"
    const controller = new AbortController()
    this.aiAbortController = controller
    try {
      const messages = this.conversationFor(chatId)
      const options: AICompletionOptions = {
        provider,
        apiKey,
        fetch: this.aiProviderStore.fetchFor(provider),
        model: this.aiModel,
        effort: this.aiEffort,
        messages,
        autoMode: () => Boolean(this.activeAIChat.autoMode),
        toolHandler: (call, toolOptions) => this.handleAIDocumentTool(call, chatId, toolOptions?.signal, toolOptions?.progress),
        onProgress: message => {
          if(this.aiAbortController === controller) this.aiProgress = message
        },
        signal: controller.signal,
      }
      options.context = await prepareAIConversation(options, this.activeAIChat.memory)
      controller.signal.throwIfAborted()
      if(options.context.memory) this.updateAIChat(chatId, {memory: options.context.memory})
      await this.runAIChatTurn(chatId, options, controller.signal)
    }
    catch(error) {
      if(this.aiAbortController !== controller) return
      if(this.aiRunningPlan) this.finishAITodos(this.aiRunningPlan, controller.signal.aborted ? "stopped" : "failed")
      this.updateAIChat(chatId, {error: error instanceof DOMException && error.name === "AbortError"
        ? "Request stopped."
        : error instanceof Error ? error.message : String(error)})
    }
    finally {
      if(this.aiAbortController === controller) {
        if(controller.signal.aborted) this.aiTurnEndHandler?.()
        this.aiRunningPlan = null
        this.aiAbortController = null
        this.aiBusy = false
        this.runNextQueuedAIPrompt()
      }
    }
  }

  private handleAIChatPromptKeydown(event: KeyboardEvent) {
    if(event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    const form = (event.currentTarget as HTMLTextAreaElement).form
    form?.requestSubmit()
  }

  dismissCollapsedMenu() {
    this.renderRoot.querySelector<RibbonMenu>("ribbon-menu")?.closeSubmenus()
    this.renderRoot.querySelectorAll<RibbonButton>("ribbon-button").forEach(button => button.closeSubmenu())
    this.menuOpen = false
  }

  dismissAIModelMenu() {
    const menu = this.aiToolboxTarget?.querySelector<RibbonMenu>(".ai-model-menu:not([hidden])")
    if(menu) this.closeAIModelMenu(menu)
  }

  override dismissMenus() {
    super.dismissMenus()
    this.dismissAIModelMenu()
    this.renderRoot.querySelectorAll("package-search").forEach(search => search.dismissActions())
  }

  focusFileMenuTrigger() {
    const trigger = this.heightConstrained
      ? this.renderRoot.querySelector<HTMLButtonElement>("button.brand")
      : this.renderRoot.querySelector('ribbon-tab[label="File"]')?.shadowRoot?.querySelector<HTMLButtonElement>("button")
    trigger?.focus()
  }

  private selectMenu(event: Event) {
    const label = (event as CustomEvent<{label?: string}>).detail?.label
    if(label === "File") this.toggleFileMenu()
  }

  private toggleFileMenu() {
    if(this.liveSessionActive) {
      this.dismissCollapsedMenu()
      this.dispatchEvent(new CustomEvent("ribbon-preview-exit", {detail: {openFileMenu: true}, bubbles: true, composed: true}))
      return
    }
    this.closeAIChat()
    const open = !this.menuOpen
    this.dismissCollapsedMenu()
    this.menuOpen = open
  }

  protected willUpdate(changed: Map<string, unknown>) {
    super.willUpdate(changed)
    if(changed.has("fullscreenControls")) this.updateHeightConstraint()
    if(changed.has("settings") && this.aiUnavailable) {
      this.closeAIChat()
      if(this.aiWorkActive || this.pendingAIEdit) void this.cancelAIWork()
    }
    if(changed.has("backendState") && this.cloudDisabledReason) this.readerSharingCopyPending = false
    const previewActiveChanged = changed.has("previewActive") && changed.get("previewActive") !== undefined
    if(previewActiveChanged) {
      this.previewTransitioning = true
      if(this.previewActive) {
        this.closeAIChat()
        this.previewExpandedBefore = this.expanded
        this.previewMenuBefore = this.activeMenu
        this.expanded = this.liveSessionRole !== "learner"
        this.menuOpen = false
        this.activeMenu = "File"
        this.renderRoot.querySelectorAll<RibbonDrawer>("ribbon-drawer")
          .forEach(drawer => drawer.closeDrawer())
      }
      else if(changed.get("previewActive") === true) {
        this.expanded = this.previewExpandedBefore
        this.activeMenu = this.previewMenuBefore
        this.menuOpen = false
      }
    }
    if(this.previewActive && (changed.has("liveSessionActive") || changed.has("liveSessionRole"))) {
      this.expanded = this.liveSessionRole !== "learner"
      this.menuOpen = false
    }
    if(this.heightConstrained) this.expanded = false
  }

  protected updated(changed: Map<string, unknown>) {
    super.updated(changed)
    this.positionRecoveryNotice()
    if(this.readerSharingCopyPending && this.liveSessionActive && this.liveSessionLink) {
      this.readerSharingCopyPending = false
      void this.copyReaderSharing(this.liveSessionLink)
    }
    const previousTarget = changed.get("aiToolboxTarget") as HTMLElement | null | undefined
    if(previousTarget && previousTarget !== this.aiToolboxTarget) render(nothing, previousTarget)
    if(this.aiToolboxTarget) render(guard(this.aiChatRenderDependencies, () => when(
      !this.aiUnavailable, () => this.renderAIChat(true),
    )), this.aiToolboxTarget, {host: this})
    if(changed.has("aiChatSearch")) {
      if(this.aiChatSearch.trim()) {
        const messages = this.aiToolboxTarget?.querySelector<HTMLElement>(".ai-chat-messages")
        if(messages) messages.scrollTop = 0
      }
      else this.scrollAIChatToEnd()
    }
    if((changed.has("aiChatOpen") || changed.has("activeAIChat")) && this.aiChatOpen) this.dismissedAIBarReplyId = this.latestAIBarReply?.id ?? ""
    const reply = this.renderRoot.querySelector<HTMLElement>(".ai-bar-reply")
    if(reply && typeof reply.showPopover === "function") {
      try { if(!reply.matches(":popover-open")) reply.showPopover() }
      catch { /* The reply remains available in browsers without popovers. */ }
    }
    if(changed.has("aiChatOpen")) this.dispatchEvent(new CustomEvent("ai-toolbox-change", {detail: {open: this.aiChatOpen}, bubbles: true, composed: true}))
    if(changed.has("backendClient") || changed.has("aiBackendClient")) void this.connectAIBackend(this.backendClient ?? this.aiBackendClient)
    if(changed.has("previewActive") && changed.get("previewActive") !== undefined) {
      this.schedulePreviewTransitionEnd()
    }
    if(changed.has("expanded") && this.expanded) {
      this.dispatchEvent(new Event("ribbon-expand", {bubbles: true, composed: true}))
    }
    if(changed.has("expanded") && !this.expanded) {
      this.dispatchEvent(new Event("ribbon-collapse", {bubbles: true, composed: true}))
    }
    if((changed.has("menuOpen") && !this.menuOpen) || changed.has("activeMenu")) {
      this.renderRoot.querySelector<RibbonMenu>("ribbon-menu")?.closeSubmenus()
    }
    if(changed.has("menuOpen") && this.menuOpen) this.dispatchEvent(new Event("recent-documents-refresh", {bubbles: true, composed: true}))
    if(changed.get("activeMenu") !== undefined && this.activeMenu === "Start") {
      this.dispatchEvent(new Event("package-catalog-request", {bubbles: true, composed: true}))
    }
    if(
      changed.has("activeMenu") || changed.has("expanded") || changed.has("packages") ||
      changed.has("installedPackages") || changed.has("packageSearchQuery") ||
      changed.has("localPackages") || changed.has("historyState") || changed.has("interfaceLanguage") ||
      changed.has("widgetConversion") && Boolean(changed.get("widgetConversion")) !== Boolean(this.widgetConversion)
    ) this.scheduleResponsiveLayout()
  }

  private isDeveloperPackage(pkg: WebWriterPackage) {
    return Boolean(pkg.developerSource) || this.localPackages.some(candidate => candidate.name === pkg.name)
  }

  private get availablePackages() {
    const packages = new Map<string, WebWriterPackage>()
    const installedNames = new Set(this.installedPackages.map(pkg => pkg.name))
    for(const pkg of [...this.localPackages, ...this.installedPackages, ...this.packages]) {
      if(this.isDeveloperPackage(pkg) && !installedNames.has(pkg.name)) continue
      if(!packages.has(pkg.name)) packages.set(pkg.name, pkg)
    }
    return [...packages.values()].sort((a, b) => Number(this.isDeveloperPackage(b)) - Number(this.isDeveloperPackage(a)))
  }

  private get packageSearchResults(): PackageSearchResult[] {
    const query = this.packageSearchQuery.trim().toLowerCase().replace(/\s+/g, " ")
    const words = query.split(" ")
    const compatible = packageCompatibleSnippets(this.installedPackages)
    return this.availablePackages.flatMap((pkg): PackageSearchResult[] => {
      const members = [...pkg.members.filter(member => member.insertable),
        ...compatible.filter(member => member.packageName === pkg.name && member.packageVersion === pkg.version)]
      if(!query) return [{pkg, members}]
      const locale = this.interfaceLanguage
      const packageText = [pkg.name, packageDisplayText(pkg, "label", locale),
        packageDisplayText(pkg, "description", locale), ...pkg.keywords].join(" ").toLowerCase()
      const packageMatches = words.map(word => packageText.includes(word))
      const ranked = members.map(member => {
        const label = packageDisplayText(pkg, "label", locale, member).toLowerCase()
        const labelWords = label.split(/[^\p{L}\p{N}]+/u)
        const metadata = [member.exportName, member.tagName, packageDisplayText(pkg, "description", locale, member)].join(" ").toLowerCase()
        const scores = words.map(word => label.startsWith(word) ? 4
          : labelWords.some(part => part.startsWith(word)) ? 3
          : label.includes(word) ? 2
          : metadata.includes(word) ? 1 : 0)
        return {
          member,
          matches: scores.every((score, index) => score > 0 || packageMatches[index]),
          score: scores.reduce<number>((total, score) => total + score, 0) + Number(label.startsWith(query)) + Number(label === query),
        }
      }).sort((a, b) => Number(b.matches) - Number(a.matches) || b.score - a.score)
      const best = ranked[0]
      if(!packageMatches.every(Boolean) && !best?.matches) return []
      return [{pkg, members: ranked.map(result => result.member), match: best?.score ? best.member : undefined}]
    })
  }

  private get userSnippets() {
    return this.settings.userSnippets
  }

  private get packageManagementMode() {
    return Boolean(this.packageSearchQuery.trim()) || this.packageDrawerOpen
  }

  private readonly packageDetailsCache = new WeakMap<WebWriterPackage, {key: string, details: RibbonButtonDetails}>()
  private readonly emptyPackageSubmenu: RibbonButton["submenu"] = []

  private packageDetails(pkg: WebWriterPackage): RibbonButtonDetails {
    const locale = this.interfaceLanguage
    const preferredLocales = [navigator.language, ...(navigator.languages ?? []), this.documentLanguage]
    const previewLocale = locale.includes("-") ? locale
      : preferredLocales.find(tag => tag?.toLowerCase().split("-")[0] === locale.toLowerCase()) ?? locale
    const previewCandidates = packagePreviewCandidates(pkg, previewLocale)
    // Compare values rather than array identities: local package editing can
    // change metadata in place, and changing UI language must update labels.
    const label = packageDisplayText(pkg, "label", locale)
    const description = packageDisplayText(pkg, "description", locale)
    const key = JSON.stringify([locale, preferredLocales, label, pkg.name, pkg.version, description, pkg.authors, pkg.keywords, previewCandidates])
    const cached = this.packageDetailsCache.get(pkg)
    if(cached?.key === key) return cached.details
    const details = {
      heading: label,
      subheading: `${pkg.name}@${pkg.version}`,
      description,
      authors: pkg.authors,
      keywords: packageKeywordPresentations(pkg.keywords, locale, preferredLocales),
      previewCandidates,
    }
    this.packageDetailsCache.set(pkg, {key, details})
    return details
  }

  private packageDragHTML(pkg: WebWriterPackage, member: PackageMember | undefined) {
    return this.installedPackages.some(candidate => candidate.name === pkg.name)
      && member?.kind === "widget" && member.tagName ? emptyElementHTML(member.tagName) : undefined
  }

  private packageConversion(pkg: WebWriterPackage, member: PackageMember | undefined) {
    if(this.widgetConversion && member?.kind === "widget" && !this.busyPackageNames.includes(pkg.name)
      && this.installedPackages.some(candidate => candidate.name === pkg.name)) return this.widgetConversionAction(member.tagName)
  }

  private packageInsertionDisabled(member: PackageMember | undefined) {
    return !!member && this.unavailableInsertions.has(member.kind === "widget" ? `widget:${member.tagName}` : packageMemberAction(member))
  }

  private packageMemberButtons(pkg: WebWriterPackage, members: PackageMember[]): RibbonMenuButton[] {
    const primary = members[0]
    const locale = this.interfaceLanguage
    const categoryOf = (member: PackageMember) => packageMemberCategory(member, locale)
    const menuMembers = members.some(categoryOf)
      ? [...pkg.members, ...members.filter(isCompatibleSnippet)]
        .filter(member => member.insertable && (member !== primary || categoryOf(member)))
      : members.slice(1)
    const memberButton = (member: PackageMember): RibbonMenuButton => {
      const conversion = this.packageConversion(pkg, member)
      return {
        label: packageDisplayText(pkg, "label", locale, member),
        literalLabel: true,
        action: conversion ?? packageMemberAction(member),
        insertionDisabled: !conversion && this.packageInsertionDisabled(member),
        dragHTML: this.packageDragHTML(pkg, member),
        icon: "Packages",
        iconUrl: packageMemberIcon(pkg, member),
      }
    }
    return groupInsertablesByCategory(menuMembers, member => packageMemberCategory(member, "en") ?? categoryOf(member)).map(entry => "item" in entry
      ? memberButton(entry.item)
      : {
        label: categoryOf(entry.items[0]) ?? entry.category,
        literalLabel: true,
        action: `package-category:${entry.category}`,
        icon: "Packages",
        iconUrl: packageMemberIcon(pkg, entry.items[0]),
        menuOnly: true,
        submenu: entry.items.map(memberButton),
      })
  }

  private packageButton({pkg, members, match}: PackageSearchResult) {
    const installed = this.installedPackages.some(candidate => candidate.name === pkg.name)
    const busy = this.busyPackageNames.includes(pkg.name)
    const conversion = this.packageConversion(pkg, members[0])
    const matchAction = match ? packageMemberAction(match) : members[0] && isCompatibleSnippet(members[0]) ? packageMemberAction(members[0]) : undefined
    // Clicking an available package installs it. Dragging inserts the displayed member.
    return {
      installed, busy, conversion,
      insertionDisabled: installed && !busy && !conversion && this.packageInsertionDisabled(members[0]),
      label: packageDisplayText(pkg, "label", this.interfaceLanguage, match),
      iconUrl: pkg.iconUrl,
      action: conversion ?? (installed && !busy && matchAction ? matchAction : packageAction(pkg)),
      dragAction: conversion ? undefined : matchAction,
      dragHTML: this.packageDragHTML(pkg, members[0]),
      submenu: !installed || busy ? this.emptyPackageSubmenu : this.packageMemberButtons(pkg, members),
    }
  }

  private packageUpdate(pkg: WebWriterPackage) {
    if(this.isDeveloperPackage(pkg) || this.busyPackageNames.includes(pkg.name)) return
    const installed = this.installedPackages.find(candidate => candidate.name === pkg.name)
    const latest = this.packages.find(candidate => candidate.name === pkg.name)
    if(installed && latest && packageUpdateKind(installed.version, latest.version)) {
      return {action: packageUpdateAction(pkg), label: t("Update {name} to {version}", {name: packageDisplayText(pkg, "label", this.interfaceLanguage), version: latest.version})}
    }
  }

  private renderPackageButton(result: PackageSearchResult, slot = "") {
    const {pkg, members} = result
    const {installed, busy, conversion, insertionDisabled, label, iconUrl, action, dragAction, dragHTML, submenu} = this.packageButton(result)
    const management = this.packageManagementMode
    return html`
      <ribbon-button
        slot=${slot}
        variant="package"
        .literalLabel=${true}
        ?developer-package=${this.isDeveloperPackage(pkg)}
        label=${label}
        icon="Packages"
        icon-url=${iconUrl ?? ""}
        .action=${action}
        .dragAction=${dragAction}
        .dragHTML=${dragHTML}
        .submenu=${submenu}
        .corner=${management && installed ? "close" : ""}
        .cornerLabel=${t(installed ? "Remove {name}" : "Add {name}", {name: packageDisplayText(pkg, "label", this.interfaceLanguage)})}
        .cornerAction=${management && installed ? packageToggleAction(pkg) : ""}
        .packageUpdate=${management ? this.packageUpdate(pkg) : undefined}
        .details=${this.packageDetails(pkg)}
        ?active=${installed}
        ?management=${management}
        ?muted=${!installed}
        .loading=${busy}
        ?disabled=${!busy && !management && !members.length}
        .insertionDisabled=${insertionDisabled}
        ?keep-drawer-open=${!conversion && (management || !installed || busy)}
      ></ribbon-button>
    `
  }

  private handlePackageSearch = (event: Event) => {
    this.packageSearchQuery = (event as CustomEvent<{query?: string}>).detail?.query ?? ""
  }

  private handleRibbonIconHover = (event: CustomEvent<{hovered: boolean}>) => {
    this.dispatchEvent(new CustomEvent<{hovered: boolean}>("snippet-hover-change", {
      detail: event.detail,
      bubbles: true,
      composed: true,
    }))
  }

  private handlePackageDrawerState = (event: Event) => {
    const detail = (event as CustomEvent<{label?: string, open?: boolean}>).detail
    if(detail?.label !== "Packages" || !detail.open) return
    this.packageDrawerOpen = true
    const drawer = event.currentTarget as RibbonDrawer
    void drawer.updateComplete.then(() => {
      if(drawer.isConnected && drawer.hasAttribute("drawer-open")) {
        drawer.querySelector("package-search")?.focus({preventScroll: true})
      }
    })
  }

  private handlePackageDrawerClose = (event: Event) => {
    const detail = (event as CustomEvent<{label?: string}>).detail
    if(detail?.label === "Packages") this.packageDrawerOpen = false
  }

  private handleRibbonDrawerState = (event: Event) => {
    const detail = (event as CustomEvent<{open?: boolean}>).detail
    if(!detail?.open) return
    const source = event.composedPath().find(target => target instanceof RibbonDrawer)
    this.renderRoot.querySelectorAll<RibbonDrawer>("ribbon-drawer").forEach(drawer => {
      if(drawer !== source) drawer.closeDrawer()
    })
  }

  private handlePackageSearchFocus = () => {
    this.renderRoot.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')?.openDrawer(true)
  }

  private renderPackageDrawer() {
    const displayPackages = this.packageSearchResults
    const visibleCount = Math.max(0, this.packageVisibleCount - 1)
    const visiblePackages = displayPackages.slice(0, visibleCount)
    const overflowPackages = displayPackages.slice(visibleCount)
    const hasConversion = ({pkg, members}: PackageSearchResult) => members.some(member => this.packageConversion(pkg, member))
    return html`
      <ribbon-drawer
        label="Packages"
        icon="Packages"
        layout="packages"
        ?expandable=${overflowPackages.length > 0}
        ?conversion-overflow=${overflowPackages.some(hasConversion)}
        ?has-conversions=${displayPackages.some(hasConversion)}
        @ribbon-drawer-state-change=${this.handlePackageDrawerState}
        @ribbon-drawer-close-complete=${this.handlePackageDrawerClose}
      >
        <package-search
          .query=${this.packageSearchQuery}
          .loading=${this.packagesLoading || this.localPackagesLoading}
          .localLoading=${this.localPackagesLoading}
          .error=${this.localPackageError || this.packageError}
          @package-search-change=${this.handlePackageSearch}
          @package-search-focus=${this.handlePackageSearchFocus}
        ></package-search>
        ${this.renderUserSnippetButton()}
        ${visiblePackages.map(pkg => this.renderPackageButton(pkg))}
        ${overflowPackages.map(pkg => this.renderPackageButton(pkg, "more"))}
        ${!this.packagesLoading && !displayPackages.length ? html`<span class="package-status">${t("No packages")}</span>` : ""}
      </ribbon-drawer>
    `
  }

  private get userSnippetButtons(): RibbonMenuButton[] {
    return [{label: "Add snippet", action: "pin-snippet", icon: "Plus"}, ...this.userSnippets.map(snippet => ({
      label: snippet.label,
      literalLabel: true,
      action: `user-snippet:${snippet.id}`,
      insertionDisabled: this.unavailableInsertions.has(`user-snippet:${snippet.id}`),
      dragHTML: snippet.html,
      icon: "FileHorizontal",
      removeAction: `remove-user-snippet:${snippet.id}`,
      editingLabel: snippet.id === this.editingSnippetId,
    }))]
  }

  private get userSnippetGroups(): RibbonMenuGroup[] {
    return [{label: "Snippets", buttons: this.userSnippetButtons}, ...(!this.userSnippets.length ? [{
      label: "Empty snippets",
      content: html`<div class="snippet-empty-hint">${t("Select something and click to store it here as a snippet to use later")}</div>`,
      buttons: [],
    }] : [])]
  }

  private renderUserSnippetButton() {
    return html`
      <ribbon-button
        variant="package"
        label=${t("Snippets")}
        action="Snippets"
        icon="FileHorizontal"
        icon-action="pin-snippet"
        icon-action-label=${t("Add snippet")}
        hover-icon="Plus"
        dropdown-on-click
        dropdown-compact
        keep-drawer-open
        .submenu=${this.userSnippetButtons}
        .submenuGroups=${this.userSnippetGroups}
      ></ribbon-button>
    `
  }

  private setTableGridSize(rows: number, columns: number) {
    if(this.unavailableInsertions.has("element:table")) return
    this.tableGridRows = rows
    this.tableGridColumns = columns
    this.requestUpdate()
  }

  private insertTableSize(rows: number, columns: number) {
    if(this.unavailableInsertions.has("element:table")) return
    this.dismissCollapsedMenu()
    this.dispatchEvent(new CustomEvent("table-insert", {
      detail: {rows, columns},
      bubbles: true,
      composed: true,
    }))
  }

  private renderTableSizePicker() {
    const size = 10
    const disabled = this.unavailableInsertions.has("element:table")
    return html`
      <div
        class="table-size-picker"
        role="group"
        aria-label=${t("Table size")}
        @pointerleave=${() => this.setTableGridSize(2, 2)}
      >
        <span class="table-size-label">${this.tableGridColumns} × ${this.tableGridRows} ${t("table")}</span>
        <div class="table-size-grid">
          ${Array.from({length: size * size}, (_, index) => {
            const row = Math.floor(index / size) + 1
            const column = index % size + 1
            return html`
              <button
                class="table-size-cell"
                type="button"
                aria-label=${t("Insert {columns} by {rows} table", {columns: column, rows: row})}
                title=${`${column} × ${row}`}
                ?disabled=${disabled}
                ?data-selected=${!disabled && row <= this.tableGridRows && column <= this.tableGridColumns}
                @pointerenter=${() => this.setTableGridSize(row, column)}
                @focus=${() => this.setTableGridSize(row, column)}
                @click=${() => this.insertTableSize(row, column)}
              ></button>
            `
          })}
        </div>
      </div>
    `
  }

  private markElementConversion(button: RibbonMenuButton) {
    const item = typeof button === "string" ? {label: button} : button
    const action = item.action ?? item.label
    const mode = action.startsWith("media-capture:") ? action.slice("media-capture:".length) : null
    const tag = ribbonElementTag(item.label, action)
      ?? /^list-style:(ul|ol):/.exec(action)?.[1]
      ?? (action.startsWith("insert-math:") ? "math" : action.startsWith("insert-graphic-shape:") || action === "import-graphic" ? "svg" : null)
      ?? (action.startsWith("media-file:") ? action.slice("media-file:".length) : isMediaCaptureMode(mode) ? mediaCaptureModes[mode].media : null)
    const conversion = this.widgetConversionAction(ribbonElementTag(item.label, action) ?? undefined)
    return {...item, action: conversion ?? item.action,
      insertionDisabled: !conversion && !!tag && this.unavailableInsertions.has(`element:${tag}`)}
  }

  private markElementConversions(buttons: RibbonMenuButton[]): RibbonMenuButton[] {
    if(!this.widgetConversion && !this.unavailableInsertions.size) return buttons
    return buttons.map(button => {
      const item = this.markElementConversion(button)
      return item.submenu ? {...item, submenu: this.markElementConversions(item.submenu)} : item
    })
  }

  private renderInsertionDrawer(drawer: RibbonMenuGroup) {
    const buttonLabel = (button: RibbonMenuButton) => typeof button === "string" ? button : button.label
    const buttonByLabel = (label: string) => {
      const button = drawer.buttons.find(candidate => buttonLabel(candidate) === label)
      if(!button) throw new TypeError(`Missing insertion button ${label}`)
      return button
    }
    const groupedButton = (label: string, icon: string, labels: string[]) => {
      const submenu = labels.map(buttonByLabel)
      const representative = submenu[0]
      return {
        label,
        icon,
        action: typeof representative === "string" ? representative : representative.action ?? representative.label,
        submenu,
      }
    }
    const sourceButtons = (type: MediaType) => [
      {label: "Select file", action: `media-file:${type}`, icon: "Select file"},
      ...mediaCaptureOptions(type).map(option => ({
        label: option.label,
        action: `media-capture:${option.mode}`,
        icon: option.label,
      })),
      mediaSearchButton(type),
    ]
    const compactButtons: RibbonMenuButton[] = [
      groupedButton("Text", "Text", ["Paragraph", "Heading", "List"]),
      {
        ...groupedButton("Media", "Image", ["Image", "Audio", "Video", "Graphic", "Website"]),
        submenu: ["Image", "Audio", "Video", "Graphic", "Website"].map(label => {
          const button = buttonByLabel(label)
          const type = insertionMenuItems.find(candidate => candidate.name === label)?.tag
          return type === "picture" || type === "audio" || type === "video"
            ? {...(typeof button === "string" ? {label: button} : button), submenu: sourceButtons(type)}
            : button
        }),
      },
      buttonByLabel("Table"),
      buttonByLabel("Details"),
    ]
    const renderButton = (button: RibbonMenuButton, slot = "") => {
      const item = typeof button === "string" ? {label: button} : button
      const insertion = insertionMenuItems.find(candidate => candidate.name === item.label)
      const type = insertion?.tag === "picture" || insertion?.tag === "audio" || insertion?.tag === "video" || insertion?.tag === "iframe"
        ? insertion.tag as MediaType
        : null
      const submenu = item.label === "List"
        ? listInsertionOptions
        : item.label === "Enumeration"
          ? orderedListStyles
          : item.submenu ?? []
      const sourceSubmenu = type === "picture" || type === "audio" || type === "video"
        ? sourceButtons(type)
        : []
      const active = type
        ? this.mediaSelectionMatches(type)
        : item.label === "List" && this.listType !== null
      const tableDropdown = item.label === "Table" ? this.renderTableSizePicker() : null
      const {action = item.label, insertionDisabled} = this.markElementConversion(button)
      return html`
        <ribbon-button
          slot=${slot}
          variant="insertion"
          label=${item.label}
          .action=${action}
          .insertionDisabled=${insertionDisabled ?? false}
          shortcut=${this.commandShortcut(action)}
          .icon=${item.icon ?? item.label}
          .submenu=${this.markElementConversions(type ? sourceSubmenu : tableDropdown ? [] : submenu)}
          .dropdown=${tableDropdown}
          ?toggle=${item.label === "List"}
          ?active=${active}
        ></ribbon-button>
      `
    }
    return html`
      <ribbon-drawer
        label=${drawer.label}
        icon="Paragraph"
        layout="elements"
      >
        ${drawer.buttons.map(button => renderButton(button))}
        ${compactButtons.map(button => renderButton(button, "compact"))}
      </ribbon-drawer>
    `
  }

  private handleFileNameInput(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    this.dispatchEvent(new CustomEvent<{value: string}>("file-name-change", {
      detail: {value: input.value},
      bubbles: true,
      composed: true,
    }))
  }

  private fileButtonsForStorage(buttons: RibbonMenuButton[]) {
    if(this.embedded) return embeddedFileButtons(buttons)
    return buttons.map(button => {
      if(typeof button === "string") return button
      if(button.label === "New" && this.widgetLayouts.length) return {...button, submenu: [
        {label: "Document", action: "new:document", icon: "Document"},
        ...this.widgetLayouts.map(layout => ({label: layout.label, literalLabel: true, action: `new:${layoutKey(layout)}`,
          iconUrl: layout.member.iconUrl, icon: "Packages"})),
      ]}
      return this.settings.activeCloudServiceId && ["Save", "Save as"].includes(button.label) ? {...button, submenu: []} : button
    })
  }

  private renderFileDrawer(drawer: RibbonMenuGroup) {
    const activeService = this.settings.cloudServices.find(service => service.id === this.settings.activeCloudServiceId)
    const selectedStorageLocation = {icon: activeService ? "Cloud" : "Local",
      label: activeService?.type === "edumix" ? "edumix.eu" : activeService?.url ?? "Local"}
    return html`
      <ribbon-drawer label="File" icon="Save" layout="file">
        <div class="file-name-row">
          <span class="file-name-field">
            <input
              class="file-name"
              aria-label=${t("File name")}
              placeholder=${t("Unnamed File")}
              ?readonly=${this.embedded}
              .value=${this.fileName}
              @input=${this.handleFileNameInput}
            />
          </span>
          ${this.embedded ? nothing : html`<span class="storage-location">
            <span class="storage-location-icon" aria-hidden="true">${ribbonIcon(selectedStorageLocation.icon)}</span>
            <span>${activeService ? selectedStorageLocation.label : t("Local")}</span>
          </span>`}
        </div>
        ${this.fileButtonsForStorage(drawer.buttons).map(button => {
          const item = typeof button === "string" ? {label: button} : button
          return html`
            <ribbon-button
              class="file-action"
              label=${item.label}
              .action=${item.action ?? item.label}
              .submenu=${item.label === "Open" ? this.recentDocumentButtons : item.submenu ?? []}
              shortcut=${this.commandShortcut(item.action ?? item.label)}
            ></ribbon-button>
          `
        })}
      </ribbon-drawer>
    `
  }

  private get recentDocumentButtons(): RibbonMenuButton[] {
    return this.recentDocuments.length ? this.recentDocuments.slice(0, 10).map(document => ({
      label: document.title, literalLabel: true, action: `recent-document:${encodeURIComponent(document.id)}`, icon: "Document",
    })) : [{label: "No recently opened documents", disabled: true}]
  }

  private handleSettingsChange(event: CustomEvent<AppSettings>) {
    event.stopPropagation()
    this.settings = {
      ...event.detail,
      shortcuts: {...event.detail.shortcuts},
    }
    persistAppSettings(this.settings)
    this.dispatchEvent(new CustomEvent<AppSettings>("app-settings-change", {
      detail: this.settings,
      bubbles: true,
      composed: true,
    }))
  }

  private async showRibbonDialog(name: "settings") {
    this.dismissCollapsedMenu()
    this.closeAIChat()
    this.documentDialog = name
    await this.updateComplete
    if(this.isConnected && this.documentDialog === name) {
      const dialog = this.renderRoot.querySelector<HTMLDialogElement>(`#${name}-dialog`)
      if(dialog && !dialog.open) dialog.showModal()
    }
  }

  async confirmLinkSharing(): Promise<boolean> {
    return this.confirmWithDialog("link-sharing-dialog")
  }

  closeLrsDialog() {
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>("#lrs-dialog")
    dialog?.querySelector<HTMLFormElement>("form")?.reset()
    if(dialog?.open) dialog.close()
  }

  async confirmLiveSessionStop(): Promise<boolean> {
    return this.confirmWithDialog("live-session-stop-dialog")
  }

  async confirmLargeAttachments(files: Array<{name: string, size: number}>): Promise<boolean> {
    if(this.confirmation) return false
    this.largeAttachmentFiles = files
    this.requestUpdate()
    return this.confirmWithDialog("large-attachment-dialog")
  }

  async confirmPackageChanges(changes: Array<{name: string, from: string, to: string}>): Promise<boolean> {
    if(this.confirmation) return false
    this.packageMajorChanges = changes
    this.requestUpdate()
    return this.confirmWithDialog("package-major-change-dialog")
  }

  async confirmOpenWithoutWidgets(warnings: string[]): Promise<boolean> {
    if(this.confirmation) return false
    this.unsupportedWidgetPackageWarnings = warnings
    this.requestUpdate()
    return this.confirmWithDialog("unsupported-widget-packages-dialog")
  }

  private async confirmWithDialog(dialogId: string): Promise<boolean> {
    if(!this.isConnected || this.confirmation) return false
    let settle!: (confirmed: boolean) => void
    const result = new Promise<boolean>(resolve => { settle = resolve })
    this.confirmation = {dialogId, resolve: settle}
    this.dismissMenus()
    this.closeAIChat()
    await this.updateComplete
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>(`#${dialogId}`)
    if(!this.isConnected || !dialog) this.finishConfirmation(dialogId, false)
    else if(this.confirmation?.dialogId === dialogId && !dialog.open) dialog.showModal()
    return result
  }

  private finishConfirmation(dialogId: string | undefined, confirmed: boolean) {
    if(!dialogId || this.confirmation?.dialogId !== dialogId) return
    const resolve = this.confirmation.resolve
    this.confirmation = undefined
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>(`#${dialogId}`)
    if(dialog?.open) dialog.close()
    resolve(confirmed)
  }

  private collapsedEditingMenuGroups(): RibbonMenuGroup[] {
    const mark = (name: Parameters<typeof this.markOption>[0]): RibbonMenuButton => {
      const option = this.markOption(name)
      return {label: option.label, icon: option.icon, action: `mark:${name}`, disabled: this.markDisabled(name)}
    }
    const format: RibbonMenuGroup[] = [
      {label: "Font", content: html`
        ${this.renderStyleMarkPicker("font-family", true)}
        ${this.renderStyleMarkPicker("font-size", true)}
      `, buttons: [this.markFormattingButton("increaseFontSize"), this.markFormattingButton("decreaseFontSize"), this.markFormattingButton("removeMarks")]},
      {label: "Basic formatting", content: html`
        ${this.renderStyleMarkPicker("color", true)}
        ${this.renderStyleMarkPicker("background-color", true)}
      `, buttons: primaryDrawerMarkNames.map(mark)},
      {label: "More formatting", buttons: [
        {label: "More formatting", icon: "MoreVertical", menuOnly: true, selected: this.moreMarksActive,
          disabled: this.moreMarksDisabled,
          submenuGroups: [{label: "More formatting", content: this.renderMoreMarksDropdown(), buttons: []}]},
        {label: "Link", action: "mark:a", icon: "MarkLink", selected: this.activeLinkKind === "link",
          disabled: this.widgetMarks ? this.markDisabled("a") : !this.canMark || this.math?.active,
          submenuGroups: this.widgetMarks ? undefined : [{label: "Link", content: this.renderLinkDropdown(), buttons: []}]},
      ]},
    ]
    const insert = [...menuGroups.Start.find(group => group.label === "Elements")!.buttons, {label: "Formula", icon: "Formula", submenu: insertMathStructureButtons}].map((button): RibbonMenuButton => {
      const item = typeof button === "string" ? {label: button} : button
      if(item.label === "Table") return {...item, submenuGroups: [{label: "Table size", content: this.renderTableSizePicker(), buttons: []}]}
      const type = insertionMenuItems.find(candidate => candidate.name === item.label)?.tag
      if(type === "picture" || type === "audio" || type === "video") return {...item, submenu: [
        {label: "Select file", action: `media-file:${type}`, icon: "Select file"},
        ...mediaCaptureOptions(type).map(option => ({label: option.label, action: `media-capture:${option.mode}`, icon: option.label})),
        mediaSearchButton(type),
      ]}
      return item
    })
    const packages: RibbonMenuButton[] = [{
      label: "Snippets",
      menuOnly: true,
      iconAction: "pin-snippet",
      iconActionLabel: "Add snippet",
      icon: "FileHorizontal",
      hoverIcon: "Plus",
      submenu: this.userSnippetButtons,
      submenuGroups: this.userSnippetGroups,
    }]
    const results = this.packageSearchResults
    packages.push(...results.map((result): RibbonMenuButton => {
      const {pkg} = result
      const {installed, label, iconUrl, action, dragAction, dragHTML, submenu, insertionDisabled} = this.packageButton(result)
      return {
        label, literalLabel: true, italic: this.isDeveloperPackage(pkg), icon: "Packages", iconUrl,
        action, dragAction, dragHTML, submenu, insertionDisabled,
        removeAction: installed ? packageToggleAction(pkg) : undefined,
        removeLabel: t("Remove {name}", {name: packageDisplayText(pkg, "label", this.interfaceLanguage)}),
        packageUpdate: this.packageUpdate(pkg),
      }
    }))
    return [{label: "Editing", buttons: [
      {label: "Format", icon: "MarkBold", menuOnly: true, submenuGroups: format},
      {label: "Insert", icon: "Paragraph", menuOnly: true, hoverSubmenus: true, submenu: this.markElementConversions(insert)},
      ...this.widgetConversionGroups.map(({label, icon, buttons}) => ({label, icon, menuOnly: true, submenu: buttons})),
      {label: "Packages", icon: "Packages", menuOnly: true, hoverSubmenus: true, submenuGroups: [{label: "Packages", buttons: packages,
        content: !this.packagesLoading && !results.length ? html`<span>${t("No packages")}</span>` : undefined}],
        submenuHeader: html`<package-search .query=${this.packageSearchQuery} .loading=${this.packagesLoading || this.localPackagesLoading} .localLoading=${this.localPackagesLoading}
          .error=${this.localPackageError || this.packageError} @package-search-change=${this.handlePackageSearch}></package-search>`},
    ]}]
  }

  private handleFileMenuAction = (event: CustomEvent<{label: string, keepDrawerOpen?: boolean}>) => {
    if(this.liveSessionActive) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if(event.detail.label !== "pin-snippet" && !event.detail.keepDrawerOpen) this.menuOpen = false
    if(event.detail.label === "toggle-breadcrumb") {
      event.stopPropagation()
      this.breadcrumbVisible = !this.breadcrumbVisible
      this.dispatchEvent(new CustomEvent("breadcrumb-visibility-change", {
        detail: {visible: this.breadcrumbVisible}, bubbles: true, composed: true,
      }))
    }
    if(event.detail.label === "Settings") {
      event.stopPropagation()
      void this.showRibbonDialog("settings")
    }
    if(event.detail.label === "about-webwriter") {
      event.stopPropagation()
      // WebWriter's site, also from a page that embeds the editor.
      window.open(new URL(import.meta.env.BASE_URL, import.meta.url).href, "_blank", "noopener,noreferrer")
    }
  }

  private handleSettingsTabKeydown = (event: KeyboardEvent) => {
    const tabs = ["Editor", "AI", "Cloud", "Commands"] as const
    const index = tabs.indexOf(this.settingsTab)
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
      : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
      : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1
    if(next < 0) return
    event.preventDefault()
    this.settingsTab = tabs[next]
    void this.updateComplete.then(() => this.renderRoot.querySelector<HTMLButtonElement>(`#settings-tab-${this.settingsTab.toLowerCase()}`)?.focus())
  }

  private renderRecoveryNotice() {
    const record = this.recoveredReplay
    if(!this.previewActive || !this.expanded || !record) return nothing
    return html`
        <aside class="recovery-popover" popover="manual" role="status" aria-label=${t("Recovered session recording")}
          @keydown=${(event: KeyboardEvent) => {
            if(event.key === "Escape" && !this.recoveryBusy) {
              event.preventDefault(); event.stopPropagation()
              this.dispatchEvent(new CustomEvent("discard-recovered-replay", {detail: {id: record.id}, bubbles: true, composed: true}))
            }
          }}>
          <div class="recovery-popover-header"><strong>${t("Recovered recording")}</strong>
            <button class="recovery-close" type="button" aria-label=${t("Close notification and delete recovered recording")} title=${t("Delete recovered recording")}
              ?disabled=${this.recoveryBusy}
              @click=${() => this.dispatchEvent(new CustomEvent("discard-recovered-replay", {detail: {id: record.id}, bubbles: true, composed: true}))}>×</button>
          </div>
          <p>${record.title || t("Untitled session")} · ${new Date(record.startedAt).toLocaleString()}
            ${this.recoveredReplayCount > 1 ? ` · ${this.recoveredReplayCount - 1} more available` : ""}<br>
            ${this.restoredRecoveryId === record.id ? t("Recording restored. ") : ""}${t("Closing deletes this recording from this device.")}</p>
          <button class="recovery-restore" type="button"
            ?disabled=${this.recoveryBusy || this.restoredRecoveryId === record.id || this.liveSessionActive && !this.replayActive || record.locked}
            title=${this.liveSessionActive && !this.replayActive ? t("Stop the live session to restore a recording") : record.locked ? t("This session is still active") : t("Restore recording")}
            @click=${() => this.dispatchEvent(new CustomEvent("restore-recovered-replay", {detail: {id: record.id}, bubbles: true, composed: true}))}>
            ${this.recoveryBusy ? t("Working…") : this.restoredRecoveryId === record.id ? t("Restored") : t("Restore")}
          </button>
        </aside>`
  }

  private renderConfirmationDialog({id, labelBase = id, title, closeLabel, description, confirmLabel, items, listFirst}: {
    id: string, labelBase?: string, title: string, closeLabel: string, description: string, confirmLabel: string,
    items?: string[], listFirst?: boolean,
  }) {
    const cancel = () => this.finishConfirmation(id, false)
    const detail = html`<p id=${`${labelBase}-description`}>${description}</p>`
    const list = items ? html`<ul class="confirmation-list">${items.map(item => html`<li>${item}</li>`)}</ul>` : nothing
    return html`<dialog id=${id} class="document-dialog confirmation-dialog" aria-labelledby=${`${labelBase}-title`}
      aria-describedby=${`${labelBase}-description`}
      @cancel=${(event: Event) => { event.preventDefault(); cancel() }}
      @close=${(event: Event) => { if(!(event.currentTarget as HTMLDialogElement).open) cancel() }}>
      <header><h2 id=${`${labelBase}-title`}>${title}</h2>
        <button class="dialog-close" type="button" aria-label=${closeLabel} @click=${cancel}>${ribbonIcon("Reject")}</button>
      </header>
      ${listFirst ? [list, detail] : [detail, list]}
      <footer>
        <button type="button" autofocus @click=${cancel}>${t("Cancel")}</button>
        <button class="primary" type="button" @click=${() => this.finishConfirmation(id, true)}>${confirmLabel}</button>
      </footer>
    </dialog>`
  }

  private renderDocumentDialogs() {
    return html`
      ${this.renderRecoveryNotice()}
      <dialog id="lrs-dialog" class="document-dialog confirmation-dialog" aria-labelledby="lrs-dialog-title"
        @close=${(event: Event) => (event.currentTarget as HTMLDialogElement).querySelector<HTMLFormElement>("form")?.reset()}>
        <header><h2 id="lrs-dialog-title">${t("Connect analytics store")}</h2>
          <button class="dialog-close" type="button" aria-label=${t("Close analytics store")} @click=${() => this.renderRoot.querySelector<HTMLDialogElement>("#lrs-dialog")?.close()}>${ribbonIcon("Reject")}</button>
        </header>
        ${this.replayActive && this.replayLrsStatus ? html`
          <p role="status">${this.replayLrsStatus.message || (this.replayLrsStatus.state === "done"
            ? `Delivery complete: ${this.replayLrsStatus.confirmed} statements confirmed.`
            : `Sending replay: at least ${this.replayLrsStatus.confirmed} statements confirmed.`)}
            ${this.replayLrsStatus.message && this.replayLrsStatus.confirmed ? `At least ${this.replayLrsStatus.confirmed} statements confirmed.` : ""}</p>
          <footer><button type="button" @click=${() => this.renderRoot.querySelector<HTMLDialogElement>("#lrs-dialog")?.close()}>${t("Close")}</button>
            ${["sending", "retrying"].includes(this.replayLrsStatus.state) ? html`<button type="button"
              @click=${() => this.dispatchEvent(new CustomEvent("stop-replay-lrs", {bubbles: true, composed: true}))}>${t("Stop delivery")}</button>`
              : html`<button type="button" @click=${() => this.dispatchEvent(new CustomEvent("reset-replay-lrs", {bubbles: true, composed: true}))}>${t("Send again")}</button>`}
          </footer>
        ` : this.lrsStatus && !this.replayActive ? html`
          <p role="status">${this.lrsStatus.message || (this.lrsStatus.state === "sending" ? "Sending activity to the LRS." : "Live delivery is active.")}
            ${this.lrsStatus.queued ? `${this.lrsStatus.queued} events awaiting confirmation.` : ""}</p>
          <footer>
            <button type="button" @click=${() => this.renderRoot.querySelector<HTMLDialogElement>("#lrs-dialog")?.close()}>${t("Close")}</button>
            ${this.lrsStatus.canRetry ? html`<button type="button" @click=${() => this.dispatchEvent(new CustomEvent("retry-live-lrs", {bubbles: true, composed: true}))}>${t("Retry")}</button>` : nothing}
            <button type="button" @click=${() => {this.dispatchEvent(new CustomEvent("stop-live-lrs", {bubbles: true, composed: true})); this.renderRoot.querySelector<HTMLDialogElement>("#lrs-dialog")?.close()}}>${t("Stop delivery")}</button>
          </footer>
        ` : html`
          <p>${this.replayActive ? t("Send all recorded session activity directly to this LRS. Resending uses the same statement IDs.")
            : t("Send future session activity directly to this LRS. Earlier activity stays in the replay.")}
            ${t("Statements include pseudonymous participant IDs and any custom widget event data. Credentials are kept in memory only.")}</p>
          <form class="lrs-form" @submit=${(event: Event) => {
            event.preventDefault()
            const form = event.currentTarget as HTMLFormElement, data = new FormData(form)
            const accepted = this.dispatchEvent(new CustomEvent(this.replayActive ? "start-replay-lrs" : "start-live-lrs", {bubbles: true, composed: true, cancelable: true,
              detail: {endpoint: normalizeURLInput(String(data.get("endpoint") ?? "")), username: String(data.get("username") ?? ""), password: String(data.get("password") ?? "")}}))
            if(accepted) { form.reset(); if(!this.replayActive) this.renderRoot.querySelector<HTMLDialogElement>("#lrs-dialog")?.close() }
          }}>
            <label>${t("LRS base URL")}<input name="endpoint" inputmode="url" required placeholder="https://lrs.example/xapi/" autocomplete="off"></label>
            <label>${t("Key")}<input name="username" required autocomplete="off"></label>
            <label>${t("Secret")}<input name="password" type="password" required autocomplete="off"></label>
            ${this.lrsError ? html`<p class="lrs-error" role="alert">${this.lrsError}</p>` : nothing}
            <footer><button type="button" @click=${() => this.renderRoot.querySelector<HTMLDialogElement>("#lrs-dialog")?.close()}>${t("Cancel")}</button>
              <button class="primary" type="submit">${t("Start delivery")}</button></footer>
          </form>
        `}
      </dialog>
      ${this.renderConfirmationDialog({id: "link-sharing-dialog", title: "Enable link sharing?",
        closeLabel: "Close link sharing confirmation", confirmLabel: "Move and enable sharing",
        description: "Link sharing requires a document saved on the server. Move this document to the server and enable sharing?"})}
      ${this.renderConfirmationDialog({id: "live-session-stop-dialog", title: "Stop live session?",
        closeLabel: "Close live session confirmation", confirmLabel: "Stop session",
        description: "Stopping the live session disconnects all learners and ends the session."})}
      ${this.renderConfirmationDialog({id: "large-attachment-dialog", labelBase: "large-attachment", title: "Attach large files?",
        closeLabel: "Close attachment confirmation", confirmLabel: "Attach files",
        description: "These files exceed 5 MB. Their contents will be embedded in the document and increase the size of saved HTML.",
        items: this.largeAttachmentFiles.map(file => `${file.name} (${file.size.toLocaleString()} bytes)`)})}
      ${this.renderConfirmationDialog({id: "package-major-change-dialog", labelBase: "package-major-change", title: "Change widget versions?",
        closeLabel: "Close widget version confirmation", confirmLabel: "Install versions",
        description: "These widgets will switch to a different major version. Existing widgets may behave differently.",
        items: this.packageMajorChanges.map(({name, from, to}) => `${name} (${from} → ${to})`)})}
      ${this.renderConfirmationDialog({id: "unsupported-widget-packages-dialog", labelBase: "unsupported-widget-packages",
        title: "Open without unsupported widgets?", closeLabel: "Close widget package warning", confirmLabel: "Open anyway",
        description: "Open anyway keeps the content inside unsupported widgets and removes the widgets and their saved data.",
        items: this.unsupportedWidgetPackageWarnings, listFirst: true})}
      <dialog id="settings-dialog" class="document-dialog" aria-labelledby="settings-dialog-title"
        @cancel=${(event: Event) => { event.preventDefault(); (event.currentTarget as HTMLDialogElement).close() }}
        @close=${() => { this.documentDialog = null }}>
        ${this.documentDialog === "settings" ? html`
        <nav class="settings-dialog-nav" aria-label=${t("Settings")}>
          <div class="settings-dialog-heading">
            <h2 id="settings-dialog-title">${t("Settings")}</h2>
            <div class="settings-tabs" role="tablist" aria-label=${t("Settings categories")}>
              ${(["Editor", "AI", "Cloud", "Commands"] as const).map(tab => html`<button type="button" role="tab"
                id=${`settings-tab-${tab.toLowerCase()}`} aria-selected=${this.settingsTab === tab}
                aria-controls="settings-content" tabindex=${this.settingsTab === tab ? "0" : "-1"}
                @click=${() => { this.settingsTab = tab }} @keydown=${this.handleSettingsTabKeydown}>${t(tab)}</button>`)}
            </div>
          </div>
          <form method="dialog">
            <div class="settings-version-info">
              <span class="settings-version">WebWriter ${version}</span>
              <button class="licenses-link" type="button" aria-haspopup="dialog"
                @click=${() => this.renderRoot.querySelector<SettingsPanel>("settings-panel")?.showLicenses()}>${t("View licenses")}</button>
            </div>
            <button
              class="reset-settings-button"
              type="button"
              @click=${() => this.renderRoot.querySelector<SettingsPanel>("settings-panel")?.resetSettings()}
            >${t("Reset")}</button>
            <button class="settings-close-button" aria-label=${t("Close settings")} title=${t("Close settings")}>
              ${ribbonIcon("Reject")}
            </button>
          </form>
        </nav>
        <main id="settings-content" class="settings-dialog-main">
          <settings-panel
            .widgetLayouts=${this.widgetLayouts}
            .settings=${this.settings}
            .tab=${this.settingsTab}
            @settings-change=${this.handleSettingsChange}
          ><ai-settings-dialog slot="ai" embedded .store=${this.aiProviderStore}
            .open=${this.settingsTab === "AI"}></ai-settings-dialog></settings-panel>
        </main>
        ` : ""}
      </dialog>
    `
  }

  private renderSharingDropdown(link: string, sessionShare = false) {
    return html`
      <div class="sharing-dropdown" role="group" aria-label=${t("Collaboration")}>
        ${sessionShare ? nothing : html`
          <button class="sharing-toggle" type="button" role="switch" aria-label=${t("Invite to edit or review")}
              aria-checked=${this.linkSharingEnabled} ?disabled=${this.linkSharingBusy}
              @click=${() => this.dispatchEvent(new CustomEvent("link-sharing-change", {
                detail: {enabled: !this.linkSharingEnabled}, bubbles: true, composed: true,
              }))}>
            <span class="sharing-invite-icon" aria-hidden="true">${ribbonIcon("UserEdit")}</span>
            <strong>${t("Invite to edit or review")}</strong>
            <span class="sharing-switch" aria-hidden="true" ?data-checked=${this.linkSharingEnabled}></span>
          </button>`}
        ${link && (sessionShare || this.linkSharingEnabled) ? html`<label class="sharing-link-field">
          <span class="sharing-link-label">${t("Editing link")}</span>
          <span class="sharing-link-input-row">
            <input class="sharing-link-input" aria-label=${t("Sharing link")} readonly .value=${link}
              @click=${(event: Event) => (event.currentTarget as HTMLInputElement).select()} />
            <button class="sharing-link-copy" type="button" aria-label=${t("Copy link")}
              title=${t(this.sharingCopyLinkSuccess ? "Copied link" : "Copy link")}
              @click=${() => void this.copySharingLinkAndShowFeedback(link)}>${ribbonIcon("Copy")}</button>
          </span>
        </label>` : nothing}
        ${this.collaborationError ? html`<p role="alert">${this.collaborationError}</p>` : nothing}
        ${this.collaborationStatus === "disconnected" ? nothing : html`<p class="collaboration-status" role="status">${t(this.collaborationStatus === "connected" ? "Connected" : "Connecting…")}</p>`}
        <ul class="collaboration-authors" aria-label=${t("Connected authors")}>
          ${this.presenceUsers.map(user => html`<li>
            <span class="presence-user" style=${styleMap({"--presence-color": safeCssColor(user.color)})}>${user.initials}</span>
            <span><strong>${user.name}</strong>${user.connectionStatus === "disconnected" ? nothing : html`<span class="author-status">${t("Connected")}</span>`}
              <span class="author-change">${user.lastChange ? `Last change: ${new Date(user.lastChange).toLocaleString()}` : t("No changes yet")}</span></span>
          </li>`)}
        </ul>
        ${!this.presenceUsers.length ? html`<p class="collaboration-empty">${t("No other authors connected")}</p>` : nothing}
        ${sessionShare ? nothing : html`
          <p class="sharing-reader-hint">
            <button class="sharing-preview-button" type="button" aria-label=${t("Share with readers")} title=${t("Open preview")}
              ?disabled=${Boolean(this.pendingAIEdit) || this.historyState.preview !== null}
              @click=${() => {
                this.renderRoot.querySelector<RibbonButton>(".file-share-action")?.closeSubmenu()
                if(!this.previewActive) this.handleTopButtonClick("Preview")
              }}><span>${t("Share with readers")}</span><span class="sharing-preview-icon" aria-hidden="true">${ribbonIcon("Preview")}</span></button>
          </p>`}
      </div>
    `
  }

  private async copySharingLink(link: string): Promise<boolean> {
    try {
      if(navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link)
        return true
      }

      const input = document.createElement("textarea")
      input.value = link
      input.setAttribute("readonly", "")
      input.style.position = "fixed"
      input.style.opacity = "0"
      document.body.append(input)
      input.select()
      document.execCommand("copy")
      input.remove()
      return true
    }
    catch {
      // Clipboard access can be denied by the browser or document context.
      return false
    }
  }

  private async copySharingLinkAndShowFeedback(link: string) {
    this.sharingCopyLinkActive = true
    this.sharingCopyLinkSuccess = false
    if(this.sharingCopyLinkActiveTimer !== undefined) clearTimeout(this.sharingCopyLinkActiveTimer)
    if(this.sharingCopyLinkSuccessTimer !== undefined) clearTimeout(this.sharingCopyLinkSuccessTimer)
    this.requestUpdate()
    const copied = await this.copySharingLink(link)
    this.sharingCopyLinkActive = false
    this.sharingCopyLinkSuccess = copied
    this.requestUpdate()
    this.sharingCopyLinkActiveTimer = setTimeout(() => {
      this.sharingCopyLinkActive = false
      this.requestUpdate()
    }, 140)
    if(copied) {
      this.sharingCopyLinkSuccessTimer = setTimeout(() => {
        this.sharingCopyLinkSuccess = false
        this.requestUpdate()
      }, 900)
    }
  }

  private renderReaderLinkField(link: string, slot = "") {
    return html`<label class="sharing-link-field" slot=${slot} ?data-cloud-disabled=${this.cloudDisabledReason}
      title=${this.cloudDisabledReason || nothing}>
      <span class="sharing-link-input-row">
        <input class="sharing-link-input" aria-label=${t("Reader sharing link")} readonly .value=${link}
          ?disabled=${!link || this.cloudDisabledReason}
          placeholder=${t("Sharing link")}
          @click=${(event: Event) => (event.currentTarget as HTMLInputElement).select()} />
        <button class=${`sharing-link-copy${this.sharingCopyLinkSuccess ? " is-success" : ""}`}
          type="button" aria-label=${t("Copy reader link")} ?disabled=${!link || this.cloudDisabledReason}
          title=${this.sharingCopyLinkSuccess ? t("Copied link") : t("Copy link")}
          @click=${() => void this.copyReaderSharing(link)}>${ribbonIcon("Copy")}</button>
      </span>
    </label>`
  }

  private async readerSharingClipboardData(link: string) {
    const button = this.renderRoot.querySelector<RibbonButton>(".session-share")
    if(!button) throw new Error("Sharing controls unavailable")
    const blob = await this.sharingQRCodeBlob()
    if(!blob || !this.isConnected || !this.liveSessionActive || this.liveSessionLink !== link) throw new Error("Sharing link changed")
    const imageURL = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    const content = document.createElement("div")
    const anchor = document.createElement("a")
    anchor.href = link
    anchor.textContent = link
    const image = document.createElement("img")
    image.src = imageURL
    image.alt = "QR code"
    content.append(anchor, document.createElement("br"), image)
    return {
      "text/html": new Blob([content.innerHTML], {type: "text/html"}),
      "image/png": blob,
      "text/plain": new Blob([link], {type: "text/plain"}),
    }
  }

  private async copyReaderSharing(link: string) {
    const button = this.renderRoot.querySelector<RibbonButton>(".session-share")
    try {
      if(!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
        throw new Error("Clipboard unavailable")
      }
      const data = this.readerSharingClipboardData(link)
      // Start the clipboard write during the click; promised formats preserve
      // browser user activation while the QR image is generated.
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": data.then(value => value["text/html"]),
        "image/png": data.then(value => value["image/png"]),
        "text/plain": data.then(value => value["text/plain"]),
      })])
      if(button?.isConnected) button.showNotification("Link and QR code copied!", 2800)
    }
    catch {
      if(button?.isConnected) button.showNotification("Could not copy link and QR code", 2800)
    }
  }

  private async sharingQRCodeBlob() {
    const button = this.renderRoot.querySelector<RibbonButton>(".session-share")
    await button?.updateComplete
    const qrCode = button?.shadowRoot?.querySelector<QRCodeElement>("webwriter-qr-code")
    if(!qrCode) return null
    await qrCode.updateComplete
    return qrCode.toBlob()
  }

  private async copySharingQRCode() {
    const button = this.renderRoot.querySelector<RibbonButton>(".session-share")
    try {
      const blob = await this.sharingQRCodeBlob()
      if(!blob || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("Clipboard unavailable")
      await navigator.clipboard.write([new ClipboardItem({[blob.type || "image/png"]: blob})])
      button?.showNotification("Copied QR code")
    }
    catch {
      button?.showNotification("Could not copy QR code")
    }
  }

  private async downloadSharingQRCode() {
    const button = this.renderRoot.querySelector<RibbonButton>(".session-share")
    try {
      const blob = await this.sharingQRCodeBlob()
      if(!blob) throw new Error("QR export unavailable")
      const url = URL.createObjectURL(blob)
      try {
        const link = document.createElement("a")
        link.href = url
        link.download = "webwriter-qr-code.png"
        link.click()
      }
      finally { URL.revokeObjectURL(url) }
    }
    catch {
      button?.showNotification("Could not download QR code")
    }
  }

  private renderSharingButton() {
    const link = this.liveSessionActive ? this.liveSessionLink : ""
    return html`
      <ribbon-button class="session-share" label="QR" action="QR" icon="QR" compact icon-only variant="reader-sharing"
        dropdown-on-click
        .dropdown=${html`<div class="sharing-dropdown" role="group" aria-label=${t("Share")}>
          <div class="sharing-qr-group" role="group" aria-label=${t("QR code")}>
            <webwriter-qr-code class="sharing-qr-code" .value=${link} .size=${224}></webwriter-qr-code>
            <div class="sharing-dropdown-actions">
              <button class="sharing-dropdown-action" type="button" @click=${() => void this.downloadSharingQRCode()}>
                ${ribbonIcon("FileDownload")}<span>${t("Download QR code")}</span>
              </button>
              <button class="sharing-dropdown-action" type="button" @click=${() => void this.copySharingQRCode()}>
                ${ribbonIcon("Copy")}<span>${t("Copy QR code")}</span>
              </button>
            </div>
          </div>
        </div>`}
        keep-drawer-open dropdown-no-scroll ?disabled=${!link || this.cloudDisabledReason}
        .disabledTitle=${this.cloudDisabledReason}
      >${this.renderReaderLinkField(link, "trailing")}</ribbon-button>
    `
  }

  private handleLiveSessionToggle = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement
    const enabled = input.checked
    input.checked = this.liveSessionActive
    if(this.cloudDisabledReason) return
    this.readerSharingCopyPending = enabled
    this.dispatchEvent(new CustomEvent<{enabled: boolean}>("live-session-toggle", {
      detail: {enabled},
      bubbles: true,
      composed: true,
    }))
  }

  private renderLearnersDrawer() {
    return html`
      <ribbon-drawer label="Learners" icon="Plus" layout="learners">
        <div class="reader-sharing-bar" role="group" aria-label=${t("Session controls")}>
          ${this.replayActive ? nothing : html`
          <label class="live-session-switch" ?data-cloud-disabled=${this.cloudDisabledReason} title=${this.cloudDisabledReason || nothing}>
            <span class="live-session-share-icon" aria-hidden="true">${ribbonIcon("Share")}</span>
            <input type="checkbox" role="switch" aria-label=${t("Share")}
              ?disabled=${this.cloudDisabledReason} aria-description=${this.cloudDisabledReason || nothing}
              .checked=${this.liveSessionActive} @change=${this.handleLiveSessionToggle} />
            <span class="live-session-switch-label">${t("Share")}</span>
          </label>
          ${this.renderSharingButton()}
          <ribbon-button class="reader-link-popup" label="Reader sharing link" icon="Link" compact
            dropdown-on-click .dropdown=${html`<div class="sharing-dropdown">${this.renderReaderLinkField(this.liveSessionLink)}</div>`}
            keep-drawer-open dropdown-no-scroll ?disabled=${!this.liveSessionActive || !this.liveSessionLink || this.cloudDisabledReason}
            .disabledTitle=${this.cloudDisabledReason}></ribbon-button>
          `}
          ${this.replayActive ? html`<button class="reader-xapi-export" type="button" aria-label=${t("Export xAPI")} aria-busy=${this.exportingReplayDataset ? "true" : "false"}
            title=${this.exportingReplayDataset ? t("Exporting xAPI statements") : t("Export xAPI statements")}
            ?disabled=${this.exportingReplayDataset}
            @click=${() => this.dispatchEvent(new CustomEvent("export-replay-xapi", {bubbles: true, composed: true}))}>
            ${ribbonIcon("Save as")}<span>${this.exportingReplayDataset ? t("Exporting…") : t("Export xAPI")}</span>
          </button>` : nothing}
          <button class="reader-lrs" type="button" aria-label=${t("Connect analytics store")}
            ?disabled=${!this.replayActive && (!this.liveSessionActive || this.liveSessionRole !== "host")}
            ?data-error=${this.replayActive ? this.replayLrsStatus?.state === "error" : this.lrsStatus?.state === "error"}
            ?data-active=${this.replayActive ? ["sending", "retrying", "error"].includes(this.replayLrsStatus?.state ?? "") : Boolean(this.lrsStatus)}
            aria-description=${(this.replayActive ? this.replayLrsStatus?.state === "error" : this.lrsStatus?.state === "error") ? t("Delivery needs attention") : (this.lrsStatus || this.replayLrsStatus?.state === "sending") ? t("Delivery active") : nothing}
            title=${(this.replayActive ? this.replayLrsStatus?.message : this.lrsStatus?.message) || (this.lrsStatus || this.replayLrsStatus?.state === "sending" ? "Connect analytics store: delivery active" : "Connect analytics store")}
            @click=${() => this.renderRoot.querySelector<HTMLDialogElement>("#lrs-dialog")?.showModal()}>
            ${ribbonIcon("MarkData")}<span>${t("Connect analytics store")}</span>
          </button>
          <button class="reader-replay-save" type="button" aria-label=${t("Save replay")} aria-busy=${this.savingLiveReplay ? "true" : "false"}
            title=${this.savingLiveReplay ? t("Saving replay") : this.liveSessionActive && this.liveSessionRole === "host" && !this.replayActive ? t("Save replay of the session so far") : t("Save replay")}
            ?disabled=${this.savingLiveReplay || !(this.replayActive || this.completedLiveReplayCount || this.liveSessionActive && this.liveSessionRole === "host")}
            @click=${() => this.dispatchEvent(new CustomEvent("save-live-replay", {bubbles: true, composed: true}))}>
            ${ribbonIcon("FileDownload")}<span>${this.savingLiveReplay ? t("Saving…") : t("Save replay")}</span>
          </button>
          <button class="reader-replay-open" type="button" aria-label=${t("Open replay")} title=${t("Open replay")}
            ?disabled=${this.liveSessionActive && !this.replayActive}
            @click=${() => this.dispatchEvent(new CustomEvent("open-live-replay", {bubbles: true, composed: true}))}>
            ${ribbonIcon("Open")}<span>${t("Open replay")}</span>
          </button>
        </div>
        <div class="reader-learners">
          ${this.replayActive ? html`<label class="replay-document-select">${t("Document")}
            <select aria-label=${t("Replay participant document")} .value=${this.replaySelectedLearner}
              @change=${(event: Event) => this.dispatchEvent(new CustomEvent("replay-learner-select", {
                detail: {id: (event.currentTarget as HTMLSelectElement).value}, bubbles: true, composed: true,
              }))}>
              <option value="">${t("Original")}</option>
              ${this.liveLearners.map(learner => html`<option value=${learner.id}>${learner.name}</option>`)}
            </select>
          </label>` : nothing}
          ${this.replayActive && this.replayPackageNote ? html`<span class="replay-package-note" title=${t("Widgets use installed packages and may look different.")}>${t("Widgets use installed packages and may look different.")}</span>` : nothing}
          ${this.liveSessionActive && !this.replayActive && !this.liveLearners.length ? html`
            <div class="learners-summary" role="status">${t("Waiting for participants")}</div>
          ` : nothing}
          <div class="learner-list" role="group" aria-label=${t("Session learners")}>
            ${this.liveLearners.map(learner => html`
              <button
                class="learner-toggle"
                type="button"
                data-learner-id=${learner.id}
                aria-pressed=${learner.enabled}
                aria-label=${`${learner.name}, ${this.replayActive ? "recorded participant" : learner.connected ? "connected" : "disconnected"}${learner.submitted ? ", submitted an answer" : ""}`}
                title=${`${this.replayActive ? learner.name : learner.connected ? `${learner.name} is connected` : `${learner.name} was connected`}${learner.submitted ? ". Submitted an answer" : ""}`}
                @click=${() => this.dispatchEvent(new CustomEvent("live-learner-toggle", {
                  detail: {id: learner.id, enabled: !learner.enabled},
                  bubbles: true,
                  composed: true,
                }))}
              >
                <span class="learner-avatar" style=${styleMap({"--learner-color": safeCssColor(learner.color)})} aria-hidden="true">
                  ${learner.initials}
                  ${learner.submitted ? html`<span class="learner-submitted">${ribbonIcon("Accept")}</span>` : nothing}
                </span>
                <span class="learner-toggle-name">${learner.name}</span>
                ${this.replayActive ? nothing : html`<span class="learner-connection" ?data-connected=${learner.connected} aria-hidden="true"></span>`}
              </button>
            `)}
          </div>
        </div>
      </ribbon-drawer>
    `
  }

  protected renderDrawers() {
    // Embedded, the host page shares the document: no live sessions or sharing here.
    if(this.embedded) return super.renderDrawers()
    if(this.previewActive && this.replayActive) return [this.renderLearnersDrawer()]
    if(this.previewActive && this.liveSessionRole !== "learner") {
      return [this.renderLearnersDrawer(), html`
        <ribbon-drawer label="Sharing" icon="Share" layout="sharing-preview">
          <ribbon-button class="sharing-action" label="Download" action="Download"
            .submenu=${this.sessionSetActive ? [] : fileFormatButtons("download")}></ribbon-button>
          <ribbon-button class="sharing-action" label="Print" action="Print"></ribbon-button>
        </ribbon-drawer>
      `]
    }
    return super.renderDrawers()
  }

  protected renderDrawer(drawer: RibbonMenuGroup) {
    if(drawer.label === "File") return this.renderFileDrawer(drawer)
    if(drawer.label === "Packages") return this.renderPackageDrawer()
    if(drawer.label === "Elements") return this.renderInsertionDrawer(drawer)
    return super.renderDrawer(drawer)
  }

  protected usesNativePointerInteraction(event: MouseEvent) {
    const aiAction = event.composedPath().find(target => target instanceof HTMLElement && (
      target.matches(
        ".ai-prompt-submit, .ai-chat-brand-button, " +
        ".ai-chat-header-button, .ai-chat-send, .ai-composer-attachment, " +
        ".ai-attachment-remove, .ai-edit-action, .ai-bar-reply-close",
      )
    ))
    if(aiAction) return true

    // Native dragging needs the initiating pointer and mouse events.
    if(event.composedPath().some(target => target instanceof HTMLElement
      && target.matches('[draggable="true"]'))) return true

    return false
  }

  protected get currentMenuGroups() {
    if(this.activeMenu !== "Start") {
      const groups = contextDrawerPolicy({
        menu: this.activeMenu,
        surface: "ribbon",
        paragraphSelected: this.paragraphSelected,
        layout: this.layout?.kind,
        layoutItem: this.layout?.item,
        headingGroup: Boolean(this.headingGroup),
        orderedList: this.listType === "ol",
        media: Boolean(this.media),
        dialog: Boolean(this.dialog),
        graphic: Boolean(this.graphic?.active),
        disclosure: this.elementAttributes?.localName === "details",
        widget: Boolean(this.widgetOptions),
      })
      return this.activeMenu === "Edit" && this.widgetConversion && !groups.some(group => group.label === "Widget")
        ? [...groups, {label: "Widget", buttons: []}] : groups
    }
    const packageButtons: RibbonMenuButton[] = this.packageSearchResults.map(({pkg, members}) => {
      const member = members[0]
      return {
        label: packageDisplayText(pkg, "label", this.interfaceLanguage),
        literalLabel: true,
        italic: this.isDeveloperPackage(pkg),
        action: member && isCompatibleSnippet(member) ? packageMemberAction(member) : packageAction(pkg),
        dragHTML: this.packageDragHTML(pkg, member),
        submenu: this.packageMemberButtons(pkg, members),
      }
    })
    return contextDrawerPolicy({
      menu: this.activeMenu,
      surface: "ribbon",
      startPackages: {label: "Packages", buttons: packageButtons},
    })
  }

  private renderPresence() {
    if(!this.presenceUsers.length) return ""
    const visibleUsers = this.presenceUsers.slice(0, 2)
    return html`
      <div
        slot="icon"
        class="presence-users"
        role="group"
        aria-label=${t("Active collaborators")}
        data-user-count=${this.presenceUsers.length}
      >
        ${visibleUsers.map(user => html`
          <span
            class="presence-user"
            style=${styleMap({"--presence-color": safeCssColor(user.color)})}
            title=${user.name}
            aria-label=${user.name}
          >${user.initials}</span>
        `)}
      </div>
    `
  }

  private renderPendingAIEditActions(compact = false) {
    const pending = this.pendingAIEdit
    if(!pending) return nothing
    const buttons = [
      {label: "Accept", icon: "Accept", kind: "approve", click: this.approveAIEdit},
      ...pending.onDecision ? [{label: "Revise", icon: "Pencil", kind: "revise", click: this.requestAIRevision}] : [],
      {label: "Go to", icon: "Goto", kind: "goto", click: this.gotoPendingAIEdit},
      {label: "Reject", icon: "Reject", kind: "reject", click: this.rejectAIEdit},
    ]
    return html`<div class=${compact ? "ai-prompt-review-actions" : "ai-edit-actions ai-toolbox-review"} role="group" aria-label=${t("Review pending AI change")}>
      ${buttons.map(button => html`<button type="button" class=${compact ? "ai-prompt-review-action" : "ai-edit-action"}
        data-kind=${button.kind} aria-label=${t("{label} AI change", {label: t(button.label)})} title=${t(button.label)}
        aria-expanded=${button.kind === "revise" ? String(pending.comment !== undefined) : nothing}
        ?disabled=${pending.previewing || pending.deciding} @click=${button.click}>
        ${ribbonIcon(button.icon)}${compact ? nothing : html`<span>${button.kind === "approve" && pending.deciding ? t("Saving…") : t(button.label)}</span>`}
      </button>`)}
    </div>`
  }

  private renderAIFeedback() {
    const pending = this.pendingAIEdit
    const draft = pending?.comment ?? this.aiClarification?.draft ?? ""
    return html`<div class="ai-feedback">
      <label for="ai-feedback-input">${pending ? t("What should change?") : t("Your answer")}</label>
      <textarea id="ai-feedback-input" name="feedback" class="ai-feedback-input" rows="2" required
        data-ribbon-input-persistent .value=${draft} ?disabled=${pending?.deciding}
        @keydown=${this.handleAIChatPromptKeydown}
        @input=${this.updateAIPrompt}></textarea>
      <div class="ai-edit-actions">
        <button type="button" class="ai-edit-action" data-kind="cancel" ?disabled=${pending?.deciding}
          @click=${pending ? this.cancelAIRevision : this.stopAIRequest}>${t("Cancel")}</button>
        <button type="submit" class="ai-edit-action" data-kind="send" ?disabled=${pending?.deciding || !draft.trim()}>
          ${pending ? t("Send revision") : t("Send reply")}
        </button>
      </div>
    </div>`
  }

  private get aiChatRenderDependencies() {
    return [siteLanguageRevision(), this.settings.disableAI, this.commandShortcut("focus-ai-bar"), this.previewActive, this.historyState.preview,
      this.activeAIChat, this.aiChatOpen, this.aiBusy,
      this.aiProviders, this.activeAIProvider, this.aiModel, this.aiEffort, this.aiProgress, this.aiInstallProgress, this.pendingAIEdit,
      this.aiStockPromptsOpen, this.aiExpandedModelProviders, this.aiChatSearch, this.aiClarification]
  }

  private renderAITodos(todos: AITodo[]) {
    const labels = {
      pending: t("To do"),
      working: t("In progress"),
      review: t("Awaiting review"),
      done: t("Done"),
      rejected: t("Rejected"),
      failed: t("Failed"),
      stopped: t("Stopped"),
      skipped: t("Skipped"),
    }
    const done = todos.filter(todo => todo.state === "done").length
    return html`
      <progress class="ai-plan-progress" aria-label=${t("Document plan progress")} max=${todos.length} value=${done}></progress>
      <ol class="ai-plan-todos">
        ${todos.map(todo => html`
          <li data-state=${todo.state} aria-current=${todo.state === "working" || todo.state === "review" ? "step" : nothing}>
            ${todo.title} <small>${labels[todo.state]}</small>
            ${todo.findings?.length ? html`<ul>${todo.findings.map(finding => html`<li>${finding}</li>`)}</ul>` : nothing}
          </li>`)}
      </ol>
    `
  }

  private renderAIEditHistoryActions(messageId: string, edit: AIEditProtocol, waiting: boolean) {
    if(edit.decision !== "accepted" && edit.decision !== "undone") return nothing
    const undoing = edit.decision === "accepted"
    const action = undoing ? "undo" : "redo"
    return html`
      <div class="ai-edit-actions" role="group" aria-label=${t("Document change actions")}>
        ${undoing ? html`
          <button class="ai-edit-action" type="button" ?disabled=${edit.busy || Boolean(this.pendingAIEdit)}
            @click=${() => this.gotoProtocolAIEdit(edit)}
          >${ribbonIcon("Goto")}<span>${t("Go to")}</span></button>
        ` : nothing}
        <button class="ai-edit-action" type="button" data-kind=${action} ?disabled=${edit.busy || waiting}
          @click=${() => this.applyProtocolAIEditHistory(messageId, edit, action)}
        >
          <span class="ai-edit-action-icon" aria-hidden="true">${ribbonIcon(undoing ? "Undo" : "Redo")}</span>
          <span>${undoing ? edit.busy ? t("Undoing…") : t("Undo change") : t("Redo change")}</span>
        </button>
      </div>
    `
  }

  private renderAIChat(expanded: boolean) {
    const requestBusy = this.aiBusy
    const pending = this.pendingAIEdit?.chatId === this.activeAIChatId ? this.pendingAIEdit : null
    const reviewing = Boolean(pending && !this.activeAIChat.autoMode)
    const feedback = expanded && (pending?.comment !== undefined || Boolean(this.aiClarification))
    const suggestions = this.latestAIBarReply?.question?.suggestions
    const waiting = this.aiBusy || Boolean(this.pendingAIEdit)
    const draft = this.aiClarification?.draft ?? this.aiPrompt
    const hasDraft = Boolean(draft.trim() || !this.aiClarification && this.aiAttachments.length)
    const stopButton = requestBusy && !hasDraft
    const barThinking = !expanded && !this.aiChatOpen && requestBusy && !pending && !hasDraft && !this.aiClarification
    const historyPreviewPending = this.historyState.preview !== null
    const query = expanded ? this.aiChatSearch.trim().normalize().toLocaleLowerCase() : ""
    const messages = query ? this.activeAIChat.messages.filter(message => [
      message.content,
      ...(message.attachments?.map(attachment => attachment.name) ?? []),
      ...(message.todos?.flatMap(todo => [todo.title, ...(todo.findings ?? [])]) ?? []),
    ].some(text => text.normalize().toLocaleLowerCase().includes(query))) : this.activeAIChat.messages
    return html`
        <section
          id=${expanded ? "ai-toolbox-chat" : "ai-chat-panel"}
          class="ai-chat-panel"
          role=${expanded ? "region" : "presentation"}
          aria-label=${t("AI chat")}
          ?data-open=${expanded}
          ?hidden=${this.previewActive}
          ?inert=${historyPreviewPending}
        >
          <button
            class="ai-chat-brand-button"
            type="button"
            aria-label=${this.aiChatOpen ? t("Collapse AI chat") : t("Expand AI chat")}
            title=${this.aiChatOpen ? t("Collapse chat") : t("Expand chat")}
            aria-expanded=${this.aiChatOpen}
            aria-controls="ai-toolbox-chat"
            @click=${this.toggleAIChat}
          ><span class="ai-chat-brand-icon" aria-hidden="true">${ribbonIcon("AI")}</span></button>
          <header class="ai-chat-header" ?hidden=${!expanded} ?inert=${!expanded}>
            ${expanded ? html`<search class="ai-chat-search" aria-label=${t("Search chat")}>
              <span class="ai-chat-search-icon" aria-hidden="true">${ribbonIcon("Search")}</span>
              <input
                type="search"
                aria-label=${t("Search chat")}
                aria-controls="ai-chat-messages"
                placeholder=${t("Search")}
                autocomplete="off"
                autocorrect="off"
                autocapitalize="none"
                spellcheck="false"
                data-ribbon-input-persistent
                .value=${this.aiChatSearch}
                @input=${(event: Event) => { this.aiChatSearch = (event.currentTarget as HTMLInputElement).value }}
              >
            </search>` : nothing}
            <button class="ai-chat-header-button" type="button" aria-label=${t("Reset chat")}
              title=${t("Reset chat")} ?disabled=${!this.canClearAIChat} @click=${this.resetAIChat}>
              <span class="ai-chat-reset-icon" aria-hidden="true">${ribbonIcon("Delete")}</span>
            </button>
            <button
              class="ai-chat-header-button ai-chat-settings-button"
              type="button"
              aria-label=${t("AI settings")}
              title=${t("AI settings")}
              ?disabled=${Boolean(pending)}
              @click=${this.showAISettings}
            ><span class="ai-chat-settings-icon" aria-hidden="true">${ribbonIcon("AISettings")}</span></button>
          </header>
          ${when(expanded, () => html`<div
            id="ai-chat-messages"
            class="ai-chat-messages"
            ?hidden=${!expanded}
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            ?inert=${!expanded}
          >
            ${messages.length ? repeat(messages, message => message.id, message => html`
              <article class="ai-chat-message" data-role=${message.role} data-edit-phase=${message.edit?.decision ?? nothing}>
                <span class="ai-chat-message-role">${message.todos ? t("Document plan") : message.role === "user" ? message.queueState === "queued" ? t("You · Queued") : message.queueState === "cancelled" ? t("You · Cancelled") : t("You") : message.role === "assistant" ? "AI" : t("Document change")}</span>
                ${message.todos ? this.renderAITodos(message.todos) : html`<div class="ai-chat-message-content">${message.content}</div>`}
                ${message.attachments?.length ? html`
                  <div class="ai-message-attachments" aria-label=${t("Attachments")}>
                    ${message.attachments.map(attachment => html`
                      <span class="ai-message-attachment" title=${attachment.name}>${attachment.name}</span>
                    `)}
                  </div>
                ` : ""}
                ${message.edit ? this.renderAIEditHistoryActions(message.id, message.edit, waiting) : nothing}
                ${message.edit?.decision === "undone" && message.edit.unusedPackages?.length ? html`
                  <div class="ai-edit-actions" aria-label=${t("Unused widget packages")}>
                    <span class="ai-edit-note">${t("No longer used:")} ${message.edit.unusedPackages.map(item => item.label).join(", ")}</span>
                    <button class="ai-edit-action" type="button" ?disabled=${message.edit.busy || waiting}
                      @click=${() => this.removeUnusedAIPackages(message.id, message.edit!)}
                    >${ribbonIcon("Delete")}<span>${message.edit.busy ? t("Removing…") : t("Remove")}</span></button>
                  </div>
                ` : ""}
              </article>
            `) : query ? html`<div class="ai-chat-empty" role="status">${t("No matching messages")}</div>`
            : html`<div class="ai-chat-empty">${this.aiProviders.length
              ? html`<p>${t("Start a conversation with your AI model, or apply a prompt to the whole document.")}</p>
                ${this.renderAIPromptChips("Prompts for the whole document", aiStockPrompts, "stock")}`
              : t("Open AI settings to connect a provider.")}</div>`}
            ${!query && this.activeAIChat.messages.length && !requestBusy && !pending && this.aiNextPromptSuggestion
              ? this.renderAIPromptChips("Suggested next prompt", [{label: this.aiNextPromptSuggestion, prompt: this.aiNextPromptSuggestion}], "next") : ""}
            ${!query && suggestions?.length && (!requestBusy || this.aiClarification) && !pending
              ? this.renderAIPromptChips("Suggested replies", suggestions.map(prompt => ({label: prompt, prompt})), "reply") : nothing}
            ${!query && this.activeAIChat.messages.length && this.aiStockPromptsOpen && !pending
              ? html`<div id="ai-stock-prompts">${this.renderAIPromptChips("Prompts for the whole document", aiStockPrompts, "stock")}</div>` : ""}
            ${requestBusy && !reviewing && !this.aiClarification ? this.aiInstallProgress
              ? html`<div class="ai-chat-working ai-install-progress" role="status">
                  <span>${this.aiInstallProgress}</span>
                  <button class="ai-edit-action" type="button" @click=${this.stopAIRequest}>${t("Cancel")}</button>
                </div>`
              : html`<div class="ai-chat-working" role="status"><span title=${this.aiProgress}>${this.aiRunningPlan ? t("Working on the current todo…") : this.aiProgress === t("Reading your request…") ? this.aiProgress : t("Thinking...")}</span></div>` : ""}
            ${this.aiError ? html`<div class="ai-chat-error" role="alert">${this.aiError}</div>` : ""}
          </div>
          `)}
          <form
            class="ai-chat-composer"
            ?data-review=${reviewing && expanded || feedback}
            @submit=${this.submitAIPrompt}
          >
            ${feedback ? this.renderAIFeedback() : reviewing && expanded ? this.renderPendingAIEditActions() : html`
            <div
              class="ai-composer-surface"
              ?data-thinking=${barThinking}
              ?data-has-attachments=${!this.aiClarification && this.aiAttachments.length > 0}
              ?data-review-pending=${reviewing && !expanded}
            >
              ${!this.aiClarification && this.aiAttachments.length ? html`
                <div class="ai-pending-attachments" aria-label=${t("Pending attachments")}>
                  ${this.aiAttachments.map(attachment => html`
                    <span class="ai-pending-attachment" title=${attachment.name}>
                      <span class="ai-pending-attachment-name">${attachment.name}</span>
                      <button
                        class="ai-attachment-remove"
                        type="button"
                        aria-label=${t("Remove {label}", {label: attachment.name})}
                        @click=${() => this.removeAIAttachment(attachment.id)}
                      >×</button>
                    </span>
                  `)}
                </div>
              ` : ""}
              <textarea
                class="ai-prompt-input ai-chat-input"
                aria-label=${this.aiClarification ? t("Your answer") : expanded ? t("Chat message") : t("AI prompt")}
                placeholder=${this.aiClarification ? this.latestAIBarReply?.content : reviewing ? t("Review the change…") : expanded ? t("Message AI…") : t("Ask AI…")}
                .rows=${expanded ? 3 : 1}
                autocomplete="off"
                data-ribbon-input-persistent
                .value=${draft}
                ?disabled=${Boolean(pending)}
                title=${expanded ? "" : this.shortcutTitle(barThinking && this.aiProgress ? this.aiProgress : t("AI prompt"), "focus-ai-bar")}
                @input=${this.updateAIPrompt}
                @keydown=${this.handleAIChatPromptKeydown}
              ></textarea>
              ${barThinking ? html`<span class="ai-bar-status" role="status" title=${this.aiProgress}>${t("Thinking...")}</span>` : nothing}
              <input
                class="ai-attachment-input"
                type="file"
                multiple
                @change=${this.addAIAttachments}
              >
              <div class="ai-composer-toolbar" ?hidden=${!expanded} ?inert=${!expanded}>
                <button
                  class="ai-composer-attachment"
                  type="button"
                  aria-label=${t("Add attachments")}
                  title=${t("Attachments")}
                  ?disabled=${Boolean(pending)}
                  @click=${this.chooseAIAttachments}
                ><span class="ai-composer-attachment-icon" aria-hidden="true">${ribbonIcon("Attachment")}</span></button>
                <button
                  class="ai-composer-attachment ai-composer-auto-mode"
                  type="button"
                  aria-label=${t("Auto mode")}
                  title=${t("Auto mode chooses defaults and accepts proposed changes automatically")}
                  aria-pressed=${Boolean(this.activeAIChat.autoMode)}
                  ?disabled=${Boolean(pending?.deciding)}
                  @click=${() => this.updateAIChat(this.activeAIChatId, {autoMode: !this.activeAIChat.autoMode})}
                ><span class="ai-composer-attachment-icon" aria-hidden="true">${ribbonIcon("Bolt")}</span></button>
                <button
                  class="ai-composer-attachment ai-composer-prompts"
                  type="button"
                  aria-label=${t("Prompts for the whole document")}
                  title=${t("Prompts for the whole document")}
                  aria-expanded=${this.aiStockPromptsOpen}
                  aria-controls="ai-stock-prompts"
                  ?hidden=${!this.activeAIChat.messages.length}
                  ?disabled=${Boolean(pending)}
                  @click=${() => { this.aiStockPromptsOpen = !this.aiStockPromptsOpen; void this.updateComplete.then(() => this.scrollAIChatToEnd()) }}
                ><span class="ai-composer-attachment-icon" aria-hidden="true">${ribbonIcon("Balloon")}</span></button>
                ${expanded ? this.renderAIModelPicker() : nothing}
              </div>
              ${reviewing && !expanded ? this.renderPendingAIEditActions(true) : html`
                <button
                  class="ai-prompt-submit ai-chat-send"
                  type="button"
                  aria-label=${stopButton ? t("Stop AI request") : this.aiClarification ? t("Send reply") : waiting ? t("Queue chat message") : expanded ? t("Send chat message") : t("Enter AI prompt")}
                  title=${stopButton ? t("Stop") : this.aiClarification || !waiting && expanded ? t("Send") : waiting ? t("Queue") : t("Enter")}
                  ?data-busy=${stopButton}
                  ?disabled=${Boolean(pending) || !stopButton && !hasDraft}
                  @click=${(event: MouseEvent) => stopButton
                    ? this.stopAIRequest()
                    : (event.currentTarget as HTMLButtonElement).form?.requestSubmit()}
                >${stopButton ? html`<span class="ai-stop-icon" aria-hidden="true"></span>` : ribbonIcon("AIPromptSubmit")}</button>
              `}
            </div>
            `}
          </form>
        </section>
        ${!expanded && !this.aiChatOpen && !this.previewActive && !requestBusy && !pending
          && (this.aiError || this.latestAIBarReply && this.latestAIBarReply.id !== this.dismissedAIBarReplyId)
          ? html`<aside class="ai-bar-reply" popover="manual" role=${this.aiError ? "alert" : "status"} aria-label=${this.aiError ? t("AI error") : t("AI reply")}>
            <button type="button" class="ai-bar-reply-close" aria-label=${t("Dismiss AI reply")} title=${t("Dismiss")} @click=${this.dismissAIBarReply}>×</button>
            <div class="ai-bar-reply-content">${this.aiError || this.latestAIBarReply?.content}</div>
          </aside>` : nothing}
    `
  }

  /** Embedded: the page that embeds the editor closes it (back to its lesson, say). */
  private readonly requestClose = () => {
    this.dispatchEvent(new CustomEvent("close", {bubbles: true, composed: true}))
  }

  private fileMenuGroups(): RibbonMenuGroup[] {
    const configuredFileMenu = menuGroups.File.find(group => group.label === "File")!
    if(this.embedded) return [
      {...configuredFileMenu, buttons: embeddedFileButtons(configuredFileMenu.buttons)},
      ...(!this.expanded && !this.previewActive ? this.collapsedEditingMenuGroups() : []),
      {label: "Application", buttons: [{label: "Settings"}, {label: "About WebWriter...", icon: "About", action: "about-webwriter"}]},
    ]
    const fileMenu = {...configuredFileMenu, buttons: [...this.fileButtonsForStorage(configuredFileMenu.buttons.filter(button => (typeof button === "string" ? button : button.label) !== "Print")),
      ...(this.settings.activeCloudServiceId ? [{label: "Upload", icon: "Upload"}, {label: "Download", icon: "Download", submenu: fileFormatButtons("download")}] : []), "Print"]}
    return [
      {...fileMenu, buttons: fileMenu.buttons.map(button =>
        (typeof button === "string" ? button : button.label) === "Open"
          ? {...(typeof button === "string" ? {label: button} : button), submenu: this.recentDocumentButtons} : button)},
      ...(!this.expanded && !this.previewActive ? this.collapsedEditingMenuGroups() : []),
      {label: "Application", buttons: [
        {label: "Settings", warning: this.cloudSessionWarning},
        {label: "About WebWriter...", icon: "About", action: "about-webwriter"},
      ]},
    ]
  }

  render() {
    const visibleTabs = this.previewActive ? ["File"] : menuTabs
    const aiReviewPending = Boolean(this.pendingAIEdit)
    const historyPreviewPending = this.historyState.preview !== null
    const ribbonControlLabel = t(this.heightConstrained ? this.menuOpen ? "Close File menu" : "Open File menu"
      : this.previewActive ? "Return to editing" : this.expanded ? "Collapse ribbon" : "Expand ribbon")
    return html`
      <div
        class=${this.previewActive ? "ribbon preview" : "ribbon"}
        lang=${language()}
        @pointerdown=${this.handleRibbonPointerDown}
        @mousedown=${this.handleRibbonPointerDown}
        @focusin=${this.handleRibbonInputFocusIn}
        @focusout=${this.handleRibbonInputFocusOut}
        @change=${this.handleRibbonInputChange}
        @keydown=${this.handleRibbonInputKeydown}
        @ribbon-tab-select=${this.selectMenu}
        @ribbon-icon-hover=${this.handleRibbonIconHover}
        @ribbon-drawer-state-change=${this.handleRibbonDrawerState}
      >
        <div class="ribbon-top" ?data-app-menu-tab=${this.heightConstrained && this.menuOpen} ?data-embedded-back=${this.embedded && !!this.closeLabel}>
          ${this.embedded && this.closeLabel ? html`<button
            class="embedded-back"
            part="embedded-back"
            type="button"
            title=${this.closeLabel}
            @click=${this.requestClose}
          ><span class="embedded-back-icon" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none"><path d="M10 3 5 8l5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="embedded-back-label">${this.closeLabel}</span></button>` : nothing}
          <button
            class="brand"
            type="button"
            aria-controls=${this.heightConstrained ? "ribbon-file-menu" : "ribbon-content"}
            aria-expanded=${this.heightConstrained ? this.menuOpen : this.expanded}
            aria-haspopup=${this.heightConstrained ? "menu" : nothing}
            ?disabled=${!this.previewActive && (this.previewTransitioning || aiReviewPending)}
            aria-label=${ribbonControlLabel}
            title=${ribbonControlLabel}
            @click=${this.toggleExpanded}
          >
            ${this.logoUrl ? html`<img class="brand-logo" src=${this.logoUrl} alt="WebWriter" />` : ""}
          </button>
          <nav class="ribbon-navigation" aria-label=${t("Editor navigation")}>
            <div class="tabs" role="group" aria-label=${t("File controls")} ?inert=${aiReviewPending}>
              ${visibleTabs.map(tab => html`
                <ribbon-tab
                  label=${tab}
                  .active=${tab === "File" ? this.menuOpen : this.activeMenu === tab && !this.previewActive}
                  .fileName=${tab === "File" ? this.fileName : ""}
                  .fileDirty=${tab === "File" && this.fileDirty}
                  .warning=${tab === "File" ? this.cloudSessionWarning : ""}
                  .ribbonCollapsed=${true}
                ></ribbon-tab>
                ${tab === "File" ? html`
                  <div class="file-quick-actions" role="group" aria-label=${t("File actions")} ?inert=${aiReviewPending}>
                    <ribbon-button
                      class="file-quick-action file-save-action"
                      label="Save"
                      action="Save"
                      shortcut=${this.commandShortcut("Save")}
                      compact
                      ?disabled=${this.previewActive || historyPreviewPending}
                    ></ribbon-button>
                    <ribbon-button
                      class="file-quick-action file-share-action"
                      variant="tab"
                      label="Collaboration"
                      icon="UserShare"
                      action="Collaboration"
                      compact
                      dropdown-on-click
                      lazy-dropdown
                      dropdown-no-scroll
                      ?custom-icon=${this.presenceUsers.length > 0}
                      ?disabled=${this.previewActive || historyPreviewPending || this.cloudDisabledReason}
                      .disabledTitle=${this.cloudDisabledReason}
                      .dropdown=${this.renderSharingDropdown(this.collaborationLink)}
                      @ribbon-dropdown-open=${() => {
                        this.menuOpen = false
                        this.dispatchEvent(new CustomEvent("collaboration-menu-open", {bubbles: true, composed: true}))
                      }}
                    >${this.renderPresence()}</ribbon-button>
                  </div>
                ` : ""}
              `)}
            </div>
            ${this.previewActive || this.settings.disableAI ? "" : html`<div class="ai-bar-slot" aria-hidden="true"></div>`}
          </nav>
          <button
            class="login-button"
            data-state=${this.backendState}
            type="button"
            title=${t(this.backendState === "connected"
              ? this.backendClient?.session.kind === "webwriter-dev-server" ? "Open local development server" : "Open cloud settings"
            : this.backendState === "probing" ? "Connecting to cloud service" : "Open settings to sign in")}
            ?disabled=${this.backendState === "probing"}
            @click=${() => this.backendClient?.session.kind === "webwriter-dev-server"
              ? this.dispatchEvent(new Event("backend-admin-request", {bubbles: true, composed: true}))
              : void this.showRibbonDialog("settings")}
          >${t(this.backendState === "connected" ? this.backendClient?.session.kind === "webwriter-dev-server" ? "Local dev" : "Cloud"
            : this.backendState === "probing" ? "Connecting…" : "Sign in")}</button>

          <div class="ribbon-top-actions">
            ${this.previewActive ? "" : html`
              <div class="history-controls" role="group" aria-label=${t("Undo and redo")}>
                <button
                  class="history-button"
                  type="button"
                  aria-label=${t("Undo")}
                  title=${this.shortcutTitle(t("Undo"), "Undo")}
                  ?disabled=${!this.undoState.canUndo || aiReviewPending || historyPreviewPending}
                  @click=${() => this.handleTopButtonClick("Undo")}
                >
                  <span class="history-icon" aria-hidden="true">${ribbonIcon("Undo")}</span>
                </button>
                <button
                  class="history-button"
                  type="button"
                  aria-label=${t("Redo")}
                  title=${this.shortcutTitle(t("Redo"), "Redo")}
                  ?disabled=${!this.undoState.canRedo || aiReviewPending || historyPreviewPending}
                  @click=${() => this.handleTopButtonClick("Redo")}
                >
                  <span class="history-icon" aria-hidden="true">${ribbonIcon("Redo")}</span>
                </button>
              </div>
            `}
            ${this.fullscreenControls ? this.fullscreenToolbox?.renderToolTabs(true) ?? nothing : this.previewLocked ? nothing : html`
            <button
              class="preview-button"
              type="button"
              ?active=${this.previewActive}
              aria-label=${t(this.previewActive ? "Exit preview" : "Preview")}
              title=${this.shortcutTitle(t(this.previewActive ? "Exit preview" : "Preview"), "Preview")}
              aria-pressed=${this.previewActive}
              aria-description=${this.recoveredReplay ? t("A recovered session recording is available") : nothing}
              ?disabled=${aiReviewPending || historyPreviewPending || this.fullscreenControls}
              @click=${() => this.handleTopButtonClick("Preview")}
            >
              <span class="preview-icon" aria-hidden="true">${ribbonIcon("Preview")}</span>
              ${this.recoveredReplay ? html`<span class="preview-recovery-alert" aria-hidden="true">!</span>` : nothing}
            </button>`}

          </div>
        </div>
        ${guard(this.aiChatRenderDependencies, () => when(!this.settings.disableAI, () => this.renderAIChat(false)))}
        ${this.renderDocumentDialogs()}
        <ribbon-menu
          id="ribbon-file-menu"
          .groups=${this.liveSessionActive ? [] : when(this.menuOpen, () => this.fileMenuGroups(), () => noChange)}
          @ribbon-button-click=${this.handleFileMenuAction}
          @ribbon-submenu-open=${(event: CustomEvent<{label: string}>) => {
            if(event.detail.label === "Packages" && event.composedPath()[0] === event.currentTarget) {
              this.dispatchEvent(new Event("package-catalog-request", {bubbles: true, composed: true}))
            }
          }}
          @keydown=${(event: KeyboardEvent) => {
            if(event.key !== "Escape") return
            event.stopPropagation()
            this.dismissCollapsedMenu()
            this.focusFileMenuTrigger()
          }}
          ?hidden=${!this.menuOpen || this.liveSessionActive}
          ?inert=${aiReviewPending || historyPreviewPending || this.liveSessionActive}
        ></ribbon-menu>
        <div
          id="ribbon-content"
          class="ribbon-content"
          role="tabpanel"
          aria-label=${t(this.replayActive ? "Session replay" : this.previewActive && this.liveSessionActive ? "Live session" : this.activeMenu)}
          ?hidden=${!this.expanded}
          ?inert=${aiReviewPending || historyPreviewPending && this.activeMenu !== "History"}
        >
          ${this.renderDrawers()}
        </div>
      </div>
    `
  }
}

if(!customElements.get("app-ribbon")) {
  customElements.define("app-ribbon", AppRibbon)
}

declare global {
  interface HTMLElementTagNameMap {
    "app-ribbon": AppRibbon
  }
}
