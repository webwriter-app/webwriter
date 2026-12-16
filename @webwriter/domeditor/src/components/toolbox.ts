import {normalizeURLInput} from "../url-input.js"
import "./distribution-controls"
import type {DistributionControls, DistributionSelectionState} from "./distribution-controls"
import type {DistributionItem} from "../distribution.js"
import type {DocumentRecovery} from "../document-recovery"
import type {LiveSessionFeedback, LiveSessionLearner} from "../live-session"
import "./float-info"
import "./media-source-info"
import type {FloatInfo} from "./float-info"
import {css, html, nothing, type TemplateResult} from "lit"
import {guard} from "lit/directives/guard.js"
import {join} from "lit/directives/join.js"
import {ref} from "lit/directives/ref.js"
import {live} from "lit/directives/live.js"
import {unsafeSVG} from "lit/directives/unsafe-svg.js"
import {repeat} from "lit/directives/repeat.js"
import {aiChatStyles} from "./ai-chat.styles"
import {proofreadingCardStyles, renderProofreadingCard} from "./proofreading-card"
import {emptyDocumentHeadState, type DocumentHeadField, type DocumentHeadState} from "../document-head"
import "./document-head-editor"
import "./document-theme-options"
import {documentThemeProperties} from "../document-theme-options"
import {defaultCaptionEnumeration} from "../caption-enumeration"
import type {SelectionPathItem, SelectedElementTypeState, ElementSelectionType} from "../editor-bridge"
import {emptyProofreadingState, type ProofreadingAction, type ProofreadingState} from "../editor-bridge"
import {captionIconSource, floatNoneIconSource, renderRibbonOption, ribbonIcon} from "../ribbon-icons"
import {EditingControls} from "./editing-controls"
import {contextDrawerPolicy} from "./ribbon-menu-config"
import type {RibbonDrawer} from "./ribbon-drawer"
import type {RibbonMenuGroup} from "./ribbon-menu"
import {documentLayoutPreviewStyles, renderLayoutCards, type WidgetLayout} from "./layout-preview"
import {choiceGroupStyles, defaultChoiceBackground} from "./choice-group.styles"
import type {DocumentLayoutMode, DocumentLayoutState} from "../document-layout"
import {floatSideFromStyles, elementStyleCategories, listMarkerImageProperty, specializedStyleDefinitions, specializedElementStyle, type FloatSide} from "../element-styles"
import {isWebsiteType, mediaCaptureOptions, mediaSourceAttribute, mediaAttributeOptions, type MediaType, type MediaAttributeOption} from "../media"
import {MATH_NAMESPACE} from "../math"
import {canonicalMarkName} from "../marks"
import "./style-combobox"
import {defaultGraphicShapePaint, graphicShapeOptions, SVG_NAMESPACE, type GraphicShapePaint} from "../graphic"
import type {WidgetOptionState, WidgetOptionValue} from "../widget-options"
import {getElementPresentation} from "../element-names"
import {getSectionOption} from "../sections"
import {toolboxTools, type ToolboxTool} from "../app-settings"
import {SiteLanguageController, siteLanguageRevision, t} from "../site-language"

export type {ToolboxTool} from "../app-settings"

/** Document toolbox presented beside the breadcrumb rather than as top-level
 * ribbon tabs. Its pane reuses the ribbon's established controls so
 * commands, selection preservation, and specialized editors keep one event
 * contract. */
export class DomEditorToolbox extends EditingControls {
  private readonly locale = new SiteLanguageController(this)
  protected get commentReviewMode() { return this.activeTool === "Review" }
  private get boardLayout() { return this.documentLayout.mode === "board" || this.documentLayout.boardWidget }
  protected get headingLevelEditable() { return !this.boardLayout }

  protected usesNativePointerInteraction(event: MouseEvent) {
    return event.composedPath().some(target => target instanceof HTMLElement && (target.classList.contains("ai-toolbox-content") || target.classList.contains("feedback-content")))
  }

  protected renderGraphicDrawer() {
    return super.renderGraphicDrawer(true)
  }

  protected renderTableStructureControls() {
    return super.renderTableStructureControls(false, true)
  }

  static properties = {
    ...EditingControls.properties,
    distribution: {attribute: false},
    distributionGeneral: {attribute: false},
    distributionItems: {attribute: false},
    distributionPending: {type: Boolean},
    distributionInsertDragActive: {type: Boolean},
    shapePaint: {attribute: false},
    preview: {type: Boolean, reflect: true},
    feedbackActive: {type: Boolean},
    feedbackReplay: {type: Boolean},
    feedbackRole: {type: String},
    feedbackParticipants: {attribute: false},
    feedbackMessages: {attribute: false},
    feedbackDraft: {state: true},
    feedbackParticipant: {state: true},
    feedbackError: {state: true},
    disableAI: {type: Boolean, attribute: "disable-ai", reflect: true},
    aiSidebar: {type: Boolean, attribute: "ai-sidebar", reflect: true},
    showStyleToolbox: {type: Boolean, attribute: "show-style-toolbox", reflect: true},
    activeTool: {type: String, attribute: "active-tool", reflect: true},
    collapsed: {type: Boolean, reflect: true},
    tabsInRibbon: {type: Boolean, attribute: false},
    selectionPath: {attribute: false},
    documentSelected: {type: Boolean, attribute: "document-selected"},
    documentThemeStyles: {attribute: false},
    elementSelected: {type: Boolean, attribute: false},
    documentHead: {attribute: false},
    checksOpen: {type: Boolean, attribute: "checks-open", reflect: true},
    hasLocalPackages: {type: Boolean, attribute: false},
    versionsOpen: {type: Boolean, attribute: "versions-open", reflect: true},
    htmlPending: {type: Boolean, attribute: "html-pending", reflect: true},
    documentLayout: {attribute: false},
    widgetLayouts: {attribute: false},
    documentLayoutError: {attribute: false},
    proofreadingState: {attribute: false},
    recoveredDocument: {attribute: false},
    documentRecoveryNoticeOpen: {type: Boolean, attribute: false},
    documentRecoveryBusy: {type: Boolean, attribute: false},
  }

  distributionGeneral: DistributionSelectionState | null = null
  distribution: DistributionSelectionState | null = null
  distributionItems: DistributionItem[] = []
  distributionPending = false
  distributionInsertDragActive = false

  shapePaint: Required<GraphicShapePaint> = {...defaultGraphicShapePaint}
  private shapeFillColor = "#ffffff"
  private selectedShapeFillColor = "#ffffff"

  preview = false
  feedbackActive = false
  feedbackReplay = false
  feedbackRole: "host" | "learner" | "" = ""
  feedbackParticipants: Pick<LiveSessionLearner, "id" | "name" | "connected">[] = []
  feedbackMessages: LiveSessionFeedback[] = []
  private feedbackDraft = ""
  private feedbackParticipant = ""
  private feedbackError = ""
  recoveredDocument: DocumentRecovery | null = null
  documentRecoveryNoticeOpen = false
  documentRecoveryBusy = false
  private normalTool: ToolboxTool | null = null

  disableAI = false
  aiSidebar = false

  static styles = css`
    distribution-controls {grid-column: 1 / -1; margin: .35rem -.35rem 0;}
    ${aiChatStyles}
    ${proofreadingCardStyles}
    ${EditingControls.styles}
    .media-source {display: grid; grid-template-columns: minmax(0, 1fr); gap: .3rem; width: 100%; min-width: 0; margin-bottom: .4rem; font: .68rem/1.2 system-ui, sans-serif;}
    .media-resource-card .media-source {margin-bottom: 0;}
    .media-resource-card .media-source-buttons button {gap: .1rem; padding: 0 .05rem; font-size: .55rem;}
    .media-resource-card .media-source-buttons svg {width: .9rem; height: .9rem;}
    .specialized-options > .media-source {margin-bottom: 0;}
    .media-source .media-source-buttons {border-radius: 4px 4px 0 0; background: transparent;}
    .media-source-field {display: flex; align-items: center; box-sizing: border-box; width: 100%; min-width: 0; height: 1.7rem; border: 1px solid #c5ccd5; border-top: 0; border-radius: 0 0 4px 4px; background: transparent;}
    .media-source-controls {min-width: 0; border-radius: 4px;}
    .media-source-controls:focus-within {outline: 2px solid #b9d7f5; outline-offset: 0;}
    .media-source .media-source-field input {box-sizing: border-box; flex: 1; width: 0; min-width: 0; height: 100%; border: 0; border-radius: 0; padding: .3rem .4rem; background: transparent; color: inherit; font: inherit; outline: none; box-shadow: none;}
    .media-source-field > svg {width: 1rem; height: 1rem; flex: none; margin-left: .35rem;}
    .media-source-field button {display: flex; align-items: center; justify-content: center; flex: none; width: 1.4rem; height: 100%; padding: 0; border: 0; border-radius: 0 0 4px 0; background: transparent; color: inherit; font: inherit; cursor: pointer;}
    .media-source-field button:hover {background: #edf3f9;}
    .media-source-field button:focus-visible {outline: 2px solid #b9d7f5; outline-offset: -2px;}
    .media-source-label {position: relative; display: flex; align-items: center; gap: .3rem;}
    .large-source-warning { display: inline-flex; align-items: center; justify-content: center; width: 1rem; height: 1rem; border: 0; border-radius: 50%; padding: 0; background: #f5c84c; color: #493900; font: 700 .7rem/1 system-ui, sans-serif; cursor: help;}
    .large-source-warning:focus-visible {outline: 2px solid #3977c7; outline-offset: 2px;}
    .large-source-warning-bubble {position: absolute; z-index: 10; left: 0; right: 0; bottom: calc(100% + .45rem); display: none; padding: .45rem .6rem; border: 1px solid #d6b44a; border-radius: .35rem; background: #fff3bf; color: #493900; box-shadow: 0 3px 10px #0002; font: .72rem/1.35 system-ui, sans-serif; text-align: left;}
    .large-source-warning-bubble::after {position: absolute; top: 100%; left: 2.7rem; width: .5rem; height: .5rem; border-right: 1px solid #d6b44a; border-bottom: 1px solid #d6b44a; background: #fff3bf; content: ""; transform: translateY(-50%) rotate(45deg);}
    .large-source-warning:hover .large-source-warning-bubble, .large-source-warning:focus .large-source-warning-bubble, .large-source-warning:focus-visible .large-source-warning-bubble {display: block;}
    .video-playback-warning {box-sizing: border-box; width: 100%; margin: .35rem 0; padding: .4rem .5rem; border: 1px solid #d6b44a; border-radius: .3rem; background: #fff3bf; color: #493900; font: .72rem/1.35 system-ui, sans-serif; overflow-wrap: anywhere;}



  .review-panel-controls {display: flex; align-items: center; gap: 0; background: #e9e9e9}
  .review-panel-controls button {box-sizing: border-box; display: inline-flex; align-items: center; justify-content: center; gap: .35rem; min-height: 32px; padding: .3rem .5rem; border: 0; border-radius: 0; background: transparent; color: #46576a; font: 600 .72rem/1 system-ui, sans-serif; cursor: pointer}
  .review-panel-controls button[aria-pressed="true"] {color: #153b5c; background: #e9e9e9}
  .review-panel-controls button:hover:not(:disabled) {color: #153b5c; background: #e9e9e9}
  .review-panel-controls button:focus-visible {outline: 2px solid #3977c7; outline-offset: -2px}
  .review-panel-controls button:disabled {opacity: .6; cursor: default}
  .review-panel-controls svg {display: block; width: 15px; height: 15px}


    .shape-paint-controls { grid-column: 1 / -1; width: 100%; display: grid; grid-template-columns: minmax(0, 1fr); gap: .35rem; color: #2f3742; font: .68rem/1.25 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    .shape-paint-controls label, .shape-fill-field { display: grid; grid-template-columns: 4.4rem minmax(0, 1fr); align-items: center; gap: .35rem; min-width: 0; }
    .shape-paint-controls style-combobox { width: 100%; min-width: 0; }
    .shape-color-control { display: flex; box-sizing: border-box; height: 1.7rem; border: var(--editor-control-border-width, .5px) solid #c5ccd5; border-radius: 4px; background: transparent; }
    .shape-color-control:focus-within { box-shadow: 0 0 0 2px #b9d7f5; }
    .shape-color-control input { flex: 1; box-sizing: border-box; width: 0; min-width: 0; height: 100%; padding: 3px; border: 0; border-radius: 4px; background: transparent; outline: none; }
    .shape-color-control input::-webkit-color-swatch-wrapper { padding: 0; }
    .shape-color-control input::-webkit-color-swatch { border: 0; }
    .shape-color-control button { padding: 0 .4rem; border: 0; border-left: var(--editor-control-border-width, .5px) solid #c5ccd5; border-radius: 0 4px 4px 0; background: transparent; color: inherit; cursor: pointer; }
    .shape-color-control button[aria-pressed="true"] { background: #e2edf8; color: #375d84; }
    .shape-color-control button:hover:not(:disabled) { background: #edf3f9; }
    .shape-color-control:has(input:disabled) { opacity: .55; }

    .widget-sharing {padding: .75rem 0; display: grid; gap: .5rem; border-bottom: 1px solid var(--sl-color-neutral-200, #ddd)}
    .share-toggle {display: flex; justify-content: space-between; align-items: center; font-size: .875rem}
    .grouping-card {position: relative; border: 1px solid var(--sl-color-neutral-200, #ddd); border-radius: .4rem; overflow: hidden}
    .grouping-summary {display: grid; gap: .25rem; padding: .65rem 2rem .65rem .65rem; width: 100%; text-align: left; background: transparent; border: 0; cursor: pointer; color: inherit}
    .grouping-summary span {font-size: .75rem; color: var(--sl-color-neutral-600, #666)}
    .grouping-remove {position: absolute; top: .2rem; right: .2rem; padding: .2rem; border: 0; background: transparent; cursor: pointer; color: inherit}
    .grouping-remove svg {width: 1rem; height: 1rem}
    .add-grouping {padding: .5rem; background: transparent; color: inherit; border: 1px solid var(--sl-color-neutral-300, #ccc); border-radius: .4rem; cursor: pointer}

    .layout-action-controls {grid-column: 1 / -1; display: grid; gap: .45rem; padding: .4rem .5rem; font: 12px/1.35 system-ui, sans-serif}
    .layout-action-controls button {min-height: 1.8rem; padding: .25rem .45rem; border: 1px solid #a8a8a8; border-radius: .2rem; background: #f7f7f7; color: #2f3742; font: inherit; cursor: pointer}
    .layout-action-controls button:hover:not(:disabled) {background: #e9eef5}
    .layout-action-controls button[aria-pressed="true"] {background: #e2edf8; border-color: #c5ccd5; color: #375d84}
    .float-button-group[data-default] button[aria-pressed="true"] {background: ${defaultChoiceBackground}; color: inherit}
    .layout-action-controls button:focus-visible {outline: 2px solid #3977c7; outline-offset: 1px}
    .layout-action-row {display: flex; flex-wrap: wrap; gap: .25rem}
    .float-action-controls {grid-template-columns: minmax(0, 1fr); container-type: inline-size; padding: .4rem 0; gap: .125rem}
    .float-placement-label {font-size: .65rem; color: var(--sl-color-neutral-600, #666); overflow-wrap: break-word}
    .float-placement-label > .field-label {justify-content: flex-start}
    .float-placement-label .field-label .field-clear {margin-left: 0; min-height: 0}
    .caption-label-row {display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .35rem; margin-top: .4rem}
    :is(.caption-top, .float-pin, .float-full-width) {display: inline-flex; align-items: center; gap: .2rem; font: inherit; color: inherit; white-space: nowrap}
    :is(.caption-top, .float-pin, .float-full-width) input {width: .7rem; height: .7rem; margin: 0}
    .caption-actions {display: grid; grid-template-columns: minmax(0, 1fr) auto; row-gap: .125rem}
    .caption-actions .caption-label-row {flex-wrap: nowrap; gap: .125rem}
    .caption-actions .field-label > span {min-width: 0; hyphens: auto}
    .caption-actions .attribution-field {margin-inline-start: .35rem}
    .viewport-placement {border: 0; padding: 0; margin: 0; min-width: 0}
    .viewport-placement:disabled {opacity: .5}
    .layout-action-controls .attribution-field {width: 5rem; justify-self: end; min-height: 1.55rem; padding: 0 .25rem; border-color: #c5ccd5; font: .68rem/1.1 system-ui, sans-serif; overflow-wrap: anywhere}
    .float-button-group {display: flex; width: 100%; gap: 0}
    .float-button-group button {position: relative; display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; flex: 1 1 0; min-width: 0; padding: .35rem; border-width: var(--editor-control-border-width, .5px); border-radius: 0}
    .float-button-group float-info {position: absolute; top: -3px; right: -2px; z-index: 2}
    .float-button-group .float-move {flex: 0 0 auto; padding: .35rem .2rem}
    .float-button-group .float-move:disabled {opacity: .4; cursor: default}
    .float-button-group button + button {margin-left: -.5px}
    .float-button-group button:first-child {border-radius: .2rem 0 0 .2rem}
    .float-button-group button:last-child {border-radius: 0 .2rem .2rem 0}
    .float-button-group button[aria-pressed="true"], .float-button-group button:focus-visible {position: relative; z-index: 1}
    .float-button-group svg {display: block; width: 1.25rem; max-width: 100%; height: 1.25rem}
    .float-button-group .float-move svg {width: .875rem; height: .875rem}
    .float-button-group:is([aria-label="Placement"], .placement-action-group) button {min-height: 1.55rem; padding: .15rem .2rem}
    .float-button-group[aria-label="Placement"] .float-move {padding-inline: .1rem}
    @container (width < 11rem) {
      .float-button-group[aria-label="Placement"]:not(.placement-action-group) button {
        flex: 1 1 0;
        padding-inline: 0;
      }
    }
    :is(.placement-action-group, .caption-button-group) button:disabled {opacity: .4; cursor: default}
    .float-button-group.placement-action-group button:hover:not(:disabled) {background: #edf3f9}
    .float-button-group.placement-action-group button:active:not(:disabled) {background: #e2edf8; color: #375d84}
    .grouping-button-group {display: grid; grid-template-columns: 1.6rem 1.6rem minmax(0, 1fr) 1.6rem}
    .grouping-button-group button {min-height: 1.9rem; padding: .2rem}
    .grouping-button-group button:disabled {opacity: .4; cursor: default}
    .grouping-button-group .grouping-new svg {width: 1.4rem; height: 1.4rem}
    .grouping-button-group :is(.grouping-left, .grouping-right) svg {width: .875rem; height: .875rem}
    .caption-button-group {grid-column: 1; display: grid; grid-template-columns: 1.6rem repeat(3, minmax(0, 1fr))}
    .caption-button-group button {min-height: 1.55rem; padding: .1rem .25rem; margin: 0; border-radius: 0}
    .caption-button-group button + button {margin-left: -.5px}
    .caption-button-group .caption-none {padding: .15rem .1rem; border-radius: .2rem 0 0 .2rem}


    .history-timeline {
      flex-direction: column;
      height: auto;
      overflow: visible;
    }

    .history-version-card {
      flex: 0 0 auto;
    }

    :host {
      box-sizing: border-box;
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: 30px minmax(0, 1fr);
      position: relative;
      z-index: 2;
      align-self: stretch;
      width: 122px;
      min-width: 0;
      height: 100%;
      max-height: none;
      overflow: visible;
      color: #2f3742;
      background: transparent;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    :host(:not([show-style-toolbox])) {
      width: 94px;
    }

    :host([disable-ai]:not([active-tool])) {width: 94px}
    :host([disable-ai]:not([show-style-toolbox]):not([active-tool])) {width: 66px}

    :host([preview]:not([active-tool])) {
      width: 108px;
    }

    .feedback-content {display: flex; flex-direction: column; gap: .65rem; padding: .65rem; font-size: .72rem}
    .feedback-content p {margin: 0; color: #7b8795; line-height: 1.4}
    .feedback-content form, .feedback-content label {display: grid; gap: .35rem}
    .feedback-content form {gap: .65rem}
    .feedback-content select, .feedback-content textarea, .feedback-content button {box-sizing: border-box; width: 100%; min-width: 0; padding: .35rem; border: 1px solid #c8d2df; border-radius: .25rem; color: inherit; background: transparent; font: inherit}
    .feedback-content textarea {min-height: 6rem; resize: vertical}
    .feedback-content button {cursor: pointer}
    .feedback-content button:disabled {opacity: .5; cursor: default}
    .feedback-content :focus-visible {outline: 2px solid #3977c7; outline-offset: 1px}
    .feedback-messages {display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none}
    .feedback-messages li {display: grid; gap: .25rem; padding: .5rem; border: 1px solid #c8d2df; border-radius: .25rem; overflow-wrap: anywhere}
    .feedback-messages p {white-space: pre-wrap; color: inherit}
    .feedback-messages time {font-size: .62rem; color: #7b8795}

    :host([active-tool]) {
      width: 250px;
    }

    :host([ai-sidebar]) {grid-template-rows: 30px minmax(0, 1fr)}
    :host([ai-sidebar]:not([collapsed])) .toolbox-tab:not([data-active]) {display: none}
    .ai-toolbox-content {flex: 1; min-height: 0; height: 100%; overflow: hidden}
    .ai-toolbox-content .ai-chat-panel[data-open] {
      display: flex; flex-direction: column; position: relative; inset: auto;
      width: 100%; min-width: 0; max-width: none; height: 100%; max-height: none;
      border: 0; border-radius: 0; box-shadow: none; background: #f2f2f2;
      position-anchor: auto;
    }
    .ai-toolbox-content .ai-chat-brand-button {display: none}
    .ai-toolbox-content .ai-chat-header {
      position: static; flex: 0 0 auto; padding: 0;
    }
    .ai-toolbox-content .ai-chat-messages {
      position: static; flex: 1 1 0; min-height: 0; padding: .65rem; background: #f2f2f2;
    }
    .ai-toolbox-content .ai-chat-message {max-width: 100%; overflow-wrap: anywhere}
    .ai-toolbox-content .ai-chat-panel[data-open] .ai-chat-composer {
      position: static; flex: 0 0 auto; height: 7rem; padding: 0;
    }
    .ai-toolbox-content .ai-chat-panel[data-open] form.ai-chat-composer[data-review] {height: auto; padding: .5rem;}
    .ai-toolbox-content .ai-toolbox-review {justify-content: center; margin: 0;}
    .ai-toolbox-content .ai-chat-panel[data-open] .ai-composer-surface {
      border: 0; border-radius: 0;
    }
    .ai-toolbox-content .ai-chat-panel[data-open] .ai-composer-surface:focus-within {
      box-shadow: inset 0 0 0 1px #3977c7;
    }
    .ai-toolbox-content[hidden] {display: none}
    :host([active-tool="AI"]) .toolbox-pane-content {overflow: hidden}

    @media (max-height: 600px) {
      .ai-tab-label-prefix {display: none}
      :host([active-tool="AI"]:not([collapsed])) .toolbox-tab:not([data-active]) {display: none}
      :host([active-tool="AI"]) .toolbox-pane,
      :host([active-tool="AI"]) .toolbox-pane-content,
      :host([active-tool="AI"]) .ai-toolbox-content,
      :host([active-tool="AI"]) .ai-chat-panel[data-open] {overflow: visible}
      /* Keep the chat header above the tabs while the pane is transitioning. */
      :host([active-tool="AI"]) .toolbox-pane {z-index: 3}
      :host([active-tool="AI"]) .ai-chat-header {
        position: absolute; z-index: 3; top: -30px; left: 5.75rem; right: 28px; height: 30px;
      }
      :host([active-tool="AI"]) .toolbox-tab-button[data-tool="AI"] .toolbox-tab-label {max-width: 3.6rem; text-overflow: ellipsis}
      :host([active-tool="AI"]) .ai-chat-panel[data-open] .ai-chat-composer {height: 5.5rem}
    }

    :host([hidden]) {
      display: none;
    }

    .toolbox {
      display: contents;
    }

    .toolbox-tabs-area {
      grid-row: 1 / -1;
      min-height: 30px;
      background: var(--toolbox-tabs-background, #ededed);
      box-shadow: inset 0 -0.5px var(--toolbox-tabs-border-color, #a8a8a8);
    }

    :host([active-tool]) .toolbox-tabs-area {
      grid-row: 1;
    }

    .toolbox-tabs {
      box-sizing: border-box;
      display: flex;
      position: relative;
      grid-row: 1;
      z-index: 2;
      align-items: flex-end;
      justify-content: flex-end;
      height: 30px;
      padding: 0 4px;
      border: 0;
      border-bottom-width: 0.5px;
      border-bottom-style: solid;
      border-bottom-color: var(--toolbox-tabs-border-color, #a8a8a8);
      background: var(--toolbox-tabs-background, #ededed);
    }

    .toolbox-tab {
      box-sizing: border-box;
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      width: 28px;
      height: 28px;
      border-radius: 0.2rem;
      overflow: hidden;
      transition: var(--ww-ui-transition, background-color 120ms ease);
    }

    .toolbox-tab[data-active] {
      flex-grow: 1;
      width: 128px;
      height: 30px;
      margin-bottom: -1px;
      border: 1px solid #a8a8a8;
      border-bottom-color: #f2f2f2;
      border-radius: 0.2rem 0.2rem 0 0;
      background: #f2f2f2;
    }

    .toolbox-tab[data-active]:has([data-tool="Review"]) {
      margin-right: 4px;
    }

    .toolbox-tab[data-comments] .toolbox-tab-icon,
    .toolbox-tab[data-comments] .toolbox-tab-label {color: #9a6700;}
    .toolbox-tab-comment-count {position: absolute; top: -.3rem; right: -.38rem; z-index: 1; min-width: .8rem; height: .8rem; padding: 0 .12rem; border: 1px solid #fff; border-radius: 999px; color: #fff; background: #b7791f; font: 700 .48rem/ .75rem system-ui, sans-serif; text-align: center;}
    .toolbox-tab-accessibility-badge {position: absolute; top: -4px; right: -5px; z-index: 2; display: grid; place-items: center; box-sizing: border-box; min-width: 16px; height: 16px; padding: 0 3px; border: 1px solid #fff; border-radius: 999px; color: #fff; background: #087f5b; font: 700 10px/1 system-ui, sans-serif;}
    .document-recovery-popover {box-sizing:border-box; position:fixed; inset:auto; margin:0; width:min(21rem,calc(100vw - 1rem)); max-width:none; padding:.7rem .8rem; border:1px solid #a9cce8; border-radius:.45rem; background:#edf5fc; color:#263f55; box-shadow:0 4px 16px rgb(31 52 72 / 20%); font:.75rem/1.4 system-ui,sans-serif; overflow:visible; z-index:10000}
    .document-recovery-popover[data-fallback] {display:block}
    .document-recovery-popover[hidden] {display:none}
    .document-recovery-popover::before {content:""; position:absolute; top:-6px; left:calc(var(--recovery-arrow-x, 50%) - 6px); width:10px; height:10px; transform:rotate(45deg); border-top:1px solid #a9cce8; border-left:1px solid #a9cce8; background:#edf5fc}
    .document-recovery-popover[data-above]::before {top:auto; bottom:-6px; transform:rotate(225deg)}
    .document-recovery-header {display:flex; align-items:start; justify-content:space-between; gap:.5rem}
    .document-recovery-header button {flex:none; display:grid; place-items:center; width:1.25rem; height:1.25rem; padding:0; border:0; border-radius:.25rem; color:inherit; background:transparent}
    .document-recovery-header button:hover {background:#dcebf8}
    .document-recovery-header button svg {width:.8rem; height:.8rem}
    .document-recovery-popover p {margin:.35rem 0 .55rem; overflow-wrap:anywhere}
    .document-recovery-popover button {font:inherit; cursor:pointer}
    .document-recovery-popover button:disabled {opacity:.55; cursor:default}
    .document-recovery-popover button:focus-visible {outline:2px solid #3977c7; outline-offset:2px}
    .document-recovery-actions {display:flex; gap:.4rem; align-items:center}
    .document-recovery-actions button {padding:.3rem .55rem; border:1px solid #a9cce8; border-radius:.3rem; background:transparent; color:inherit}
    .document-recovery-actions button:hover:not(:disabled) {background:#dcebf8}
    .document-recovery-actions .document-recovery-restore {border-color:#3977c7; background:#3977c7; color:white}
    .document-recovery-actions .document-recovery-restore:hover:not(:disabled) {background:#2865b1}

    :host([active-tool]) .toolbox-tabs {
      padding-left: 0;
    }

    .toolbox-tab-button,
    .toolbox-tab-close {
      box-sizing: border-box;
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      justify-content: center;
      height: 28px;
      margin: 0;
      border: 0;
      border-radius: 0.2rem;
      color: #526b86;
      background: transparent;
      cursor: pointer;
    }

    .toolbox-tab-button {
      width: 28px;
      min-width: 28px;
      padding: 0.35rem;
      overflow: hidden;
    }

    .toolbox-tab[data-active] .toolbox-tab-button {
      justify-content: flex-start;
      width: calc(100% - 24px);
    }

    .toolbox-tab[data-available],
    .toolbox-tab[data-available] .toolbox-tab-button {
      width: max-content;
      max-width: 180px;
    }

    .toolbox-tab[data-available] .toolbox-tab-button {
      justify-content: flex-end;
    }

    .toolbox-tab-close {
      width: 0;
      padding: 0;
      opacity: 0;
      overflow: hidden;
      pointer-events: none;
      transition: var(--ww-ui-transition, opacity 90ms ease);
    }

    .toolbox-tab[data-active] .toolbox-tab-close {
      width: 24px;
      padding: 0.3rem;
      opacity: 1;
      pointer-events: auto;
      transition-delay: 90ms;
    }

    .toolbox-tab-button:hover:not([aria-disabled="true"]),
    .toolbox-tab-close:hover {
      color: #243447;
      background: #dbe7f2;
    }

    .toolbox-tab-button[aria-selected="true"] {
      color: #243447;
    }

    .toolbox-tab[data-hover-kind="spelling"] .toolbox-tab-icon {color: #c62828}
    .toolbox-tab[data-hover-kind="grammar"] .toolbox-tab-icon {color: #1769aa}
    .toolbox-tab[data-hover-kind="style"] .toolbox-tab-icon {color: #7b3fbb}
    .toolbox-tab[data-hover-kind="accessibility"] .toolbox-tab-icon {color: #087f5b}

    .toolbox-tab-button:focus-visible,
    .toolbox-tab-close:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: -2px;
    }

    .toolbox-tab-icon {
      position: relative;
      display: block;
      flex: 0 0 17px;
      width: 17px;
      height: 17px;
    }

    .proofreading-error-badge {
      position: absolute;
      top: -4px;
      right: -5px;
      display: grid;
      place-items: center;
      width: 12px;
      height: 12px;
      border: 1px solid #fff;
      border-radius: 50%;
      color: #fff;
      background: #b42318;
      font: 700 9px/1 system-ui, sans-serif;
    }
    .toolbox-tab[data-accessibility] .toolbox-tab-comment-count {top: auto; right: -5px; bottom: -4px;}
    .toolbox-tab[data-accessibility] .proofreading-error-badge {right: auto; left: -5px;}
    .toolbox-tab[data-comments]:not([data-accessibility]) .proofreading-error-badge {right: auto; left: -5px;}

    .proofreading-section {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      min-height: 0;
      overflow: hidden;
      align-content: start;
      gap: .55rem;
      padding: .75rem;
      color: #2f3742;
      border-bottom: 1px solid #d8dee6;
    }
    .proofreading-section h2 {flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: .5rem; margin: 0; font-size: .72rem; font-weight: 650; color: #465465; min-height: 2.15rem}
    .proofreading-heading {display: inline-flex; align-items: center; gap: .35rem;}
    .proofreading-heading-icon {display: block; flex: 0 0 1rem; width: 1rem; height: 1rem; color: var(--ribbon-control-color, #526b86);}
    .proofreading-heading-icon svg {display: block; width: 100%; height: 100%;}
    .proofreading-content {display: grid; align-content: start; flex: 1 1 auto; min-height: 0; gap: .55rem; overflow-x: hidden; overflow-y: auto; scrollbar-width: thin;}
    .proofreading-check {display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; margin-left: auto; padding: .25rem; border: 0; border-radius: .25rem; color: inherit; background: transparent; cursor: pointer}
    .proofreading-check svg {display: block; width: 1rem; height: 1rem}
    .proofreading-check:hover:not(:disabled) {background: #e7eef5}
    .proofreading-check:focus-visible {outline: 2px solid #3977c7; outline-offset: 1px}
    .proofreading-check:disabled {opacity: .45; cursor: default}
    .proofreading-status {margin: 0; color: #64748b; font-size: .75rem}
    .proofreading-toggle {display: flex; align-items: center; gap: .4rem; font-size: .75rem; color: #475569}
    .proofreading-toggle input {margin: 0; accent-color: #1769aa}
    .proofreading-spinner {
      box-sizing: border-box;
      flex: 0 0 auto;
      width: .9rem;
      height: .9rem;
      border: 2px solid #cbd5e1;
      border-top-color: #3977c7;
      border-radius: 50%;
      animation: proofreading-spin .75s linear infinite;
    }
    @keyframes proofreading-spin {to {transform: rotate(360deg)}}
    @media (prefers-reduced-motion: reduce) {.proofreading-spinner {animation-duration: 2s}}
    .proofreading-error {
      display: grid;
      gap: .5rem;
      margin: .5rem;
      padding: .6rem;
      border: 1px solid #f1b4ae;
      border-radius: .35rem;
      color: #6d1a14;
      background: #fff5f4;
      font-size: .75rem;
    }

    .proofreading-error button,
    .proofreading-retry {
      justify-self: start;
      padding: .3rem .55rem;
      border: 1px solid #b42318;
      border-radius: .25rem;
      color: #6d1a14;
      background: #fff;
      font: inherit;
      cursor: pointer;
    }

    .proofreading-error button:focus-visible,
    .proofreading-retry:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 2px;
    }

    .proofreading-issues {display: grid; gap: .5rem}
    .toolbox-tab-label {
      display: block;
      max-width: 0;
      margin-left: 0;
      opacity: 0;
      overflow: hidden;
      font-size: 0.72rem;
      font-weight: 600;
      line-height: 1;
      white-space: nowrap;
      transform: translateX(-0.2rem);
      transition: var(--ww-ui-transition, opacity 90ms ease, transform 180ms ease);
    }

    .toolbox-tab[data-active] .toolbox-tab-label,
    .toolbox-tab[data-available] .toolbox-tab-label {
      max-width: 9rem;
      margin-left: 0.3rem;
      opacity: 1;
      transform: translateX(0);
      text-overflow: ellipsis;
      transition-delay: 90ms, 0ms;
    }

    .toolbox-tab-label[data-contextual] {
      color: var(--sl-color-primary-500, #0ea5e9);
    }

    .toolbox-tab[data-contextual] .toolbox-tab-button {
      color: var(--sl-color-primary-500, #0ea5e9);
    }

    .toolbox-tab-icon svg,
    .toolbox-tab-close svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .toolbox-pane {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      position: relative;
      grid-row: 2;
      width: 100%;
      height: 100%;
      min-height: 0;
      border-left: 1px solid #a8a8a8;
      background: #f2f2f2;
      overflow: hidden;
    }

    /* Reserve the final document width once; only the panel's pixels move. */
    @media (prefers-reduced-motion: no-preference) {
      .toolbox-pane {
        transition: var(--ww-ui-transition, translate 180ms ease, opacity 180ms ease);
      }

      @starting-style {
        .toolbox-pane {
          translate: var(--toolbox-entry-offset, 1rem 0);
          opacity: 0;
        }
      }
    }

    .toolbox-pane[hidden] {
      display: none;
    }

    .toolbox-pane-content {
      box-sizing: border-box;
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      min-height: 0;
      padding: 0;
      overflow-x: hidden;
      overflow-y: auto;
      scrollbar-width: thin;
    }

    :host([active-tool="Review"]) .toolbox-pane-content {overflow: hidden;}
    .review-section {box-sizing: border-box; display: flex; flex-direction: column; flex: 1 1 50%; max-height: max-content; min-height: 0; min-width: 0; overflow: hidden;}
    .review-comments {border-bottom: 1px solid #d8dee6; --ribbon-drawer-pane-border-bottom: 0;}

    :host([active-tool="Edit"]) .toolbox-pane-content {
      padding: 0 8px;
      scrollbar-gutter: stable both-edges;
      --ribbon-drawer-pane-padding-inline: 0;
    }

    .toolbox-pane-content > ribbon-drawer {
      flex: 0 0 auto;
      width: 100%;
      min-width: 0;
    }

    .toolbox-pane-content > .local-packages-drawer {
      position: sticky;
      top: 0;
      z-index: 3;
      background: #f2f2f2;
      box-shadow: 0 0.2rem 0.45rem rgb(31 41 55 / 8%);
    }

    .toolbox-pane-content > ribbon-drawer[layout="element-style"]:focus-within,
    .toolbox-pane-content > ribbon-drawer:has(element-style-editor[popup-open]) {
      z-index: 4;
    }

    .specialized-widget-primary {display: flex; flex-direction: column; gap: .45rem; font: .68rem/1.2 system-ui, sans-serif;}
    .specialized-widget-primary .widget-options {min-width: 0;}
    .specialized-widget-primary > .widget-options:empty {display: none;}
    .specialized-options .develop-field, .specialized-widget-primary .develop-field {display: grid; grid-template-columns: 4.4rem minmax(0, 1fr); gap: .35rem; align-items: center;}
    .develop-field:has(> .widget-option-choices, > .widget-option-segmented) {grid-template-columns: 3.65rem minmax(0, 1fr); column-gap: .2rem;}
    .specialized-widget-primary input:not([type="checkbox"], [type="radio"]), .specialized-widget-primary select {height: 1.7rem; border: 1px solid #c5ccd5; border-radius: 4px; background: transparent; font: inherit;}
    .specialized-widget-primary .widget-option-group .develop-field,
    .specialized-widget-primary .develop-field:has(> .widget-option-tree) {
      display: flex; flex-direction: column; align-items: stretch;
    }
    .specialized-widget-primary .develop-field.widget-option-checkbox,
    .specialized-options .develop-field.widget-option-checkbox {
      display: flex; flex-direction: row; align-items: center;
    }
    .specialized-widget-primary input[type="checkbox"]:not(.editor-switch), .specialized-widget-primary input[type="radio"] {
      width: 0.9rem; height: 0.9rem; flex: 0 0 auto; margin: 0;
    }
    .details-open-default {display: flex; align-items: center; gap: .4rem; margin: .25rem 0;}
    .specialized-choice-group {min-height: 1.7rem;}
    .specialized-choice-group button {min-height: 1.6rem; padding: .15rem .2rem; font: .6rem system-ui, sans-serif;}
    .specialized-choice-group button {display: flex; align-items: center; justify-content: center; gap: .2rem;}
    .specialized-choice-group svg {width: 1rem; height: 1rem; display: block;}
    :is(.widget-option-choices, .widget-option-segmented, .media-attribute > .specialized-choice-group) {--choice-column-size: auto;}
    .widget-option-choices button {padding-inline: .1rem;}
    .list-indent {grid-column: 1 / -1; width: 100%; margin-bottom: .4rem;}
    .list-indent button {justify-content: space-between; padding-inline: .5rem; font-size: .68rem;}
    .media-toolbox-controls .media-attribute style-combobox {width: 100%;}
    .media-alternative-text {grid-column: 1 / -1;}
    .media-alternative-text .media-attribute {flex: 1 1 auto;}
    .specialized-options {display: flex; flex-direction: column; gap: .4rem; min-width: 0;}
    .document-primary, .document-options {grid-column: 1 / -1; width: 100%;}
    .field-label {display: flex; align-items: center; justify-content: space-between; gap: .15rem; min-width: 0;}
    .field-label .field-clear {flex: 0 0 .9rem; width: .9rem; height: .9rem; margin-left: auto; padding: 0; border: 0; background: transparent; color: #666; font: inherit; cursor: pointer;}
    .field-clear:focus-visible {outline: 2px solid #b9d7f5;}
    .specialized-commands {display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; font: .68rem/1.2 system-ui, sans-serif;}
    .specialized-commands .mark-attribute, .specialized-commands .table-caption-toggle {width: 100%;}
    .table-structure-controls {display: grid; grid-column: 1 / -1; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: repeat(3, 2.8rem); gap: .15rem; margin-bottom: .4rem;}
    .table-structure-controls > ribbon-button {min-width: 0;}
    .table-structure-controls > [action="table-column-left"] {grid-area: 1 / 1;}
    .table-structure-controls > [action="table-row-above"] {grid-area: 1 / 2;}
    .table-structure-controls > [action="table-column-right"] {grid-area: 1 / 3;}
    .table-structure-controls > [action="table-split-cells"] {grid-area: 2 / 1;}
    .table-structure-controls > [action="table-row-below"] {grid-area: 2 / 2;}
    .table-structure-controls > [action="table-split"] {grid-area: 2 / 3;}
    .table-structure-controls > [action="table-merge-cells"] {grid-area: 3 / 1;}
    .table-structure-controls > [action="table-header"] {grid-area: 3 / 2;}
    .table-structure-controls > [action="table-footer"] {grid-area: 3 / 3;}
    .specialized-options input, .specialized-options select {min-width: 0; border: 1px solid #c5ccd5; border-radius: 4px; background: #fff; font: inherit;}
    .toolbox-pane-content :is(input:not([type="checkbox"], [type="radio"], [type="range"]), select, textarea):hover:not(:disabled), .media-source-field:hover, .shape-color-control:hover {border-color: #8eb6df; background-color: #eef4fb;}

    .style-reset {
      display: inline-flex; align-items: center; gap: 0.2rem; padding: 0.2rem;
      border: 0; border-radius: 3px; color: #526b86; background: transparent;
      font: inherit; font-size: 0.65rem; cursor: pointer;
    }
    .style-reset svg { width: 0.85rem; height: 0.85rem; }
    .style-reset .circled-undo { width: 1.125rem; height: 1.125rem; }
    .style-reset:hover:not(:disabled) { background: #e8eef5; }
    .style-reset:focus-visible { outline: 2px solid #b9d7f5; }
    .style-reset:disabled { opacity: 0.4; cursor: default; }

    .toolbox-pane-content > ribbon-drawer[layout="element-style"] {
      flex-basis: auto;
    }

    .document-layout-controls {
      grid-column: 1 / -1;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 0.45rem;
      padding: 0.65rem 0;
      color: #52606d;
      font-size: 0.75rem;
    }

    ${documentLayoutPreviewStyles}
    ${choiceGroupStyles}

    .media-source-buttons button {background: transparent;}

    .document-layout-choices {display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .35rem;}
    .document-layout-choices .layout-preset {position: relative; aspect-ratio: 2 / 1; min-height: 0; padding: 0; gap: 0; overflow: hidden;}
    .document-layout-choices .document-layout-preview {position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; border: 0; border-radius: inherit;}
    .document-layout-choices .layout-preset-name {position: absolute; z-index: 1; top: 50%; left: 50%; transform: translate(-50%, -50%); max-width: calc(100% - .5rem); box-sizing: border-box; padding: .2rem .35rem; border-radius: .25rem; background: rgb(255 255 255 / 85%); text-align: center;}
    .document-layout-choices [aria-pressed="true"] .layout-preset-name {background: rgb(226 237 248 / 95%); color: #375d84;}

    .document-layout-error {
      margin: 0;
      color: #b42318;
      font-size: 0.7rem;
    }

    .edit-mode-footer {
      flex: 0 0 auto;
      border-top: 1px solid #c8c8c8;
      background: #e9e9e9;
    }
    .edit-mode-footer .review-panel-controls {flex-wrap: wrap}
    .checks-panel-toggle {margin-inline-start: auto}
    :host(:is([checks-open], [versions-open])) .toolbox-pane {clip-path: inset(0 0 0 -1rem)}
    :host([active-tool]:is([checks-open], [versions-open]))::after {
      content: "";
      position: absolute;
      bottom: -1px;
      left: 1px;
      right: 0;
      height: 1px;
      background: #e9e9e9;
      pointer-events: none;
    }

    .toolbox-tab-button:disabled,
    .toolbox-tab-close:disabled {
      opacity: 0.45;
      cursor: default;
    }
    .toolbox-tab-button[aria-disabled="true"] {opacity: .45; cursor: not-allowed; filter: grayscale(1);}

    :host([popover]) {grid-template-rows: minmax(0, 1fr)}
    :host([popover]) .toolbox-pane {grid-row: 1}
    :host([collapsed]) {grid-template-rows: 30px}
    :host([collapsed]) .toolbox-tabs-area {grid-row: 1}
    :host([collapsed]) .toolbox-tabs {padding-left: 4px}
    :host([collapsed])::after {display: none}


    @media (prefers-reduced-motion: reduce) {
      :host {
        transition-duration: 0s;
      }

      .toolbox-tab,
      .toolbox-tab-button,
      .toolbox-tab-close,
      .toolbox-tab-label {
        transition-duration: 0s;
      }
    }
  `

  showStyleToolbox = false
  activeTool: ToolboxTool | null = null
  // Keep the current tool's state while a bottom panel occupies its space.
  collapsed = false
  tabsInRibbon = false
  private toolTabs: HTMLElement | null = null
  private readonly captureToolTabs = (element?: Element) => {
    if(!(element instanceof HTMLElement)) return
    this.toolTabs = element
    if(this.documentRecoveryNoticeOpen) queueMicrotask(() => this.positionDocumentRecoveryNotice())
  }
  selectionPath: SelectionPathItem[] = []
  documentSelected = false
  documentThemeStyles: Record<string, unknown> = {}
  elementSelected = false
  documentHead: DocumentHeadState = emptyDocumentHeadState()
  checksOpen = false
  hasLocalPackages = false
  versionsOpen = false
  htmlPending = false
  documentLayout: DocumentLayoutState = {mode: "document", canConvert: true, zoom: 100}
  widgetLayouts: WidgetLayout[] = []
  documentLayoutError = ""
  proofreadingState: ProofreadingState = emptyProofreadingState()
  private revealedHoveredIssueId: string | null = null

  private dispatchProofreadingAction(action: ProofreadingAction) {
    this.dispatchEvent(new CustomEvent<ProofreadingAction>("proofreading-action", {
      detail: action, bubbles: true, composed: true,
    }))
  }

  private renderProofreadingSection() {
    const state = this.proofreadingState
    const hoveredIssue = state.issues.find(issue => issue.id === state.hoveredIssueId)
    const editingLocked = this.htmlPending || this.historyState.preview !== null
    const cardsLocked = editingLocked || !state.ready || state.loading
    const checkingEnabled = state.enabled
    return html`<section class="proofreading-section" aria-labelledby="proofreading-title">
      <h2 id="proofreading-title"><span class="proofreading-heading"><span class="proofreading-heading-icon" aria-hidden="true">${ribbonIcon("Spelling")}</span>${t("Issues")}</span>
        ${checkingEnabled && !state.error && (!state.ready || state.loading) ? html`<span class="proofreading-spinner" role="status" aria-label=${t("Loading issue checker")}></span>` : ""}
        ${checkingEnabled && state.checking && state.ready && !state.loading && !state.error ? html`<span class="proofreading-spinner" role="status" aria-label=${t("Checking for issues")}></span>` : ""}
        <button class="proofreading-check" type="button" title=${t("Check for issues")} aria-label=${t("Check for issues")}
          ?disabled=${!state.allowed || editingLocked || state.loading || state.checking}
          @click=${() => this.dispatchProofreadingAction({type: "checkProofreading"})}>${ribbonIcon("Refresh")}</button>
        <label class="proofreading-toggle"><input type="checkbox" .checked=${state.documentEnabled}
          aria-label=${t("Check for issues automatically")} title=${t("Check for issues automatically")}
          ?disabled=${!state.allowed || editingLocked}
          @change=${(event: Event) => this.dispatchProofreadingAction({type: "setDocumentProofreadingEnabled", enabled: (event.currentTarget as HTMLInputElement).checked})}></label>
      </h2>

      <div class="proofreading-content">
        ${!state.allowed ? html`<p class="proofreading-status">${t("Issue checking is disabled in Settings.")}</p>` : ""}
        ${state.allowed && !state.documentEnabled ? html`<p class="proofreading-status">${t("Automatic checking is disabled for this document.")}</p>` : ""}
        ${checkingEnabled && state.error ? html`<div class="proofreading-error" role="alert">
          <span>${t("Could not load the issue checker.")}</span>
          <button class="proofreading-retry" type="button" ?disabled=${editingLocked}
            @click=${() => this.dispatchProofreadingAction({type: "retryProofreading"})}>${t("Retry")}</button>
        </div>` : ""}
        ${checkingEnabled && state.ready && !state.error && !state.checking && state.issues.length === 0 ? html`<p class="proofreading-status">${t("No issues found.")}</p>` : ""}
        <div class="proofreading-issues">
          ${checkingEnabled ? repeat(state.issues, issue => issue.id, issue => renderProofreadingCard(issue,
            action => this.dispatchProofreadingAction(action), {disabled: cardsLocked, hovered: issue.id === hoveredIssue?.id})) : nothing}
        </div>
      </div>
    </section>`
  }

  protected get elementStyleEditorOrientation(): "vertical" {
    return "vertical"
  }

  private get rootWidget() {
    if(!this.documentSelected || !this.widgetOptions) return null
    const root = this.selectionPath[0]
    return root?.path.length && root.path.join(".") !== this.widgetOptions.path.join(".") ? null : this.widgetOptions
  }

  private get themeTarget() {
    const target = this.elementStyle.target
    return this.documentSelected || !this.selectedElementTypes.length && (target?.documentRoot || target?.localName === "body")
  }

  private get editTypeLabel() {
    const widget = this.rootWidget
    if(widget) return this.elementAttributes?.localName === widget.localName ? this.elementAttributes.name : getElementPresentation(widget.localName).name
    if(this.documentSelected) return t("Document")
    if(this.sectionSelected && this.sectionType) return t(getSectionOption(this.sectionType).label)
    if(!this.elementSelected) return null
    const element = this.selectedElementTypes.length ? this.selectedElementTypes.reduce((inner, group) =>
      (group.element.path?.length ?? -1) > (inner.element.path?.length ?? -1) ? group : inner).element : this.elementAttributes
    if(element) return element.localName.includes("-") ? element.name : t(element.name)
    const item = this.selectionPath.at(-1)
    if(!item) return null
    return item.literalName ? item.name : t(item.name)
  }

  protected get currentMenuGroups(): RibbonMenuGroup[] {
    if(this.activeTool === "AI" || this.activeTool === "Feedback") return []
    return contextDrawerPolicy({
      menu: "Edit",
      surface: "toolbox",
      activeTool: this.activeTool ?? undefined,
      documentSelected: this.documentSelected,
      layout: this.layout?.kind,
      layoutItem: this.layout?.item,
      math: this.math?.active,
      headingGroup: Boolean(this.headingGroup),
      orderedList: this.listType === "ol",
      media: Boolean(this.media),
      dialog: Boolean(this.dialog),
      table: Boolean(this.table?.active),
      graphic: Boolean(this.graphic?.active),
      disclosure: this.elementAttributes?.localName === "details",
      widget: Boolean(this.widgetOptions),
    })
  }

  private get resettableStyles() {
    const documentTarget = this.themeTarget
    const properties = documentTarget ? documentThemeProperties : [
      "background-color", "color", "border-width", "border-style", "border-color", "padding",
      "width", "height", "margin", "border-radius", "opacity", "box-shadow", "filter",
      ...Object.keys(this.elementStyle.inline).filter(name => /^(margin|padding)-(top|right|bottom|left|block(?:-start|-end)?|inline(?:-start|-end)?)$/.test(name)
        || /^border-(top|right|bottom|left|block|inline|start|end)(-|$)/.test(name)),
    ]
    // Resolve authored shorthands and side declarations through CSSOM, so
    // resetting the drawer leaves unrelated styles such as typography intact.
    const style = this.ownerDocument.createElement("div").style
    for(const [name, declaration] of Object.entries(this.elementStyle.inline)) {
      style.setProperty(name, declaration.value, declaration.priority)
    }
    const hasValue = (name: string) => {
      if(style.getPropertyValue(name)) return true
      if(name === "margin" || name === "padding") return ["top", "right", "bottom", "left"]
        .some(side => style.getPropertyValue(`${name}-${side}`))
      if(["border-width", "border-style", "border-color"].includes(name)) return ["top", "right", "bottom", "left"]
        .some(side => style.getPropertyValue(`border-${side}-${name.slice("border-".length)}`))
      return name === "border-radius" && ["top-left", "top-right", "bottom-left", "bottom-right"]
        .some(corner => style.getPropertyValue(`border-${corner}-radius`))
    }
    return Object.fromEntries(properties.filter(hasValue).map(name => [name, null]))
  }

  private advancedOpen = new Map<string, boolean>()

  /** Show the document's theme controls. */
  openDocumentThemeOptions() {
    this.selectTool("Edit", true)
  }

  // Toolbox panes are persistent controls, not transient ribbon popups.
  dismissDrawers() {}

  private rememberAdvancedState = (event: CustomEvent<{open: boolean}>) => {
    const drawer = event.composedPath()[0] as RibbonDrawer
    this.advancedOpen.set(`${drawer.layout}:${drawer.label}`, event.detail.open)
  }

  private renderUniversalStyleDrawer() {
    const style = this.elementStyle
    const disabled = !style.target
    const documentTarget = this.themeTarget
    const advancedProperties = ["background-color", "color", "border-width", "border-radius", "padding", "width", "height", "margin", "opacity", "box-shadow", "filter"]
    const selectionKey = JSON.stringify([this.elementAttributes?.path, style.target])
    const setProperties = this.resettableStyles
    const advancedCount = advancedProperties.filter(name => name === "border-width"
      ? ["border-width", "border-style", "border-color"].some(property => Object.hasOwn(setProperties, property))
      : Object.hasOwn(setProperties, name)).length
    return html`
      <ribbon-drawer label=${documentTarget ? "Theme" : "Style"} .displayLabel=${t(documentTarget ? "Theme" : "Style")}
        icon=${documentTarget ? "Brush" : "Theme"} layout="element-style" show-pane-icon ?expandable=${!documentTarget} .advancedCount=${advancedCount}
        ?theme-primary=${documentTarget}
        ?inert=${disabled} aria-disabled=${disabled ? "true" : "false"}
        style=${disabled ? "opacity: 0.5" : ""}>
        <button type="button" class="style-reset" slot="heading-action" title=${t("Reset styles")} aria-label=${t("Reset styles")}
          ?disabled=${disabled || (documentTarget
            ? !documentThemeProperties.some(name => this.elementStyle.inline[name] || this.documentThemeStyles[name])
            : !(style.hasInlineStyles ?? Object.keys(style.inline).length > 0))}
          @click=${(event: Event) => {
            event.currentTarget!.dispatchEvent(new CustomEvent("element-style-reset", {detail: documentTarget ? {theme: true} : null, bubbles: true, composed: true}))
          }}>${ribbonIcon("Restore")}</button>
        ${documentTarget ? html`<document-theme-presets slot="heading-control" heading .state=${this.elementStyle}></document-theme-presets>
          <document-theme-options .state=${this.elementStyle}></document-theme-options>` : html`<element-style-editor mode="compact" orientation="vertical"
            show-presets .selectionKey=${selectionKey} .propertyNames=${[]} .state=${style}></element-style-editor>`}
        ${this.renderElementLayoutControls()}
        ${!documentTarget ? html`<element-style-editor slot="more" mode="compact" orientation="vertical"
          .selectionKey=${selectionKey}
          .propertyNames=${advancedProperties} .state=${style}></element-style-editor>` : nothing}
      </ribbon-drawer>
    `
  }

  private renderFieldLabel(label: string, hasValue: boolean, clear: () => void, id?: string, disabled = false) {
    return html`<span class="field-label"><span id=${id ?? nothing}>${label}</span>
      <button type="button" class="field-clear" style=${hasValue ? "" : "visibility: hidden"} title=${t("Clear {label}", {label})} aria-label=${t("Clear {label}", {label})}
        ?disabled=${disabled} @click=${clear}>×</button>
    </span>`
  }

  protected get useStyleCombobox() { return true }

  protected renderMediaResourceAttribute(resource: import("../media").TimedMediaResourceType,
    row: import("../media").TimedMediaResourceState, option: MediaAttributeOption) {
    if(resource === "source" && option.name === "src") return this.renderMediaSource(false, row)
    if(option.kind !== "select") return super.renderMediaResourceAttribute(resource, row, option)
    const value = row.attributes[option.name] ?? option.options?.[0]?.value ?? ""
    const options = option.options ?? []
    return html`<div class="media-attribute">${this.renderFieldLabel(option.label, Object.hasOwn(row.attributes, option.name),
      () => this.dispatchMediaResourceAction({action: "set-attribute", resource, index: row.index, expected: row.attributes,
        attribute: option.name, value: null}))}
      <style-combobox .label=${`${resource === "source" ? "Source" : "Track"}: ${option.label}`} .value=${value} .editable=${false}
        .options=${[...(!options.some(item => item.value === value) ? [{value, label: value}] : []), ...options]}
        @combobox-change=${(event: CustomEvent<{value: string}>) => this.dispatchMediaResourceAction({
          action: "set-attribute", resource, index: row.index, expected: row.attributes,
          attribute: option.name, value: event.detail.value || null,
        })}></style-combobox>
    </div>`
  }

  protected renderListNumberInput(name: "start" | "value", value: string, placeholder: string) {
    return html`<style-combobox .showValue=${true} .label=${name === "start" ? "Start at" : "Item number"}
      .value=${value} .placeholder=${placeholder}
      .options=${[{label: "First", value: "1"}, {label: "Second", value: "2"}, {label: "Third", value: "3"}]}
      @combobox-change=${(event: CustomEvent<{value: string}>) => {
        const value = event.detail.value.trim()
        if(!value || Number.isInteger(Number(value))) this.dispatchListAttribute(name, value || null)
      }}></style-combobox>`
  }

  protected renderMediaAttribute(type: MediaType, option: MediaAttributeOption) {
    if(option.kind !== "select") return super.renderMediaAttribute(type, option)
    const fieldLabel = this.renderFieldLabel(option.label, Object.hasOwn(this.media?.attributes ?? {}, option.name),
      () => this.dispatchEvent(new CustomEvent("media-attribute-change", {
        detail: {type, attribute: option.name, value: null}, bubbles: true, composed: true,
      })), `media-label-${option.name}`, !this.mediaSelectionMatches(type))
    if(!option.options?.length || option.options.length > 8 || option.options.some(item => item.label.length > 14)) {
      const active = this.mediaSelectionMatches(type)
      const value = active ? this.media?.attributes[option.name] ?? "" : ""
      const options = option.options ?? []
      return html`<div class="media-attribute">${fieldLabel}
        <style-combobox .label=${`${this.mediaLabel(type)}: ${option.label}`} .editable=${false}
          .value=${value} .disabled=${!active}
          .options=${[...(value && !options.some(item => item.value === value) ? [{value, label: value}] : []), ...options]}
          @combobox-change=${(event: CustomEvent<{value: string}>) => this.dispatchEvent(new CustomEvent("media-attribute-change", {
            detail: {type, attribute: option.name, value: event.detail.value || null}, bubbles: true, composed: true,
          }))}></style-combobox>
      </div>`
    }
    const active = this.mediaSelectionMatches(type)
    const value = active ? this.media?.attributes[option.name] ?? "" : ""
    const columns = Math.min(4, Math.ceil(option.options.length / (option.options.length > 4 ? 2 : 1)))
    return html`<div class="media-attribute">
      ${fieldLabel}
      <div class="specialized-choice-group" ?data-default=${!Object.hasOwn(this.media?.attributes ?? {}, option.name)} style=${`--choice-columns: ${columns}`} role="group" aria-labelledby=${`media-label-${option.name}`}>
        ${option.options.map((item, index) => html`<button type="button"
          ?data-top-right=${index === columns - 1} ?data-bottom-left=${index === Math.floor((option.options!.length - 1) / columns) * columns}
          aria-pressed=${value === item.value} title=${item.label} aria-label=${item.label} ?disabled=${!active}
          @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
          @click=${() => this.dispatchEvent(new CustomEvent("media-attribute-change", {
            detail: {type, attribute: option.name, value: item.value || null}, bubbles: true, composed: true,
          }))}>${renderRibbonOption(option.name, item.value, item.label)}</button>`)}
      </div>
    </div>`
  }

  protected renderWidgetOptionLabel(option: WidgetOptionState, dispatch: (name: string, value: WidgetOptionValue) => void, fieldScope: string) {
    if(option.type === "select" && option.multiple && option.control !== "tree") {
      return super.renderWidgetOptionLabel(option, dispatch, fieldScope)
    }
    return html`<span class="develop-field-label">${this.renderFieldLabel(option.label,
      option.value !== null && option.value !== "" && (!Array.isArray(option.value) || option.value.length > 0),
      () => { if(!option.disabled && !option.readOnly) dispatch(option.name, null) }, `widget-${fieldScope}${option.name}`,
      Boolean(option.disabled || option.readOnly))}</span>`
  }

  protected renderWidgetOptionField(option: WidgetOptionState, dispatch = this.dispatchWidgetOption.bind(this), fieldScope = "") {
    if(option.control || option.unit || option.hidden || option.disabled || option.readOnly) {
      return super.renderWidgetOptionField(option, dispatch, fieldScope)
    }
    if(option.type !== "select" || option.multiple || !option.choices?.length
      || option.choices.length > 8 || option.choices.some(choice => choice.label.length > 14)) {
      return super.renderWidgetOptionField(option, dispatch, fieldScope)
    }
    const fieldLabel = this.renderFieldLabel(option.label,
      option.value !== null && option.value !== "", () => dispatch(option.name, null), `widget-label-${fieldScope}${option.name}`)
    const columns = Math.min(4, Math.ceil(option.choices.length / (option.choices.length > 4 ? 2 : 1)))
    return html`<div class="develop-field" title=${option.description ?? ""}>
      ${fieldLabel}
      <div class="specialized-choice-group widget-option-choices" ?data-default=${option.value === null} style=${`--choice-columns: ${columns}`} role="group" aria-labelledby=${`widget-label-${fieldScope}${option.name}`}>
        ${option.choices.map((choice, index) => html`<button type="button"
          ?data-top-right=${index === columns - 1} ?data-bottom-left=${index === Math.floor((option.choices!.length - 1) / columns) * columns}
          title=${choice.description ?? choice.label} aria-label=${choice.label}
          aria-pressed=${option.value === choice.value}
          @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
          @click=${() => dispatch(option.name, choice.value)}>${choice.label}</button>`)}
      </div>
    </div>`
  }

  private isElementDrawerVisible(localName: string, namespaceURI: string | null | undefined, name?: string) {
    if(namespaceURI === "http://www.w3.org/1999/xhtml" && ["Popup", "Popup Content"].includes(name ?? "")) return true
    return !(namespaceURI === "http://www.w3.org/1999/xhtml"
      && (canonicalMarkName(localName) !== null
        || ["li", "dt", "dd", "caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "summary", "figure", "figcaption"].includes(localName))
      || namespaceURI === MATH_NAMESPACE && localName !== "math"
      || namespaceURI === SVG_NAMESPACE && localName !== "svg")
  }

  override dismissMenus() {
    super.dismissMenus()
    this.renderRoot.querySelectorAll<DistributionControls>("distribution-controls").forEach(control => control.closePopup())
  }

  private hoveredHeading: RibbonDrawer | null = null

  private previewHeading(event: CustomEvent<{hovered: boolean}>, target: {selectionTypes: ElementSelectionType[]} | {path: number[]}) {
    this.hoveredHeading = event.detail.hovered ? event.currentTarget as RibbonDrawer : null
    this.dispatchEvent(new CustomEvent("toolbox-element-hover", {
      detail: this.hoveredHeading ? target : null, bubbles: true, composed: true,
    }))
  }

  private hoveredDistributionBar: DistributionControls | null = null
  private hoveredDistributionTargets: string[] = []

  private previewDistributionBar(bar: DistributionControls | null) {
    this.hoveredDistributionBar = bar
    const targets = bar?.state && !bar.disabled ? [bar.state, ...bar.additionalStates].map(state => state.identity) : []
    if(targets.length === this.hoveredDistributionTargets.length && targets.every((id, i) => id === this.hoveredDistributionTargets[i])) return
    this.hoveredDistributionTargets = targets
    this.dispatchEvent(new CustomEvent("distribution-target-hover", {
      detail: {targets, general: Boolean(bar?.general)}, bubbles: true, composed: true,
    }))
  }

  private renderDistributionBar({elementName = "", targets, general = false}: {
    elementName?: string, targets?: DistributionSelectionState[], general?: boolean
  }) {
    const [state, ...additionalStates] = targets ?? []
    return html`<distribution-controls ?general=${general} .elementName=${elementName}
      @mouseenter=${(event: MouseEvent) => this.previewDistributionBar(event.currentTarget as DistributionControls)}
      @mouseleave=${() => this.previewDistributionBar(null)}
      .state=${targets ? state ?? null : general ? this.distributionGeneral : this.distribution}
      .additionalStates=${additionalStates}
      .insertDragActive=${this.distributionInsertDragActive}
      .items=${this.distributionItems} .pending=${this.distributionPending}
      .disabled=${this.htmlPending || this.historyState.preview !== null}></distribution-controls>`
  }

  private renderSpecializedDrawer(group?: SelectedElementTypeState, listGroups?: SelectedElementTypeState[]) {
    const rootWidget = group ? null : this.rootWidget
    const attributes = group?.element ?? (rootWidget && this.elementAttributes?.localName !== rootWidget.localName ? null : this.elementAttributes)
    const conversions = this.widgetConversion?.sourceId === attributes?.targetId && this.widgetConversion
      ? this.widgetConversionGroups : []
    const conversionPicker = (name: string, icon: string, iconUrl?: string) => conversions.length ? html`
      <ribbon-button slot="heading-label" variant="element-conversion" dropdown-on-click
        label=${name} icon=${icon} icon-url=${iconUrl ?? ""} .submenuGroups=${conversions}></ribbon-button>
    ` : nothing
    const popupPart = attributes && (attributes.name === "Popup" && (attributes.localName === "button" || "popover" in attributes.attributes)
      || attributes.name === "Popup Content") && attributes.path
    if(popupPart) return html`<ribbon-drawer label=${attributes.name} .displayLabel=${t(attributes.name)} icon="Popup" layout="popup"
      .elementCount=${group?.count ?? 1} show-pane-icon selectable-heading data-specialized=${attributes.localName}
      @drawer-heading-hover=${(event: CustomEvent) => this.previewHeading(event, {path: popupPart})}
      @drawer-heading-select=${() => this.dispatchEvent(new CustomEvent("toolbox-element-select", {
        detail: {selectionTypes: [{localName: attributes.localName, namespaceURI: attributes.namespaceURI, path: attributes.path}]},
        bubbles: true, composed: true,
      }))}>
      ${conversionPicker(attributes.name, "Popup")}
      <button type="button" class="style-reset" slot="heading-action" title=${`Delete ${attributes.name}`}
        aria-label=${`Delete ${attributes.name}`} @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
        @click=${() => this.dispatchEvent(new CustomEvent("popup-delete", {
          detail: {path: attributes.path}, bubbles: true, composed: true,
        }))}>${ribbonIcon("Delete")}${t("Delete")}</button>
      ${this.renderDistributionBar({elementName: attributes.name.toLowerCase(), targets: group?.distributions})}
    </ribbon-drawer>`
    let style = group && (isWebsiteType(group.element.localName) || ["td", "th"].includes(group.element.localName))
      ? group.style : this.elementStyle
    const widgetOptions = group ? group.widget : this.widgetOptions
    const singleTarget = Boolean(group?.count === 1 && this.elementAttributes && attributes
      && (attributes.localName === this.elementAttributes.localName && attributes.namespaceURI === this.elementAttributes.namespaceURI
        && JSON.stringify(attributes.path) === JSON.stringify(this.elementAttributes.path)
        || this.elementAttributes.localName === "figure" && attributes.localName === this.media?.type
          && attributes.path?.length === (this.elementAttributes.path?.length ?? 0) + 1
          && JSON.stringify(attributes.path.slice(0, -1)) === JSON.stringify(this.elementAttributes.path)))
    const selectionType: ElementSelectionType | undefined = group ? {
      localName: group.element.localName, namespaceURI: group.element.namespaceURI,
      ...(group.count === 1 && group.element.path && ["Popup", "Popup Content"].includes(group.element.name)
        ? {path: group.element.path} : {}),
      ...(group.count === 1 && group.element.localName.includes("-") ? (group.element.attributes.id
        ? {id: group.element.attributes.id} : group.element.path ? {path: group.element.path} : {}) : {}),
    } : undefined
    const scopeChange = (event: CustomEvent) => {
      if(listGroups && listGroups.length > 1) {
        event.stopPropagation()
        listGroups.forEach(list => this.dispatchEvent(new CustomEvent(event.type, {
          detail: {...event.detail, selectionType: {localName: list.element.localName, namespaceURI: list.element.namespaceURI}},
          bubbles: true, composed: true,
        })))
        return
      }
      if(selectionType) event.detail.selectionType = selectionType
      else if(event.type === "element-style-change" && isWebsiteType(localName)) {
        event.detail.selectionType = {localName, namespaceURI: "http://www.w3.org/1999/xhtml"}
      }
    }
    const dispatchOption = (name: string, value: WidgetOptionValue) => {
      this.dispatchEvent(new CustomEvent("widget-option-change", {
        detail: {name, value, ...(selectionType ? {selectionType} : {})}, bubbles: true, composed: true,
      }))
    }
    const localName = group?.element.localName ?? widgetOptions?.localName ?? (this.graphic?.active ? "svg" : this.math?.active ? "math" : this.table?.active ? (style.target?.localName ?? "table")
      : this.media?.type ?? attributes?.localName ?? style.target?.localName)
    if(this.media && (!group || singleTarget) && ["picture", "img", "video"].includes(localName ?? "")) {
      const probe = document.createElement("span")
      probe.style.cssText = this.media.attributes.style ?? ""
      const inline = {...style.inline}
      delete inline["object-view-box"]
      const value = probe.style.getPropertyValue("object-view-box")
      if(value) inline["object-view-box"] = {value, priority: probe.style.getPropertyPriority("object-view-box") === "important" ? "important" : ""}
      style = {...style, inline, computed: {...style.computed, "object-view-box": "none"}}
    }
    if(!localName || localName === "body" || !group && !rootWidget && style.target?.documentRoot) return nothing
    const namespaceURI = attributes?.namespaceURI ?? style.target?.namespaceURI ?? null
    if(!this.isElementDrawerVisible(localName, namespaceURI, attributes?.name)) return nothing
    const heading = namespaceURI === "http://www.w3.org/1999/xhtml" && /^h[1-6]$/.test(localName)
    const details = namespaceURI === "http://www.w3.org/1999/xhtml" && localName === "details"
    const list = namespaceURI === "http://www.w3.org/1999/xhtml" && (localName === "ul" || localName === "ol")
    const listScopes = listGroups?.map(list => ({localName: list.element.localName, namespaceURI: list.element.namespaceURI}))
      ?? [selectionType ?? {localName, namespaceURI}]
    const headingScopes = listGroups && listGroups.length > 1 ? listScopes : [{localName, namespaceURI,
      ...((group?.count ?? 1) === 1 && attributes?.path ? {path: attributes.path} : {}),
    }]
    const profile = specializedElementStyle(localName)
    const widget = Boolean(widgetOptions || localName.includes("-"))
    if(!profile && !widget && !group && !attributes) return nothing
    const mediaStyles = this.media && ["picture", "img", "video"].includes(localName)
      ? this.media.hasSource === false ? ["object-fit"] : ["object-view-box", "object-fit"] : []
    const primary = (profile?.primary ?? []).filter(name => !mediaStyles.includes(name)
      && !(this.media?.hasSource === false && name === "object-view-box"))
    const advanced = this.media && ["picture", "img"].includes(this.media.type) ? [] : profile?.advanced ?? []
    const definitions = [...specializedStyleDefinitions, ...elementStyleCategories.flatMap(category => [...category.basic, ...category.advanced])]
    const properties = [...new Set([...primary, ...advanced, ...mediaStyles, ...(list ? [listMarkerImageProperty] : [])])]
    const resetStyles = Object.fromEntries(properties.filter(name => Object.hasOwn(style.inline, name)).map(name => [name, null]))
    const groupedWidgetOptions = Boolean(widgetOptions?.groups?.length || [...widgetOptions?.options ?? [], ...widgetOptions?.actions ?? []].some(item => item.group))
    const configuredWidgetOptions = widgetOptions?.options.filter(option => !option.hidden && !option.disabled && !option.readOnly).filter(option => group ? group.configuredWidgetOptions.includes(option.name) : option.value !== null && option.value !== "") ?? []
    const count = [...advanced, ...mediaStyles].filter(name => Object.hasOwn(style.inline, name)).length
      + Object.keys(group ? {} : this.media?.attributes ?? {}).filter(name => name !== "style").length
      + (groupedWidgetOptions ? 0 : widgetOptions?.options.slice(3).filter(option => option.value !== null && option.value !== "").length ?? 0)
    const mediaPrimaryOptions = this.media?.type ? mediaAttributeOptions[this.media.type].filter(option => ["autoplay", "loop", "muted", "allowfullscreen"].includes(option.name)) : []
    const label = heading ? "Heading" : list ? "List" : group ? attributes!.name : widget ? attributes?.name ?? getElementPresentation(localName).name : this.graphic?.active ? "Graphic" : this.math?.active ? "Formula" : this.table?.active && ["table", "td", "th"].includes(localName) ? (localName === "table" ? "Table" : "Table cell")
      : this.media ? this.mediaLabel(this.media.type) : attributes?.name ?? localName
    const tableGroup = this.selectedElementTypes.find(item => item.element.localName === "table")
      ?? this.selectedElementTypes.find(item => ["td", "th"].includes(item.element.localName))
    const tableControls = Boolean(this.table?.active && (group ? group === tableGroup : ["table", "td", "th"].includes(localName)))
    const commands = tableControls || groupedWidgetOptions ? nothing : widgetOptions ? this.renderWidgetOptionsControls(widgetOptions.options.slice(3), dispatchOption,
      {...widgetOptions, actions: widgetOptions.actions.filter(action => !action.buttonGroup)}, selectionType)
      : !group || singleTarget ? this.renderSpecializedCommands(group ? dispatchOption : undefined)
      : nothing
    const hasOptions = advanced.length > 0 || mediaStyles.length > 0 || commands !== nothing
    const icon = heading ? "Heading" : list ? "List" : attributes?.icon ?? label
    const iconUrl = heading || list ? "" : attributes?.iconUrl ?? ""
    return html`<ribbon-drawer label=${label} .displayLabel=${widget ? label : t(label)} icon=${icon} .iconUrl=${iconUrl} layout="element-style"
      .elementCount=${group?.count ?? 1} show-pane-icon selectable-heading ?expandable=${hasOptions} .advancedCount=${count} data-specialized=${localName}
      @drawer-heading-hover=${(event: CustomEvent) => this.previewHeading(event, rootWidget ? {path: rootWidget.path} : {selectionTypes: headingScopes})}
      @drawer-heading-select=${() => rootWidget
        ? this.dispatchEvent(new CustomEvent("breadcrumb-item-select", {detail: {path: rootWidget.path}, bubbles: true, composed: true}))
        : this.dispatchEvent(new CustomEvent("toolbox-element-select", {
        detail: {selectionTypes: headingScopes}, bubbles: true, composed: true,
      }))}
      @element-style-change=${scopeChange} @element-attribute-change=${scopeChange}>
      ${conversionPicker(label, icon, iconUrl)}
      ${attributes ? html`<element-attribute-editor slot="heading-action" language-button .state=${attributes}
        .documentLanguage=${this.documentHead.language}></element-attribute-editor>` : nothing}
      <button type="button" class="style-reset" slot="heading-action" title=${t("Reset element styles")} aria-label=${t("Reset element styles")}
        ?disabled=${!Object.keys(resetStyles).length && !configuredWidgetOptions.length}
        @click=${(event: Event) => {
          if(Object.keys(resetStyles).length) event.currentTarget!.dispatchEvent(new CustomEvent("element-style-change", {
            detail: {styles: resetStyles}, bubbles: true, composed: true,
          }))
          configuredWidgetOptions.forEach(option => dispatchOption(option.name, null))
        }}>${ribbonIcon("Restore")}</button>
      ${tableControls ? html`<div class="table-structure-controls" role="group" aria-label=${t("Table structure")}>${this.renderTableStructureControls()}</div>` : nothing}
      ${details && attributes ? html`<label class="specialized-widget-primary details-open-default">
        <input type="checkbox" data-ribbon-input-persistent .checked=${Object.hasOwn(attributes.attributes, "open")}
          @change=${(event: Event) => (event.currentTarget as HTMLInputElement).dispatchEvent(new CustomEvent("element-attribute-change", {
            detail: {path: attributes.path, targetId: attributes.targetId, localName, namespaceURI,
              name: "open", value: (event.currentTarget as HTMLInputElement).checked ? "" : null},
            bubbles: true, composed: true,
          }))}>${t("Open by default")}
      </label>` : nothing}
      ${heading && this.headingLevelEditable ? html`<div class="specialized-widget-primary heading-level"><div class="develop-field">
        <span class="field-label" id=${`heading-level-${localName}`}>${t("Level")}</span>
        <div class="specialized-choice-group" style="--choice-columns: 3" role="group" aria-labelledby=${`heading-level-${localName}`}>
          ${[1, 2, 3, 4, 5, 6].map(level => html`<button type="button"
            ?data-top-right=${level === 3} ?data-bottom-left=${level === 4}
            aria-label=${t("Heading {level}", {level})} title=${t("Heading {level}", {level})} aria-pressed=${localName === `h${level}`}
            @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
            @click=${() => this.dispatchEvent(new CustomEvent("heading-level-change", {
              detail: {level: `h${level}`, selectionType: selectionType ?? {localName, namespaceURI}},
              bubbles: true, composed: true,
            }))}><span aria-hidden="true">${ribbonIcon(`Heading ${level}`)}</span></button>`)}
        </div>
      </div></div>` : nothing}
      ${list ? html`<div class="specialized-widget-primary list-indent">
        <div class="specialized-choice-group" style="--choice-columns: 2" role="group" aria-label=${t("List indentation")}>
          <button type="button" data-bottom-left aria-label=${t("Dedent")} title=${t("Dedent")}
            @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
            @click=${() => this.dispatchEvent(new CustomEvent("ribbon-button-click", {
              detail: {label: "outdentListItems"}, bubbles: true, composed: true,
            }))}><span aria-hidden="true">${ribbonIcon("ArrowLeft")}</span>${t("Dedent")}</button>
          <button type="button" data-top-right aria-label=${t("Indent")} title=${t("Indent")}
            @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
            @click=${() => this.dispatchEvent(new CustomEvent("ribbon-button-click", {
              detail: {label: "indentListItems"}, bubbles: true, composed: true,
            }))}>${t("Indent")}<span aria-hidden="true">${ribbonIcon("ArrowRight")}</span></button>
        </div>
      </div><div class="specialized-widget-primary list-type"><div class="develop-field">
        <span class="field-label" id=${`list-type-${localName}`}>${t("Type")}</span>
        <div class="specialized-choice-group" style="--choice-columns: 2" role="group" aria-labelledby=${`list-type-${localName}`}>
          ${(["ul", "ol"] as const).map(type => html`<button type="button"
            ?data-top-right=${type === "ol"} ?data-bottom-left=${type === "ul"}
            aria-label=${type === "ul" ? t("List") : t("Enumeration")} title=${type === "ul" ? t("List") : t("Enumeration")}
            aria-pressed=${listScopes.every(scope => scope.localName === type)}
            @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
            @click=${() => this.dispatchEvent(new CustomEvent("list-type-change", {
              detail: {listType: type, selectionTypes: listScopes}, bubbles: true, composed: true,
            }))}><span aria-hidden="true">${ribbonIcon(type === "ul" ? "List" : "Enumeration")}</span></button>`)}
        </div>
      </div></div>` : nothing}
      ${this.media && (!group || singleTarget) ? html`
        ${this.renderMediaSource()}
        ${this.media.type === "video" && this.media.videoPlaybackWarning ? html`<div class="video-playback-warning" role="status">${this.media.videoPlaybackWarning === "unsupported"
          ? t("This browser cannot play this video. Its format or codec may be unsupported. Try a WebM or MP4 version.")
          : t("No video track can be played; only audio may be available. The video codec may be unsupported. Try a WebM or MP4 version.")}</div>` : nothing}
        ${mediaPrimaryOptions.length ? html`<div class="media-toolbox-controls media-primary-options">
          ${mediaPrimaryOptions.map(option => this.renderMediaAttribute(this.media!.type, option))}
        </div>` : nothing}
        <div class="media-toolbox-controls media-alternative-text">
          ${mediaAttributeOptions[this.media.type].filter(option => ["alt", "aria-label"].includes(option.name))
            .map(option => this.renderMediaAttribute(this.media!.type, option))}
        </div>` : nothing}
      ${widgetOptions ? html`<div class="specialized-widget-primary">${groupedWidgetOptions
        ? this.renderWidgetOptionsControls(widgetOptions.options, dispatchOption, widgetOptions, selectionType)
        : html`<div class="widget-options">${widgetOptions.options.slice(0, 3).map(option => this.renderWidgetOptionField(option, dispatchOption, group ? `${widgetOptions.path.join("-")}-` : ""))}</div>
          ${this.renderWidgetActions(widgetOptions.actions.filter(action => action.buttonGroup), selectionType)}`}</div>` : nothing}
      ${rootWidget ? nothing : html`<element-style-editor mode="compact" .definitions=${definitions} .propertyNames=${primary}
        .selectionKey=${JSON.stringify(group ? (listGroups ?? [group]).map(item => [item.element.namespaceURI, item.element.localName, item.element.path, item.count])
          : [[namespaceURI, localName, attributes?.path, 1]])}
        .state=${list ? {...style, target: {...style.target, localName, namespaceURI}} : style}></element-style-editor>`}
      ${this.graphic?.active && localName === "svg" && (!group || singleTarget) ? this.renderGraphicAlternativeTextField() : nothing}
      ${this.renderDistributionBar({elementName: widget ? label : label.toLowerCase(), targets: group?.distributions})}
      ${hasOptions ? html`<div slot="more" class="specialized-options">
        ${advanced.length ? html`<element-style-editor mode="compact" dense-choices .definitions=${definitions} .propertyNames=${advanced} .state=${style}></element-style-editor>` : nothing}
        ${commands}
        ${mediaStyles.length ? html`<element-style-editor mode="compact" dense-choices .definitions=${definitions} .propertyNames=${mediaStyles} .state=${style}></element-style-editor>` : nothing}
        ${this.media?.type === "video" && (!group || singleTarget) ? this.renderMediaSource(true) : nothing}
      </div>` : nothing}
    </ribbon-drawer>`
  }

  private renderMediaSource(cover = false, resource?: import("../media").TimedMediaResourceState) {
    const media = this.media!
    const type = media.type
    const attribute = cover ? "poster" : mediaSourceAttribute(type)
    const source = resource ? resource.attributes.src || "" : cover ? media.attributes.poster || "" : media.attributes[attribute] || media.sources?.find(row => row.attributes.src)?.attributes.src || media.attributes.srcset || media.attributes.srcdoc || ""
    const current = (resource ? resource.sourceLabel : cover ? media.cover?.label : media.sourceLabel) ?? (source.startsWith("data:") || source.startsWith("blob:") ? `${cover ? "Image" : this.mediaLabel(type)} file` : media.attributes.srcdoc && !resource ? "HTML document" : source)
    const sourceKind = resource ? resource.sourceKind : cover ? media.cover?.kind : media.sourceKind
    const inputType = cover ? "picture" : type
    const label = resource ? "Source URL" : cover ? "Cover image" : "Source"
    const id = resource ? `media-source-${resource.index}-url` : cover ? "media-cover-url" : "media-source-url"
    const sourceIcon = sourceKind === "capture" ? "Capture screen" : sourceKind === "recording" ? "Record"
      : sourceKind === "file" || source.startsWith("data:") || source.startsWith("blob:") ? "Select file" : "Link"
    const action = (label: string) => this.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label}, bubbles: true, composed: true,
    }))
    const resourceAction = (action: string, extra: Record<string, unknown> = {}) => this.dispatchMediaResourceAction({
      action, resource: "source", index: resource!.index, expected: resource!.attributes, ...extra,
    })
    return html`<div class="media-source" data-cover=${cover}>
      <div class="media-source-label"><label for=${id}>${label}</label>
        ${!cover && !resource ? html`<media-source-info></media-source-info>` : nothing}
        ${!cover && !resource && media.sourceSize !== undefined && media.sourceSize > 50 * 1024 * 1024 ? html`<button type="button" class="large-source-warning" aria-label=${t("Large source file warning")} aria-describedby="large-source-warning-message">!
          <span id="large-source-warning-message" class="large-source-warning-bubble" role="tooltip">${t("Large source files can lead to performance issues for readers")}</span>
        </button>` : nothing}
      </div>
      <div class="media-source-controls">
        <div class="specialized-choice-group media-source-buttons" style=${`--choice-columns: ${1 + mediaCaptureOptions(inputType).length}`} role="group" aria-label=${`${label} input`}>
          <button type="button" aria-label=${t("Select file")} title=${t("Open file")} @click=${() => resource ? resourceAction("pick-file") : action(cover ? "selected-media-cover-file" : "selected-media-file")}>
            <span class="icon">${ribbonIcon("Select file")}</span><span class="label">${t("File")}</span>
          </button>
          ${mediaCaptureOptions(inputType).map(option => html`<button type="button" aria-label=${option.label} title=${option.label}
            @click=${() => resource ? resourceAction("capture", {mode: option.mode}) : action(`${cover ? "selected-media-cover-capture" : "selected-media-capture"}:${option.mode}`)}>
            <span class="icon">${ribbonIcon(option.label)}</span><span class="label">${option.label === "Record" ? t("Record") : t("Capture")}</span>
          </button>`)}
        </div>
        <div class="media-source-field"
          @dragover=${(event: DragEvent) => {
            const data = event.dataTransfer
            if(!data || !data.types.includes("Files") && !Array.from(data.items).some(item => item.kind === "file")) return
            event.preventDefault()
            event.stopPropagation()
            event.dataTransfer.dropEffect = "copy"
          }}
          @drop=${(event: DragEvent) => {
            const file = event.dataTransfer?.files[0]
            if(!file) return
            event.preventDefault()
            event.stopPropagation()
            if(resource) resourceAction("set-file", {file})
            else this.dispatchEvent(new CustomEvent("media-file-drop", {
              detail: {type, file, attribute: cover ? "poster" : undefined}, bubbles: true, composed: true,
            }))
          }}>
          ${source ? ribbonIcon(sourceIcon) : nothing}
          <input id=${id}
            inputmode="url" spellcheck="false" autocapitalize="off" data-ribbon-input-persistent aria-label=${`${resource ? "Source" : this.mediaLabel(type)}: ${label}`}
            placeholder="https://…" .value=${current} title=${current}
            @input=${this.clearMediaSourceError}
            @change=${(event: Event) => {
              if((event.currentTarget as HTMLInputElement).value === current) return
              if(resource) resourceAction("set-attribute", {attribute: "src", value: normalizeURLInput((event.currentTarget as HTMLInputElement).value) || null})
              else this.dispatchMediaAttribute(type, {name: attribute, label, kind: "url"}, event)
            }}>
          ${source ? html`<button type="button" aria-label=${resource ? t("Remove source URL") : cover ? t("Remove cover image") : t("Remove source")} title=${resource ? t("Remove source URL") : cover ? t("Remove cover image") : t("Remove source")} @click=${() => resource
            ? resourceAction("set-attribute", {attribute: "src", value: null})
            : cover ? this.dispatchEvent(new CustomEvent("media-attribute-change", {detail: {type, attribute: "poster", value: null}, bubbles: true, composed: true}))
            : action("remove-media-source")}>×</button>` : nothing}
        </div>
      </div>
    </div>`
  }

  private renderSpecializedCommands(dispatchOption?: (name: string, value: WidgetOptionValue) => void) {
    if(this.widgetOptions) return this.renderWidgetOptionsControls(this.widgetOptions.options.slice(3), dispatchOption)
    if(this.graphic?.active) {
      const captured = Boolean(this.graphic.capture)
      const count = this.graphic.selectionCount ?? (this.graphic.shape ? 1 : 0)
      return html`<div class="specialized-commands">
        <ribbon-button label="Import graphic" action="import-graphic" icon="Upload"></ribbon-button>
        <ribbon-button label="Save graphic" action="save-graphic" icon="Download"></ribbon-button>
        ${this.renderGraphicArrangeControls(count, count > 0, captured)}
        ${["grid", "snap", "guides"].map(option => html`<ribbon-button label=${option[0].toUpperCase() + option.slice(1)}
          action=${`toggle-graphic-option:${option}`} toggle .active=${this.graphic?.options?.[option as "grid" | "snap" | "guides"] ?? true}
          ?disabled=${!captured}></ribbon-button>`)}
        <ribbon-button label="Zoom" icon="Zoom" .dropdown=${this.renderGraphicViewportDropdown()} ?disabled=${!captured}></ribbon-button>
        <ribbon-button label="Fit" action="navigate-graphic:fit-content" icon="Fullscreen" ?disabled=${!captured}></ribbon-button>
      </div>`
    }
    if(this.table?.active) return nothing
    if(this.media) {
      return html`<div class="specialized-commands media-toolbox-controls">
        ${this.renderTimedMediaResources()}
        ${this.renderImageMapControls()}
      </div>`
    }
    if(this.listType === "ol") return this.renderListControls()
    if(this.sectionSelected && this.sectionType === "blockquote") return html`<div class="specialized-commands">${this.renderQuoteControls()}</div>`
    return nothing
  }

  private setShapePaint(name: keyof GraphicShapePaint, value: string) {
    if(!this.graphic?.active || this.graphic.mode && this.graphic.mode !== "select") return
    const count = this.graphic.selectionCount ?? (this.graphic.shape ? 1 : 0)
    if(count > 0) {
      if(name === "fill") {
        const fill = this.graphic.parameters?.fill
        if(value !== "none") this.selectedShapeFillColor = value
        else if(fill && fill !== "none") this.selectedShapeFillColor = fill
      }
      this.dispatchGraphicParameterValue(name, value)
      return
    }
    if(!this.graphic.capture) return
    if(name === "fill" && value !== "none") this.shapeFillColor = value
    this.shapePaint = {...this.shapePaint, [name]: value}
    this.dispatchEvent(new CustomEvent("shape-paint-change", {
      detail: {paint: {...this.shapePaint}}, bubbles: true, composed: true,
    }))
  }

  private renderShapeDrawer() {
    if(!this.graphic?.active || this.graphic.mode && this.graphic.mode !== "select") return nothing
    const count = this.graphic.selectionCount ?? (this.graphic.shape ? 1 : 0)
    const selected = count > 0
    const fillUnavailable = selected && (this.graphic.shape === "freehand" || ["polyline", "bezier"].includes(this.graphic.shape ?? "") && this.graphic.parameters?.closed !== "true")
    const disabled = !selected && !this.graphic.capture
    const type = this.graphic.shape === "connector" && this.graphic.parameters?.routing === "curved" ? "curved-connector" : this.graphic.shape
    const option = selected && type ? graphicShapeOptions.find(option => option.type === type) : undefined
    const shapeName = this.graphic.shape
      ? this.graphic.shape[0].toUpperCase() + this.graphic.shape.slice(1).replaceAll("-", " ") : "Shape"
    const label = !selected ? "Shape" : count > 1 ? "Shapes" : option?.label ?? shapeName
    const paint = selected ? {
      fill: this.graphic.parameters?.fill ?? defaultGraphicShapePaint.fill,
      stroke: this.graphic.parameters?.stroke ?? defaultGraphicShapePaint.stroke,
      "stroke-width": this.graphic.parameters?.["stroke-width"] ?? defaultGraphicShapePaint["stroke-width"],
      opacity: this.graphic.parameters?.opacity ?? defaultGraphicShapePaint.opacity,
    } : this.shapePaint
    const fillColor = paint.fill === "none" ? (selected ? this.selectedShapeFillColor : this.shapeFillColor) : paint.fill
    return html`<ribbon-drawer label=${label} icon=${option?.icon ?? "Shape"} icon-path=${option?.path ?? nothing}
      layout="shape-paint" show-pane-icon .elementCount=${count > 1 ? count : 1}>
      <div class="shape-paint-controls" role="group" aria-label=${selected ? t("Selected shape style") : t("New shape style")}>
        ${fillUnavailable ? nothing : html`
        <div class="shape-fill-field"><span>${t("Fill")}</span><span class="shape-color-control" role="group" aria-label=${t("Fill color")}>
          <input type="color" aria-label=${t("Shape key fill color")} data-ribbon-input-persistent
            .value=${/^#[0-9a-f]{6}$/i.test(fillColor) ? fillColor : "#ffffff"} ?disabled=${disabled}
            @input=${(event: Event) => this.setShapePaint("fill", (event.target as HTMLInputElement).value)}>
          <button type="button" aria-label=${t("No fill")} title=${t("No fill")} aria-pressed=${String(paint.fill === "none")} ?disabled=${disabled}
            @pointerdown=${(event: PointerEvent) => event.preventDefault()}
            @click=${() => this.setShapePaint("fill", paint.fill === "none" ? fillColor : "none")}>∅</button>
        </span></div>
        `}
        <label><span>${t("Stroke")}</span><span class="shape-color-control"><input type="color" aria-label=${t("Shape key stroke color")} data-ribbon-input-persistent
          .value=${/^#[0-9a-f]{6}$/i.test(paint.stroke) ? paint.stroke : "#334155"} ?disabled=${disabled}
          @input=${(event: Event) => this.setShapePaint("stroke", (event.target as HTMLInputElement).value)}></span></label>
        <label><span>${t("Width")}</span>${this.renderOptionSelect("Shape key stroke width", paint["stroke-width"],
          [...new Set(["0", "1", "2", "4", "6", "8", "12", paint["stroke-width"]])].map(width => ({value: width, label: width === "0" ? "None" : width})),
          disabled, value => this.setShapePaint("stroke-width", value))}</label>
        <label><span>${t("Opacity")}</span>${this.renderOptionSelect("Shape key opacity", paint.opacity,
          [...new Set(["1", "0.75", "0.5", "0.25", paint.opacity])].map(opacity => ({value: opacity, label: `${Number(opacity) * 100}%`})),
          disabled, value => this.setShapePaint("opacity", value))}</label>
        ${count === 1 && this.graphic.capture && this.graphic.canConvertToConnector ? html`
          <ribbon-button label="Convert to connector" icon="Connector" @ribbon-button-click=${(event: Event) => {
            event.stopPropagation()
            this.dispatchGraphicParameterValue("convert-to-connector", "true")
          }}></ribbon-button>
        ` : nothing}
      </div>
      ${count === 1 && this.graphic.shape === "connector"
        ? this.renderGraphicConnectorControls(false, {endings: true})
        : nothing}
    </ribbon-drawer>`
  }

  private renderDocumentDrawer() {
    const fields = ["title", "author", "license", "language", "description", "keywords"] as const satisfies readonly DocumentHeadField[]
    const configured = fields.filter(field => this.documentHead[field])
    const captions = this.documentHead.captionEnumeration
    const hasCaptions = Boolean(captions && (captions.figure.enabled || captions.table.enabled))
    const resettableLayout = this.documentLayout.mode !== "document" && this.documentLayout.canConvert
    const advancedCount = Number(Boolean(this.documentHead.description)) + Number(Boolean(this.documentHead.keywords)) + Number(hasCaptions)
    return html`<ribbon-drawer label="Document" .displayLabel=${t("Document")} icon="Document" layout="element-style" show-pane-icon selectable-heading expandable
      @drawer-heading-hover=${(event: CustomEvent) => this.previewHeading(event, {path: this.selectionPath[0]?.path ?? []})}
      @drawer-heading-select=${() => this.dispatchEvent(new CustomEvent("breadcrumb-item-select", {
        detail: this.selectionPath[0] ?? {path: [], name: "Document"}, bubbles: true, composed: true,
      }))}
      data-specialized="document" .advancedCount=${advancedCount}>
      <button type="button" class="style-reset document-reset" slot="heading-action" title=${t("Reset document options")} aria-label=${t("Reset document options")}
        ?disabled=${!configured.length && !hasCaptions && !resettableLayout}
        @click=${() => {
          configured.forEach(field => this.dispatchEvent(new CustomEvent("document-head-action", {
            detail: {type: "setDocumentHeadField", field, value: ""}, bubbles: true, composed: true,
          })))
          if(hasCaptions) {
            const value = defaultCaptionEnumeration()
            value.figure.enabled = value.table.enabled = false
            this.dispatchEvent(new CustomEvent("document-head-action", {
              detail: {type: "setCaptionEnumeration", value}, bubbles: true, composed: true,
            }))
          }
          if(resettableLayout) this.selectDocumentLayout("document")
        }}>${ribbonIcon("Restore")}</button>
      <div class="specialized-options document-primary">
      <document-head-editor mode="common" expanded compact .state=${this.documentHead}></document-head-editor>
          <div class="document-layout-controls">
            <div class="document-layout-choices" role="group" aria-label=${t("Layouts")}>
              ${renderLayoutCards(this.widgetLayouts, this.documentLayout, this.historyState.preview !== null || this.htmlPending,
                detail => this.dispatchEvent(new CustomEvent("document-layout-change", {detail, bubbles: true, composed: true})))}
            </div>
            ${this.documentLayoutError ? html`<p class="document-layout-error" role="alert">${this.documentLayoutError}</p>` : nothing}
          </div>
      </div>
      ${this.renderDistributionBar({general: true})}
      <div slot="more" class="specialized-options document-options">
        <document-head-editor mode="advanced" compact .state=${this.documentHead}></document-head-editor>
      </div>
    </ribbon-drawer>`
  }

  protected renderDrawers(): TemplateResult<1>[] {
    if(this.activeTool === "Edit" && this.documentSelected) {
      const widget = this.rootWidget ? this.renderSpecializedDrawer() : nothing
      return widget === nothing ? [this.renderDocumentDrawer()] : [this.renderDocumentDrawer(), widget]
    }
    if(this.activeTool === "Edit" && this.selectedElementTypes.length) {
      const lists = this.selectedElementTypes.filter(group => group.element.namespaceURI === "http://www.w3.org/1999/xhtml"
        && (group.element.localName === "ul" || group.element.localName === "ol"))
      return this.selectedElementTypes.map(group => {
        if(!lists.includes(group)) return this.renderSpecializedDrawer(group)
        if(group !== lists[0]) return nothing
        const attributes = Object.fromEntries(Object.entries(group.element.attributes)
          .filter(([name, value]) => lists.every(list => list.element.attributes[name] === value)))
        return this.renderSpecializedDrawer({...group,
          distributions: lists.flatMap(list => list.distributions ?? []),
          count: lists.reduce((count, list) => count + list.count, 0),
          element: {...group.element, attributes},
          styleProperties: [...new Set(lists.flatMap(list => list.styleProperties))],
        }, lists)
      })
        .filter((drawer): drawer is TemplateResult<1> => drawer !== nothing)
    }
    const specialized = this.activeTool === "Edit" && !this.documentSelected ? this.renderSpecializedDrawer() : nothing
    const drawers: TemplateResult<1>[] = specialized !== nothing
      ? [specialized]
      : super.renderDrawers().filter((drawer): drawer is TemplateResult<1> => drawer !== nothing)
    return drawers
  }

  private renderElementLayoutControls() {
    const style = ["td", "th"].includes(this.elementStyle.target?.localName ?? "")
      ? this.table?.layout ?? this.elementStyle : this.elementStyle
    const target = style.target
    if(this.activeTool !== "Edit" || this.documentSelected) return nothing
    if(target?.popupRole) return nothing
    if(!target?.fillViewport && (target?.documentRoot || target?.localName === "body")) return this.selectedElementTypes.length
      ? html`<div class="layout-action-controls float-action-controls">${this.renderAttributionButton()}</div>` : nothing
    if(["td", "th"].includes(target?.localName ?? "")) return nothing
    const float = target?.float ?? floatSideFromStyles(style.computed.float || "none", {
      getPropertyValue: name => style.inline[name]?.value ?? "",
    })
    const canPin = float === "far-left" || float === "far-right"
    const spatial = ["canvas", "slides"].includes(this.documentLayout.mode) || style.context.positioning && !target?.fillViewport
    const captionPosition = this.captionPosition ?? (this.boardLayout || spatial && this.documentLayout.mode !== "canvas"
      ? null : this.table?.hasCaption ? "above" : this.figure?.hasCaption ? "below" : "none")
    const captionDisabled = Boolean(target?.fillViewport) || captionPosition === null || this.historyState.preview !== null || this.htmlPending
    const hasCaption = captionPosition === "above" || captionPosition === "below"
    const captionPlacement = captionPosition === "above" ? "above" : "below"
    const alignment = target?.alignment ?? "center"
    const defaultPlacement = !target?.float && !style.inline.float
      && !["margin", "margin-left", "margin-right", "margin-inline", "margin-inline-start", "margin-inline-end"].some(name => style.inline[name])
    const placements: {side: FloatSide, alignment?: "left" | "center" | "right", label: string}[] = [
      {side: "far-left", label: "Float left"},
      ...(["left", "center", "right"] as const).map(alignment => ({side: "none" as const, alignment, label: `No float, align ${alignment}`})),
      {side: "far-right", label: "Float right"},
    ]
    return html`
        <div class="layout-action-controls float-action-controls">
          ${this.documentLayout.mode === "document" && !spatial ? html`
          <fieldset class="viewport-placement" ?disabled=${Boolean(target?.fillViewport)}>
          <span class="float-placement-label caption-label-row">${t("Placement")}
            <label class="float-full-width"><input type="checkbox" .checked=${live(Boolean(target?.fullWidth))}
              ?disabled=${!target?.canFullWidth && !target?.fullWidth || this.historyState.preview !== null || this.htmlPending}
              @change=${(event: Event) => this.dispatchEvent(new CustomEvent("layout-action", {
                detail: {type: "setFullWidth", enabled: (event.currentTarget as HTMLInputElement).checked}, bubbles: true, composed: true,
              }))}>${t("Full width")}</label>
            <label class="float-pin"><input type="checkbox" .checked=${live(canPin && Boolean(target?.floatSticky))}
              ?disabled=${!canPin || this.historyState.preview !== null || this.htmlPending}
              @change=${(event: Event) => this.dispatchEvent(new CustomEvent("layout-action", {
                detail: {type: "setFloatSticky", enabled: (event.currentTarget as HTMLInputElement).checked}, bubbles: true, composed: true,
              }))}>${t("Pin")}</label>
          </span>
          <div class="float-button-group" ?data-default=${defaultPlacement} role="group" aria-label=${t("Placement")}>
            <button type="button" class="float-move" aria-label=${t("Move down")} title=${t("Move down")}
              ?disabled=${!target?.canMoveDown || this.historyState.preview !== null || this.htmlPending}
              @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
              @click=${() => this.dispatchEvent(new CustomEvent("layout-action", {detail: {type: "moveFloat", direction: "down"}, bubbles: true, composed: true}))}>${ribbonIcon("ArrowDown")}</button>
            ${placements.map(placement => html`<button type="button"
              aria-label=${placement.label} aria-pressed=${float === placement.side && (!placement.alignment || alignment === placement.alignment)}
              title=${placement.label}
              ?disabled=${this.historyState.preview !== null || this.htmlPending}
              @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
              @click=${(event: Event) => {
                this.dispatchEvent(new CustomEvent("layout-action", {
                  detail: {type: "setFloat", side: placement.side, ...(placement.alignment ? {alignment: placement.alignment} : {})}, bubbles: true, composed: true,
                }))
                const info = (event.currentTarget as HTMLElement).querySelector<FloatInfo>("float-info")
                info?.showBriefly()
              }}>${placement.alignment ? unsafeSVG(floatNoneIconSource(placement.alignment)) : ribbonIcon(placement.side === "far-left" ? "Float left" : "Float right")}
                ${(placement.side === "far-left" && style.context.floatLeftForcedRight)
                  || (placement.side === "far-right" && style.context.floatRightInFlow)
                  ? html`<float-info .side=${placement.side === "far-right" ? "right" : "left"} .badge=${float === placement.side}></float-info>` : nothing}
              </button>`)}
            <button type="button" class="float-move" aria-label=${t("Move up")} title=${t("Move up")}
              ?disabled=${!target?.canMoveUp || this.historyState.preview !== null || this.htmlPending}
              @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
              @click=${() => this.dispatchEvent(new CustomEvent("layout-action", {detail: {type: "moveFloat", direction: "up"}, bubbles: true, composed: true}))}>${ribbonIcon("ArrowUp")}</button>
          </div>
          </fieldset>
          ` : nothing}
          ${spatial ? html`
          <span class="float-placement-label">${t("Placement")}</span>
          <div class="float-button-group placement-action-group" role="group" aria-label=${t("Placement")}>
            ${([
              {direction: "front", label: "Move to front", icon: "Bring to front", enabled: target?.placement?.canMoveUp},
              {direction: "up", label: "Move up", icon: "Bring forward", enabled: target?.placement?.canMoveUp},
              {direction: "down", label: "Move down", icon: "Send backward", enabled: target?.placement?.canMoveDown},
              {direction: "back", label: "Move to back", icon: "Send to back", enabled: target?.placement?.canMoveDown},
            ] as const).map(({direction, label, icon, enabled}) => html`<button type="button" aria-label=${label} title=${label}
              ?disabled=${!enabled || this.historyState.preview !== null || this.htmlPending}
              @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
              @click=${() => this.dispatchEvent(new CustomEvent("layout-action", {
                detail: {type: "movePlacement", direction}, bubbles: true, composed: true,
              }))}>${ribbonIcon(icon)}</button>`)}
          </div>
          <span class="float-placement-label">${t("Grouping")}</span>
          <div class="float-button-group placement-action-group" role="group" aria-label=${t("Grouping")}>
            ${([
              {mode: "group", label: "Group", icon: "Group", enabled: target?.spatialGrouping?.canGroup},
              {mode: "ungroup", label: "Ungroup", icon: "NoGroup", enabled: target?.spatialGrouping?.canUngroup},
            ] as const).map(({mode, label, icon, enabled}) => html`<button type="button" aria-label=${label} title=${label}
              ?disabled=${!enabled || this.historyState.preview !== null || this.htmlPending}
              @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
              @click=${() => this.dispatchEvent(new CustomEvent("layout-action", {
                detail: {type: "setSpatialGrouping", mode}, bubbles: true, composed: true,
              }))}>${ribbonIcon(icon)}</button>`)}
          </div>
          ` : nothing}
          ${this.boardLayout && target?.grouping ? html`
          <span class="float-placement-label">${t("Grouping")}</span>
          <div class="float-button-group grouping-button-group" ?data-default=${!target.grouping.grouped} role="group" aria-label=${t("Grouping")}>
            ${([
              {mode: "none", label: "No group", icon: "NoGroup", enabled: target.grouping.canUngroup, pressed: !target.grouping.grouped},
              {mode: "left", label: "Join group to the left", icon: "ArrowLeft", enabled: target.grouping.canJoinLeft},
              {mode: "new", label: "Create new group", icon: "Group", enabled: target.grouping.canCreate, pressed: target.grouping.grouped},
              {mode: "right", label: "Join group to the right", icon: "ArrowRight", enabled: target.grouping.canJoinRight},
            ] as const).map(({mode, label, icon, enabled, ...state}) => html`<button type="button" class=${`grouping-${mode}`}
              aria-label=${label} title=${label} aria-pressed=${"pressed" in state ? state.pressed : nothing}
              ?disabled=${!enabled || this.historyState.preview !== null || this.htmlPending}
              @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
              @click=${() => this.dispatchEvent(new CustomEvent("layout-action", {
                detail: {type: "setBoardGrouping", mode}, bubbles: true, composed: true,
              }))}>${ribbonIcon(icon)}</button>`)}
          </div>` : nothing}
          ${!["hr", "h1", "h2", "h3", "h4", "h5", "h6"].includes(target?.localName ?? "") ? html`
          <div class="caption-actions">
            <span class="float-placement-label caption-label-row">${this.renderFieldLabel(t("Caption"), hasCaption,
              () => this.dispatchEvent(new CustomEvent("layout-action", {
                detail: {type: "setCaption", position: "none"}, bubbles: true, composed: true,
              })), undefined, captionDisabled)}
              <label class="caption-top"><input type="checkbox" .checked=${captionPosition === "above"}
                ?disabled=${!hasCaption || captionDisabled}
                @change=${(event: Event) => this.dispatchEvent(new CustomEvent("layout-action", {
                  detail: {type: "setCaption", position: (event.currentTarget as HTMLInputElement).checked ? "above" : "below"}, bubbles: true, composed: true,
                }))}>${t("Top")}</label>
            </span>
            <div class="float-button-group caption-button-group" ?data-default=${!hasCaption} role="group" aria-label=${t("Caption")} aria-disabled=${captionDisabled}>
              <button type="button" class="caption-none" aria-label=${t("No caption")} title=${t("No caption")} aria-pressed=${captionPosition === "none"}
                ?disabled=${captionDisabled}
                @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
                @click=${() => this.dispatchEvent(new CustomEvent("layout-action", {
                  detail: {type: "setCaption", position: "none"}, bubbles: true, composed: true,
                }))}>${this.captionIcon("none")}</button>
              ${(["left", "center", "right"] as const).map(alignment => html`<button type="button"
                class=${`caption-${captionPlacement}-${alignment}`}
                aria-label=${t("Caption {position}, align {alignment}", {position: t(captionPlacement), alignment: t(alignment)})}
                title=${t("Caption {position}, align {alignment}", {position: t(captionPlacement), alignment: t(alignment)})}
                aria-pressed=${hasCaption && (this.captionAlignment ?? "left") === alignment}
                ?disabled=${captionDisabled}
                @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
                @click=${() => this.dispatchEvent(new CustomEvent("layout-action", {
                  detail: {type: "setCaption", position: captionPlacement, alignment}, bubbles: true, composed: true,
                }))}>${this.captionIcon(captionPlacement, alignment)}</button>`)}
            </div>
            ${target?.fillViewport ? nothing : this.renderAttributionButton()}
          </div>` : nothing}
          ${this.layoutError ? html`<p class="document-layout-error" role="alert">${this.layoutError}</p>` : ""}
        </div>
    `
  }

  private renderAttributionButton() {
    return html`<button type="button" class="attribution-field" aria-haspopup="dialog"
      ?disabled=${this.historyState.preview !== null || this.htmlPending}
      @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
      @click=${() => this.dispatchEvent(new CustomEvent("layout-action", {
        detail: {type: "openAttribution"}, bubbles: true, composed: true,
      }))}>${join(t("License/Credit...").split("/"), html`/<wbr>`)}</button>`
  }

  private captionIcon(position: "none" | "above" | "below", alignment: "left" | "center" | "right" = "left") {
    return unsafeSVG(captionIconSource(position, alignment))
  }

  private selectDocumentLayout(mode: DocumentLayoutMode) {
    this.dispatchEvent(new CustomEvent("document-layout-change", {detail: {mode}, bubbles: true, composed: true}))
  }

  selectTool(tool: ToolboxTool | null, expand = false) {
    if(tool && (this.preview ? tool !== "Feedback" : tool === "Feedback")) return
    if(tool === "AI" && this.disableAI) return
    if(tool === "Style" && !this.showStyleToolbox) return
    const nextTool = tool
    if(this.htmlPending && nextTool !== "Edit") return
    if(this.activeTool === nextTool && !(expand && this.collapsed)) return
    if(nextTool === null) this.advancedOpen.clear()
    const previousMenu = this.activeMenu
    this.activeTool = nextTool
    if(nextTool) {
      this.activeMenu = nextTool === "Review" || nextTool === "AI" || nextTool === "Feedback" ? "Edit" : nextTool
      if(nextTool !== "Feedback" && nextTool !== "AI" && (nextTool !== "Style" || previousMenu === nextTool)) {
        this.dispatchEvent(new Event("element-style-state-request", {bubbles: true, composed: true}))
      }
    }
    this.dispatchEvent(new CustomEvent<{tool: ToolboxTool | null}>("toolbox-change", {
      detail: {tool: nextTool},
      bubbles: true,
      composed: true,
    }))
  }

  private renderReviewFooter() {
    const tab = (label: string, icon: string, open: boolean, event: string) => html`
      <button type="button" class=${event === "versions-console-change" ? "versions-console-toggle" : "checks-panel-toggle"} aria-label=${label} title=${label}
        aria-pressed=${open} ?disabled=${this.htmlPending}
        @click=${() => this.toggleReviewPanel(event, !open)}>${ribbonIcon(icon)}<span>${label}</span></button>
    `
    return html`<footer class="edit-mode-footer">
      <div class="review-panel-controls" role="group" aria-label=${t("Review panels")}>
        ${tab("Versions", "History", this.versionsOpen, "versions-console-change")}
        ${this.hasLocalPackages ? tab("Checks & Tests", "Develop", this.checksOpen, "checks-panel-change") : nothing}
      </div>
    </footer>`
  }

  private toggleReviewPanel(type: string, enabled: boolean) {
    this.dispatchEvent(new CustomEvent(type, {detail: {enabled}, bubbles: true, composed: true}))
  }

  protected willUpdate(changed: Map<string, unknown>) {
    super.willUpdate(changed)
    if(changed.has("collapsed") && this.collapsed) this.dismissMenus()
    if(changed.has("preview")) {
      if(this.preview) {
        this.normalTool = this.activeTool === "Feedback" ? null : this.activeTool
        this.selectTool(null)
      }
      else if(changed.get("preview") === true) this.selectTool(this.normalTool)
    }
    if(changed.has("feedbackActive") && !this.feedbackActive) {
      this.feedbackDraft = ""
      this.feedbackParticipant = ""
      this.feedbackError = ""
    }
    if(this.disableAI && this.activeTool === "AI") this.selectTool(null)
    if(changed.has("activeTool") && this.activeTool === null) this.advancedOpen.clear()
    if(!this.showStyleToolbox && this.activeTool === "Style") {
      this.selectTool(null)
      this.activeMenu = "Edit"
    }
  }

  protected updated(changed: Map<string, unknown>) {
    super.updated(changed)
    // A selection change can retarget or remove a drawer without a mouseleave.
    if(this.hoveredHeading && (!this.hoveredHeading.isConnected || this.collapsed)) {
      this.hoveredHeading = null
      this.dispatchEvent(new CustomEvent("toolbox-element-hover", {detail: null, bubbles: true, composed: true}))
    }
    if(this.hoveredDistributionBar) {
      this.previewDistributionBar(this.hoveredDistributionBar.isConnected && !this.collapsed ? this.hoveredDistributionBar : null)
    }
    if(changed.has("documentRecoveryNoticeOpen")) {
      if(this.documentRecoveryNoticeOpen) window.addEventListener("resize", this.positionDocumentRecoveryNotice)
      else window.removeEventListener("resize", this.positionDocumentRecoveryNotice)
    }
    this.positionDocumentRecoveryNotice()
    if(this.activeTool !== "Review") {
      this.revealedHoveredIssueId = null
    }
    else if(changed.has("activeTool") || changed.has("proofreadingState")) {
      const issueId = this.proofreadingState.hoveredIssueId
      if(!issueId) this.revealedHoveredIssueId = null
      if(issueId && issueId !== this.revealedHoveredIssueId) {
        const scrollArea = this.renderRoot.querySelector<HTMLElement>(".proofreading-content")
        const issueIndex = this.proofreadingState.issues.findIndex(issue => issue.id === issueId)
        const card = issueIndex < 0 ? null : scrollArea?.querySelectorAll<HTMLElement>(".proofreading-card")[issueIndex] ?? null
        if(scrollArea && card) {
          const areaBounds = scrollArea.getBoundingClientRect()
          const cardBounds = card.getBoundingClientRect()
          if(cardBounds.top < areaBounds.top) scrollArea.scrollTop += cardBounds.top - areaBounds.top
          else if(cardBounds.bottom > areaBounds.bottom) scrollArea.scrollTop += cardBounds.bottom - areaBounds.bottom
          this.revealedHoveredIssueId = issueId
        }
      }
    }
    if(changed.has("activeTool")) {
      if(changed.get("activeTool") === "Review" && this.activeTool !== "Review") {
        this.dispatchEvent(new Event("history-preview-clear", {bubbles: true, composed: true}))
      }
    }
    this.renderRoot.querySelectorAll<RibbonDrawer>("ribbon-drawer").forEach(drawer => {
      drawer.collapsed = false
      drawer.pane = true
      void drawer.updateComplete.then(() => {
        if(!drawer.isConnected || !this.activeTool) return
        if(drawer.expandable && this.advancedOpen.get(`${drawer.layout}:${drawer.label}`)) drawer.openDrawer()
        else drawer.closeDrawer()
      })
      drawer.inert = drawer.getAttribute("aria-disabled") === "true"
        || this.historyState.preview !== null && drawer.layout !== "history-versions"
    })
  }

  connectedCallback() {
    super.connectedCallback()
    if(this.documentRecoveryNoticeOpen) window.addEventListener("resize", this.positionDocumentRecoveryNotice)
  }

  disconnectedCallback() {
    window.removeEventListener("resize", this.positionDocumentRecoveryNotice)
    super.disconnectedCallback()
  }

  private readonly positionDocumentRecoveryNotice = () => {
    if(!this.documentRecoveryNoticeOpen) return
    const notice = this.renderRoot.querySelector<HTMLElement>(".document-recovery-popover")
    const anchor = (this.toolTabs ?? this.renderRoot).querySelector<HTMLElement>("#toolbox-tab-review .toolbox-tab-icon")
    if(!notice || !anchor) return
    const target = anchor.getBoundingClientRect()
    notice.hidden = !target.width || !target.height
    if(notice.hidden) return
    if(typeof notice.showPopover === "function") {
      try { if(!notice.matches(":popover-open")) notice.showPopover() }
      catch { notice.setAttribute("data-fallback", "") }
    }
    else notice.setAttribute("data-fallback", "")
    const {width, height} = notice.getBoundingClientRect()
    const center = target.left + target.width / 2
    const left = Math.max(8, Math.min(center - width / 2, window.innerWidth - width - 8))
    const above = target.bottom + height + 17 > window.innerHeight && target.top > window.innerHeight - target.bottom
    notice.toggleAttribute("data-above", above)
    notice.style.left = `${left}px`
    notice.style.top = `${Math.max(8, above ? target.top - height - 9 : target.bottom + 9)}px`
    notice.style.setProperty("--recovery-arrow-x", `${Math.max(10, Math.min(width - 10, center - left))}px`)
  }

  private renderDocumentRecoveryNotice() {
    const record = this.recoveredDocument
    if(!record || !this.documentRecoveryNoticeOpen || this.preview) return nothing
    const emit = (name: string) => this.dispatchEvent(new CustomEvent(name, {detail: {id: record.id}, bubbles: true, composed: true}))
    const close = () => {
      emit("close-document-recovery")
      ;(this.toolTabs ?? this.renderRoot).querySelector<HTMLButtonElement>("#toolbox-tab-review")?.focus()
    }
    return html`<aside class="document-recovery-popover" popover="manual" role="region" aria-label=${t("Recovered document")}
      @keydown=${(event: KeyboardEvent) => {
        if(event.key !== "Escape" || this.documentRecoveryBusy) return
        event.stopPropagation()
        close()
      }}>
      <div class="document-recovery-header"><strong>${t("Recovered document")}</strong>
        <button type="button" aria-label=${t("Close notification")} title=${t("Close")} ?disabled=${this.documentRecoveryBusy}
          @click=${close}>${ribbonIcon("Reject")}</button></div>
      <p>${record.title || t("Untitled document")} · ${new Date(record.updatedAt).toLocaleString()}<br>${t("Unsaved changes were recovered on this device.")}</p>
      <div class="document-recovery-actions">
        <button class="document-recovery-restore" type="button" ?disabled=${this.documentRecoveryBusy}
          @click=${() => emit("restore-recovered-document")}>${this.documentRecoveryBusy ? t("Working…") : t("Restore")}</button>
        <button type="button" ?disabled=${this.documentRecoveryBusy}
          @click=${() => emit("discard-recovered-document")}>${t("Discard")}</button>
      </div>
    </aside>`
  }

  private renderFeedback() {
    const connected = this.feedbackParticipants.filter(participant => participant.connected)
    const canSend = this.feedbackActive && this.feedbackRole === "host"
      && connected.some(participant => participant.id === this.feedbackParticipant) && Boolean(this.feedbackDraft.trim())
    return html`<section class="feedback-content" aria-label=${t("Session feedback")}>
      ${this.feedbackRole === "learner" || this.feedbackReplay ? nothing : html`
        ${!this.feedbackActive ? html`<p>${t("Start sharing to give feedback to participants.")}</p>` : !connected.length ? html`<p>${t("Waiting for participants")}</p>` : nothing}
        <form @submit=${(event: SubmitEvent) => {
          event.preventDefault()
          if(!canSend) return
          const accepted = this.dispatchEvent(new CustomEvent("live-feedback-send", {
            detail: {participant: this.feedbackParticipant, text: this.feedbackDraft.trim()},
            bubbles: true, composed: true, cancelable: true,
          }))
          if(accepted) { this.feedbackDraft = ""; this.feedbackError = "" }
          else this.feedbackError = "Could not send feedback. Check that the participant is connected."
        }}>
          <label>${t("Participant")}<select aria-label=${t("Feedback participant")} .value=${this.feedbackParticipant}
            ?disabled=${!this.feedbackActive || !connected.length}
            @change=${(event: Event) => { this.feedbackParticipant = (event.currentTarget as HTMLSelectElement).value; this.feedbackError = "" }}>
            <option value="">${t("Select participant")}</option>
            ${this.feedbackParticipants.map(participant => html`<option value=${participant.id} ?disabled=${!participant.connected}>${participant.name}</option>`)}
          </select></label>
          <label>${t("Feedback")}<textarea aria-label=${t("Feedback message")} maxlength="4000" .value=${this.feedbackDraft}
            ?disabled=${!this.feedbackActive || !connected.length}
            @input=${(event: Event) => { this.feedbackDraft = (event.currentTarget as HTMLTextAreaElement).value }}></textarea></label>
          <button type="submit" ?disabled=${!canSend}>${t("Send feedback")}</button>
        </form>
        ${this.feedbackError ? html`<p role="alert">${this.feedbackError}</p>` : nothing}
      `}
      <ul class="feedback-messages" aria-label=${this.feedbackRole === "learner" ? t("Received feedback") : t("Sent feedback")} aria-live="polite">
        ${this.feedbackMessages.map(message => html`<li>
          ${this.feedbackRole === "host" ? html`<strong>${this.feedbackParticipants.find(participant => participant.id === message.participant)?.name ?? t("Participant")}</strong>` : nothing}
          <p>${message.text}</p>
          <time datetime=${new Date(message.time).toISOString()}>${new Date(message.time).toLocaleTimeString()}</time>
        </li>`)}
      </ul>
      ${this.feedbackRole === "learner" && !this.feedbackMessages.length ? html`<p>${t("No feedback yet")}</p>` : nothing}
    </section>`
  }

  /** Render the existing tool actions in either the pane or fullscreen bar. */
  renderToolTabs(compact = false) {
    return html`
          <div class="toolbox-tabs" ${ref(this.captureToolTabs)} role=${compact ? "toolbar" : "tablist"} aria-label=${t("Toolbox")}>
            ${toolboxTools.filter(tool => (tool.label === "Feedback") === this.preview
              && (tool.label !== "Style" || this.showStyleToolbox) && (tool.label !== "AI" || !this.disableAI)).map(tool => {
              const active = !this.collapsed && this.activeTool === tool.label
              const tabId = `toolbox-tab-${tool.label.toLowerCase()}`
              const contextualLabel = tool.label === "Edit" ? this.editTypeLabel : null
              const toolLabel = t(tool.label === "AI" ? "Ask AI" : tool.label)
              const label = contextualLabel ?? toolLabel
              const accessibleLabel = contextualLabel ? t("Edit {element}", {element: label}) : toolLabel
              const commentCount = tool.label === "Review" ? this.commentState.count : 0
              const accessibilityCount = tool.label === "Review" && this.proofreadingState.enabled
                ? this.proofreadingState.issues.filter(issue => issue.kind === "accessibility").length : 0
              const reviewDescription = tool.label === "Review"
                ? [accessibilityCount > 0 ? `${accessibilityCount} accessibility ${accessibilityCount === 1 ? "issue" : "issues"}` : "", commentCount > 0 ? `${commentCount} comments` : "", this.proofreadingState.error ? "Issue checker unavailable" : "", this.recoveredDocument ? "A recovered document is available" : ""].filter(Boolean).join(". ")
                : ""
              return html`
                <div
                  class="toolbox-tab"
                  ?data-comments=${commentCount > 0 && tool.label === "Review"}
                  ?data-accessibility=${accessibilityCount > 0}
                  ?data-active=${active}
                  ?data-contextual=${contextualLabel !== null}
                  ?data-available=${!active && (contextualLabel !== null || tool.label === "Feedback" && (this.activeTool === null || this.collapsed))}
                  data-hover-kind=${tool.label === "Review" && this.activeTool !== "Review" ? this.proofreadingState.issues.find(issue => issue.id === this.proofreadingState.hoveredIssueId)?.kind ?? nothing : nothing}
                >
                  <button
                    id=${tabId}
                    class="toolbox-tab-button"
                    data-tool=${tool.label}
                    type="button"
                    role=${compact ? nothing : "tab"}
                    aria-label=${tool.label === "Review" && this.proofreadingState.error
                      ? t("Review. Issue checker unavailable")
                      : accessibleLabel}
                    title=${this.shortcutTitle(tool.label === "Review" && this.proofreadingState.error
                      ? "Issue checker unavailable"
                      : accessibleLabel, `toolbox:${tool.label}`)}
                    aria-description=${reviewDescription || nothing}
                    aria-controls=${compact ? nothing : "toolbox-pane"}
                    aria-selected=${compact ? nothing : active}
                    aria-pressed=${compact ? active : nothing}
                    ?disabled=${this.htmlPending && tool.label !== "Edit"}
                    @click=${() => {
                      this.selectTool(compact && active ? null : tool.label, true)
                      if(tool.label === "Review" && this.recoveredDocument && !this.documentRecoveryNoticeOpen) {
                        this.dispatchEvent(new CustomEvent("open-document-recovery", {bubbles: true, composed: true}))
                      }
                    }}
                  >
                    <span class="toolbox-tab-icon" aria-hidden="true">
                      ${ribbonIcon(tool.icon)}
                      ${accessibilityCount > 0 ? html`<span class="toolbox-tab-accessibility-badge" aria-hidden="true">${accessibilityCount}</span>` : ""}
                      ${tool.label === "Review" && commentCount > 0 ? html`<sup class="toolbox-tab-comment-count">${commentCount}</sup>` : ""}
                      ${tool.label === "Review" && this.proofreadingState.error ? html`<span class="proofreading-error-badge">!</span>` : ""}
                    </span>
                    <span
                      class="toolbox-tab-label"
                      ?data-contextual=${contextualLabel !== null}
                      aria-hidden=${!active}
                      dir="auto"
                    >${tool.label === "AI" && label === "Ask AI" ? html`<span class="ai-tab-label-prefix">${t("Ask")} </span>AI` : label}</span>
                  </button>
                  ${compact ? nothing : html`<button
                    class="toolbox-tab-close"
                    type="button"
                    aria-label=${t("Close {tool}", {tool: toolLabel})}
                    title=${t("Close")}
                    aria-hidden=${!active}
                    tabindex=${active ? 0 : -1}
                    ?disabled=${!active || this.htmlPending}
                    @click=${() => this.selectTool(null)}
                  ><svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor"><path d="M6.2 4.8 12 10.6l5.8-5.8 1.4 1.4-5.8 5.8 5.8 5.8-1.4 1.4-5.8-5.8-5.8 5.8-1.4-1.4 5.8-5.8-5.8-5.8z"/></svg></button>`}
                </div>
              `
            })}
          </div>`
  }

  render() {
    const popupPartSelected = this.elementSelected && Boolean(this.elementAttributes
      && (this.elementAttributes.name === "Popup" && (this.elementAttributes.localName === "button" || "popover" in this.elementAttributes.attributes)
        || this.elementAttributes.name === "Popup Content"))
    return html`
      <div
        class="toolbox"
        @ribbon-drawer-toggle=${this.rememberAdvancedState}
        @pointerdown=${this.handleRibbonPointerDown}
        @mousedown=${this.handleRibbonPointerDown}
        @focusin=${this.handleRibbonInputFocusIn}
        @focusout=${this.handleRibbonInputFocusOut}
        @change=${this.handleRibbonInputChange}
        @keydown=${this.handleRibbonInputKeydown}
      >
        ${this.renderDocumentRecoveryNotice()}
        ${this.tabsInRibbon ? nothing : html`<div class="toolbox-tabs-area">${this.renderToolTabs()}</div>`}
        <widget-grouping-dialog></widget-grouping-dialog>
        <aside
          id="toolbox-pane"
          class="toolbox-pane"
          role="tabpanel"
          aria-labelledby=${!this.tabsInRibbon && this.activeTool ? `toolbox-tab-${this.activeTool.toLowerCase()}` : nothing}
          aria-label=${this.activeTool ? t("{tool} tools", {tool: t(this.activeTool)}) : t("Toolbox")}
          ?hidden=${this.activeTool === null || this.collapsed}
        >
          <div class="toolbox-pane-content" ?inert=${this.htmlPending || this.historyState.preview !== null && this.activeTool !== "Review"}>
            ${this.activeTool === "Feedback" ? this.renderFeedback() : ""}
            ${this.activeTool === "Review" ? html`
              <div class="review-section review-comments">${this.renderCommentDrawer()}</div>
              <div class="review-section review-issues">${guard(
                [siteLanguageRevision(), this.proofreadingState, this.htmlPending, this.historyState.preview],
                () => this.renderProofreadingSection(),
              )}</div>
            ` : ""}
            ${this.activeTool === "Edit" ? this.renderUniversalStyleDrawer() : ""}
            ${this.activeTool === "Edit" && (!this.documentSelected || this.rootWidget) && !popupPartSelected ? this.renderWidgetSharing() : ""}
            ${this.activeTool && this.activeTool !== "AI" && this.activeTool !== "Review" ? this.renderDrawers() : ""}
            ${this.activeTool === "Edit" && !this.documentSelected ? this.renderShapeDrawer() : ""}
            <div class="ai-toolbox-content" ?hidden=${this.activeTool !== "AI"}></div>
          </div>
          ${this.activeTool === "Review" ? this.renderReviewFooter() : ""}
        </aside>
      </div>
    `
  }
}

if(!customElements.get("dom-editor-toolbox")) {
  customElements.define("dom-editor-toolbox", DomEditorToolbox)
}

declare global {
  interface HTMLElementTagNameMap {
    "dom-editor-toolbox": DomEditorToolbox
  }
}
