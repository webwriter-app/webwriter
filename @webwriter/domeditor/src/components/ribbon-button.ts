import {dropdownContentStyles, sharingLinkStyles, switchInputStyles} from "./dropdown-content.styles"
import {editorInteractionStyles, packageUpdateStyles} from "./editing-controls.styles"
import {LitElement, css, html, nothing, unsafeCSS, type TemplateResult} from "lit"
import {keyed} from "lit/directives/keyed.js"
import { ribbonIcon } from "../ribbon-icons"
import {createAnchorPositioner} from "../anchor-positioning.js"
import {popupAnchorCSS, popupJoinGeometry} from "./popup-position"
import type {PackageKeywordPresentation} from "../package-keywords"
import packageKeywordStyles from "../package-keywords.css?raw"
import {disposePackagePreview, loadPackagePreview, type PackagePreview} from "../package-preview"
import "./qr-code"
import {isWidgetConversionAction, type RibbonMenu, type RibbonMenuButton, type RibbonMenuGroup} from "./ribbon-menu"
import {isRibbonInsertionDragAction, ribbonElementTag, ribbonInsertionAction, startInsertionDrag} from "../insertion"
import {InsertionHover, showsInsertionHover, type InsertionHoverSource} from "./insertion-hover"
import {SiteLanguageController, t} from "../site-language"

export type RibbonButtonDetails = {
  heading: string
  subheading?: string
  description?: string
  authors?: string[]
  fields?: Array<{label: string, value: string}>
  keywords?: PackageKeywordPresentation[]
  previewCandidates?: PackagePreview[]
}

type LoadedDetailsPreview = NonNullable<Awaited<ReturnType<typeof loadPackagePreview>>> & {cacheKey: string}
const detailsPreviewCacheLimit = 4
const detailsPreviewCaches = new WeakMap<Document, Map<string, LoadedDetailsPreview>>()

/** A compact action used inside a ribbon group. */
export class RibbonButton extends LitElement {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    label: {type: String},
    literalLabel: {type: Boolean, attribute: false},
    action: {type: String},
    dragAction: {attribute: false},
    dragHTML: {attribute: false},
    iconAction: {type: String, attribute: "icon-action"},
    iconActionLabel: {type: String, attribute: "icon-action-label"},
    active: {type: Boolean, reflect: true},
    compact: {type: Boolean, reflect: true},
    disabled: {type: Boolean, reflect: true},
    disabledReason: {attribute: false},
    disabledTitle: {type: String, attribute: "disabled-title"},
    insertionDisabled: {type: Boolean, attribute: "insertion-disabled", reflect: true},
    loading: {type: Boolean, reflect: true},
    icon: {type: String},
    hoverIcon: {type: String, attribute: "hover-icon"},
    iconUrl: {type: String, attribute: "icon-url"},
    iconPath: {type: String, attribute: "icon-path"},
    iconOnly: {type: Boolean, attribute: "icon-only", reflect: true},
    qrValue: {type: String, attribute: "qr-value"},
    shortcut: {type: String},
    submenu: {attribute: false},
    submenuGroups: {attribute: false},
    dropdown: {attribute: false},
    dropdownOnClick: {type: Boolean, attribute: "dropdown-on-click"},
    dropdownIncludesAction: {attribute: false},
    touchMenu: {state: true},
    lazyDropdown: {type: Boolean, attribute: "lazy-dropdown"},
    dropdownNoScroll: {type: Boolean, attribute: "dropdown-no-scroll"},
    dropdownCompact: {type: Boolean, attribute: "dropdown-compact"},
    submenuOpen: {state: true},
    corner: {type: String},
    cornerLabel: {type: String, attribute: "corner-label"},
    cornerAction: {type: String, attribute: "corner-action"},
    packageUpdate: {attribute: false},
    keepDrawerOpen: {type: Boolean, attribute: "keep-drawer-open"},
    openDrawer: {type: Boolean, attribute: "open-drawer"},
    management: {type: Boolean, reflect: true},
    muted: {type: Boolean, reflect: true},
    details: {attribute: false},
    detailsOpen: {type: Boolean, attribute: "details-open", reflect: true},
    detailsPreview: {state: true},
    detailsPreviewLoading: {state: true},
    selectionCount: {type: Number, attribute: "selection-count"},
    toggle: {type: Boolean, reflect: true},
    variant: {type: String, reflect: true},
    notification: {attribute: false},
    notificationVisible: {state: true},
  }

  static styles = [unsafeCSS(packageKeywordStyles), css`
    ${editorInteractionStyles}
    :host([variant="package"][developer-package]) .button-label-text { font-style: italic; }
    :host([icon-only]) .button-label { display: none; }
    :host([icon-only]) .main-button { padding: 0.3rem; justify-content: center; }
    :host([icon-only]) .button-icon { width: 1.6rem; height: 1.6rem; }
    .main-button[data-conversion] .button-label-text {
      text-decoration: underline dotted currentColor;
      text-underline-offset: 0.2em;
    }

    :host([variant="element-conversion"]) {
      flex: 0 1 auto;
      min-width: 0;
    }
    :host([variant="element-conversion"]) .button-row:not([data-connected]):not(:has([aria-expanded="true"])) {border-color: transparent;}
    :host([variant="element-conversion"]) .button-row:not([data-connected]):has([aria-expanded="true"]) {
      border-color: #c8d2df;
      background: #dcecff;
    }
    :host([variant="element-conversion"]) .main-button {
      flex-direction: row;
      justify-content: flex-start;
      gap: 0.25rem;
      min-height: 1.4rem;
      padding: 0.1rem 0.4rem 0.1rem 0.2rem;
      color: inherit;
      font: inherit;
    }
    :host([variant="element-conversion"]) .button-icon,
    :host([variant="element-conversion"]) .submenu-chevron {flex: none;}

    :host {
      display: block;
      flex: 1 1 3rem;
      min-width: 3rem;
    }

    :host([variant="table-structure"]) .button-row {height: 100%;}
    :host([variant="table-structure"]) .button-label,
    :host([variant="table-structure"]) .button-label-text {white-space: normal; line-height: .65rem;}

    :host([compact]) {
      flex: 0 0 1.75rem;
      min-width: 1.75rem;
      width: 1.75rem;
    }

    :host([compact]) .button-row {
      box-sizing: border-box;
      height: 1.75rem;
    }

    .button-row {
      box-sizing: border-box;
      position: relative;
      display: flex;
      align-items: stretch;
      width: 100%;
      min-width: 0;
      border: 1px solid transparent;
      border-radius: 0.35rem;
    }

    .button-row:not(.has-icon-action):not([data-connected]):hover {
      border-color: #c8d2df;
      background: #eef4fb;
    }

    .button-row.has-icon-action:not([data-connected]):hover,
    .button-row.has-icon-action:not([data-connected]):focus-within {
      border-color: transparent;
      background: #d7e7f7;
    }

    .button-row.has-icon-action:not([data-connected]):hover .main-button,
    .button-row.has-icon-action:not([data-connected]):hover .submenu-trigger,
    .button-row.has-icon-action:not([data-connected]):has(.main-button:hover, .submenu-trigger:hover, .main-button:focus-visible, .submenu-trigger:focus-visible) .main-button,
    .button-row.has-icon-action:not([data-connected]):has(.main-button:hover, .submenu-trigger:hover, .main-button:focus-visible, .submenu-trigger:focus-visible) .submenu-trigger {
      color: var(--ribbon-control-color, #1e4f87);
      background: #d7e7f7;
    }

    .button-row.has-icon-action:not([data-connected]):has(.main-button:active, .submenu-trigger:active) .main-button,
    .button-row.has-icon-action:not([data-connected]):has(.main-button:active, .submenu-trigger:active) .submenu-trigger {
      color: var(--ribbon-control-color, #1e4f87);
      background: #c4dcf4;
    }

    .button-row:not([data-connected]) button:active:not([aria-disabled="true"]) {
      color: var(--ribbon-control-color, #1e4f87);
      background: #c4dcf4;
    }

    .icon-action-trigger {
      box-sizing: border-box;
      flex: 0 0 auto;
      width: 1.65rem;
      min-height: 1.65rem;
      padding: 0.25rem;
      border: 1px solid transparent;
      color: #526b86;
      background: transparent;
    }

    .icon-action-trigger:hover,
    .icon-action-trigger:focus-visible {
      color: #1e5d9d;
      background: #c4dcf4;
    }

    :host([variant="package"]) .icon-action-trigger {
      flex-basis: 1.8rem;
      width: 1.8rem;
      min-height: 1.8rem;
    }

    .button-notification {
      box-sizing: border-box;
      position: absolute;
      z-index: 2;
      inset: 0;
      display: grid;
      place-items: center;
      padding: 0.3rem 0.4rem;
      border: 1px solid #8eb6df;
      border-radius: 0.3rem;
      color: #1e4f87;
      background: rgb(255 255 255 / 94%);
      font-size: 0.64rem;
      font-weight: 600;
      line-height: 0.85rem;
      text-align: center;
      opacity: 0;
      pointer-events: none;
      transition: var(--ww-ui-transition, opacity 180ms ease);
    }

    .button-notification.visible {
      opacity: 1;
    }

    :host([active]:not([variant="package"])) .button-row:not(.has-icon-action):not([data-connected]) {
      border-color: #8eb6df;
      background: #dcecff;
      box-shadow: inset 0 0 0 1px rgb(57 119 199 / 12%);
    }

    :host([disabled]) .button-row,
    :host([disabled]) .button-row:hover {
      border-color: transparent;
      background: transparent;
      box-shadow: none;
    }

    button {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 0.2rem;
      width: 100%;
      min-height: 1.75rem;
      padding: 0.05rem 0.3rem;
      border: 0;
      border-radius: 0.25rem;
      color: var(--ribbon-control-color, #2f3742);
      background: transparent;
      font: inherit;
      font-size: 0.6rem;
      cursor: pointer;
    }

    button:disabled, :host([insertion-disabled]) .main-button {
      color: #9aa4b1;
      cursor: default;
      opacity: 0.55;
    }

    :host([compact]) .button-row > button {
      width: 100%;
      min-height: 0;
      height: 100%;
      padding: 0.25rem;
    }

    :host([compact]) .button-label {
      display: none;
    }

    .main-button {
      flex: 1 1 auto;
      min-width: 0;
    }

    :host([variant="insertion"]) .main-button {
      padding-inline: calc(0.3rem - 2px);
    }

    .submenu-toggle {
      position: absolute;
      top: 0.15rem;
      right: 0.15rem;
      width: 1rem;
      height: 1rem;
      min-height: 0;
      display: grid;
      place-items: center;
      padding: 0.25rem;
    }

    .submenu-toggle:hover {
      color: var(--ribbon-control-color, #1e4f87);
      background: #d7e7f7;
    }

    button:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: -1px;
    }

    .submenu-chevron {
      display: block;
      width: 0.25rem;
      height: 0.25rem;
      border-right: 1.25px solid currentColor;
      border-bottom: 1.25px solid currentColor;
      transform: rotate(45deg);
      transition: var(--ww-ui-transition, transform 120ms ease);
    }

    button[aria-expanded="true"] > .submenu-chevron {
      transform: rotate(225deg);
    }

    :host([custom-icon]) .button-icon { width: auto; height: auto; }

    .button-icon {
      display: block;
      width: 1rem;
      height: 1rem;
      color: var(--ribbon-control-color, #526b86);
    }

    :host([active]) .button-icon {
      color: var(--ribbon-control-color, #1e5d9d);
    }

    :host([disabled]) .button-icon {
      color: currentColor;
    }

    .button-icon webwriter-qr-code {
      filter: var(--ribbon-qr-filter, none);
    }

    .button-icon svg {
      display: block;
      width: 100%;
      height: 100%;
    }

    .button-icon-default,
    .button-icon-hover {
      display: block;
      width: 100%;
      height: 100%;
    }

    .button-icon-hover {
      display: none;
    }

    .button-row:not(.has-icon-action):hover .button-icon-default,
    .button-row:not(.has-icon-action):focus-within .button-icon-default,
    .icon-action-trigger:hover .button-icon-default,
    .icon-action-trigger:focus-visible .button-icon-default {
      display: none;
    }

    .button-row:not(.has-icon-action):hover .button-icon-hover,
    .button-row:not(.has-icon-action):focus-within .button-icon-hover,
    .icon-action-trigger:hover .button-icon-hover,
    .icon-action-trigger:focus-visible .button-icon-hover {
      display: block;
    }

    .button-icon.image-icon {
      position: relative;
    }

    .button-icon.image-icon svg {
      visibility: hidden;
    }

    .button-icon[data-package-icon], .details-heading-icon { filter: grayscale(1); }

    .button-icon img {
      position: absolute;
      inset: 0;
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }

    .icon-loading {
      display: grid;
      place-items: center;
      pointer-events: none;
    }

    .icon-loading::after {
      content: "";
      box-sizing: border-box;
      width: 0.85rem;
      height: 0.85rem;
      border: 2px solid #526b86;
      border-right-color: transparent;
      border-radius: 50%;
      animation: ribbon-icon-spin 0.8s linear infinite;
    }

    @keyframes ribbon-icon-spin {
      to { transform: rotate(360deg); }
    }

    .corner-icon {
      width: 0.65rem;
      height: 0.65rem;
    }

    .button-label {
      display: flex;
      align-items: baseline;
      line-height: 0.8rem;
      min-width: 0;
      max-width: 100%;
      white-space: nowrap;
    }

    .button-label-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .selection-count {
      flex: 0 0 auto;
      margin-left: 0.15rem;
      color: #526b86;
      font-size: 0.56rem;
      font-weight: 600;
    }

    .button-dropdown-content {
      color: #2f3742;
      font-size: 0.7rem;
    }

    ribbon-menu:has(.mark-dropdown-list),
    ribbon-menu:has(.table-size-picker) {
      width: max-content;
    }

    .snippet-empty-hint {
      padding: 0.4rem;
      color: #64748b;
      font-size: 0.66rem;
      line-height: 1rem;
    }

    ${dropdownContentStyles}

    .graphic-layers-dropdown {
      width: min(18rem, calc(100vw - 2rem));
    }

    .graphic-layer-list {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      max-height: min(18rem, calc(100vh - 10rem));
      overflow: auto;
    }

    .button-dropdown-empty {
      padding: 0.4rem;
      color: #64748b;
      font-size: 0.66rem;
    }

    .graphic-layer-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 1.7rem 1.7rem;
      gap: 0.1rem;
      align-items: center;
      min-height: 1.8rem;
      padding: 0.1rem;
      border: 1px solid transparent;
      border-radius: 0.25rem;
    }

    .graphic-layer-row[data-selected="true"] {
      border-color: #93b8df;
      background: #eef5fc;
    }

    .graphic-layer-select,
    .graphic-layer-action,
    .graphic-layer-order,
    .graphic-zoom-action {
      box-sizing: border-box;
      border: 0;
      border-radius: 0.2rem;
      color: #334155;
      background: transparent;
      font: inherit;
      cursor: pointer;
    }

    .graphic-layer-select {
      display: flex;
      flex-direction: row;
      gap: 0.4rem;
      align-items: center;
      justify-content: flex-start;
      min-width: 0;
      height: 1.55rem;
      padding: 0 0.3rem;
      font-size: 0.66rem;
      line-height: 1rem;
      text-align: left;
    }

    .graphic-layer-select span:last-child {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .graphic-layer-icon,
    .graphic-layer-action,
    .graphic-layer-order,
    .graphic-zoom-action {
      display: grid;
      place-items: center;
    }

    .graphic-layer-icon {
      flex: 0 0 auto;
      width: 1rem;
      height: 1rem;
    }

    .graphic-layer-icon svg,
    .graphic-layer-action svg {
      width: 1rem;
      height: 1rem;
    }

    .graphic-layer-action {
      width: 1.55rem;
      height: 1.55rem;
    }

    .graphic-layer-select:hover,
    .graphic-layer-action:hover,
    .graphic-layer-order:hover,
    .graphic-zoom-action:hover {
      color: #1e5d9d;
      background: #dfeefc;
    }

    .graphic-layer-select:focus-visible,
    .graphic-layer-action:focus-visible,
    .graphic-layer-order:focus-visible,
    .graphic-zoom-action:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: -1px;
    }

    .graphic-layer-select:disabled,
    .graphic-layer-order:disabled {
      color: #9aa4b1;
      cursor: default;
    }

    .graphic-layer-toolbar {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 0.2rem;
      padding-top: 0.4rem;
      border-top: 1px solid #dce4ee;
    }

    .graphic-layer-order {
      min-height: 1.65rem;
      padding: 0.15rem 0.25rem;
      border: 1px solid #c8d2df;
      background: #fff;
      font-size: 0.62rem;
    }

    .graphic-zoom-dropdown {
      width: 12rem;
    }

    .graphic-zoom-stepper {
      display: grid;
      grid-template-columns: 1.8rem 1fr 1.8rem;
      gap: 0.25rem;
      align-items: center;
    }

    .graphic-zoom-action {
      min-height: 1.65rem;
      border: 1px solid #c8d2df;
      background: #fff;
      font-size: 0.8rem;
    }

    .graphic-zoom-value {
      color: #1e4f80;
      font-weight: 600;
      text-align: center;
    }

    .graphic-zoom-dropdown input[type="range"] {
      width: 100%;
      margin: 0;
      accent-color: #3977c7;
    }

    .graphic-zoom-presets {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.25rem;
    }

    .graphic-navigation-hint {
      margin: 0;
      color: #64748b;
      font-size: 0.6rem;
      line-height: 0.85rem;
      text-align: center;
    }

    .sharing-reader-hint { display: flex; justify-content: flex-end; align-items: center; gap: 0.5rem; margin: 0.5rem 0 0; padding-top: 0.75rem; border-top: 1px solid #d8dee6; color: #6b7280; font-size: 0.65rem; text-align: right; }
    .sharing-preview-button { display: flex; flex-direction: row; align-items: center; gap: 0.7rem; flex: 0 0 auto; width: auto; height: 1.2rem; min-height: 0; padding: 0.2rem 0.2rem 0.2rem 0; font-size: 0.65rem; white-space: nowrap; color: #6b7280; background: transparent; border: 0; border-radius: 0.35rem; cursor: pointer; }
    .sharing-preview-button:hover { color: #4b5563; background: #f3f4f6; }
    .sharing-preview-button:focus-visible { outline: 2px solid #3977c7; }
    .sharing-preview-button:disabled { opacity: 0.5; cursor: default; }
    .sharing-preview-icon { box-sizing: border-box; display: grid; place-items: center; flex: 0 0 auto; width: 0.8rem; height: 0.8rem; padding: 0.064rem; border: 1.2px solid currentColor; border-radius: 50%; }
    .sharing-preview-icon svg { display: block; width: 100%; height: 100%; }
    ${switchInputStyles}
    .sharing-toggle {
      --switch-width: 2.75rem;
      --switch-height: 1.5rem;
      --switch-knob-size: 1.14rem;
      --switch-travel: 1.23rem;
      display: flex;
      flex-direction: row;
      justify-content: flex-start;
      align-items: center;
      gap: 0.5rem;
      padding-block: 0.35rem;
      font-size: 0.85rem;
      text-align: left;
      border-radius: 0.35rem;
    }
    .sharing-toggle strong { flex: 1; font-weight: 700; text-align: left; }
    .sharing-invite-icon { display: grid; place-items: center; flex: 0 0 auto; padding: 0.25rem; color: #526b86; }
    .sharing-invite-icon svg { display: block; width: 1.2em; height: 1.2em; }
    .sharing-toggle[aria-checked="true"] { background: #eef5ff; }
    .sharing-toggle:hover:not(:disabled) { background: #e8eef5; }
    .sharing-toggle:active:not(:disabled) { background: #dcecff; }
    .sharing-toggle:focus-visible { outline: 2px solid #3977c7; outline-offset: 2px; }
    .sharing-toggle:disabled { opacity: 0.5; cursor: default; }
    .collaboration-status { margin-block: 0.5rem 0; }
    .collaboration-empty { color: #6b7280; text-align: center; }
    .collaboration-authors { list-style: none; padding: 0; margin: 0; }
    .collaboration-authors li { display: flex; align-items: center; gap: 0.5rem; margin-block: 0.5rem; }
    .collaboration-authors .presence-user {
      display: grid; place-items: center; flex: 0 0 1.5rem; width: 1.5rem; height: 1.5rem;
      border-radius: 50%; background: var(--presence-color); color: white; font-size: 0.55rem; font-weight: 700;
    }
    .author-status, .author-change { display: block; font-size: 0.7rem; color: #526b86; }

    .sharing-dropdown {
      display: flex;
      flex-direction: column;
      gap: 0.45rem;
      min-width: 0;
    }

    ${sharingLinkStyles}

    :host([variant="reader-sharing"]) {
      flex: 1 1 0;
      width: auto;
      min-width: 0;
      max-width: 22rem;
    }

    :host([variant="reader-sharing"]) .main-button {
      flex: 0 0 1.75rem;
      width: 1.75rem;
    }

    :host([variant="reader-sharing"]) ::slotted(.sharing-link-field) {
      flex: 1 1 0;
      min-width: 0;
      align-self: center;
      margin-inline: 0.2rem;
    }

    :host([variant="reader-sharing"]) .button-row[data-connected] {
      --sharing-link-copy-background: #ffffff;
      --reader-link-border-color: transparent;
    }

    :host([variant="reader-sharing"]) .button-notification {
      position: fixed;
      inset: auto;
      width: max-content;
      max-width: calc(100vw - 1rem);
      overflow: visible;
      margin: 0;
      padding: 0.5rem 0.75rem;
      border-radius: 0.45rem;
      background: #ffffff;
      box-shadow: 0 0.25rem 0.6rem rgb(0 0 0 / 18%);
    }

    :host([variant="reader-sharing"]) .button-notification::before {
      content: "";
      position: absolute;
      top: -0.3rem;
      right: 1rem;
      width: 0.5rem;
      height: 0.5rem;
      border-top: 1px solid #8eb6df;
      border-left: 1px solid #8eb6df;
      background: #ffffff;
      transform: rotate(45deg);
    }

    :host([variant="reader-sharing"]) ribbon-menu {
      width: min(22rem, calc(100vw - 1rem));
    }

    .sharing-qr-group {
      display: flex;
      align-items: flex-start;
      gap: 0.75rem;
      min-width: 0;
    }

    .sharing-qr-code {
      flex: 0 1 14rem;
      width: 14rem;
      height: auto;
      aspect-ratio: 1;
      background: white;
    }

    .sharing-dropdown-actions {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      flex: 0 0 auto;
    }

    .sharing-dropdown-action {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.35rem;
      border: 1px solid #c8d2df;
      border-radius: 0.25rem;
      font: inherit;
      font-size: 0.66rem;
    }

    .sharing-dropdown-action svg {
      width: 1rem;
      height: 1rem;
    }

    .form-attribute-boolean input {
      width: auto !important;
      height: auto !important;
      accent-color: #3977c7;
    }

    .details {
      box-sizing: border-box;
      display: none;
      position: fixed;
      z-index: 2147483647;
      width: min(17rem, calc(100vw - 1rem));
      max-height: min(18rem, calc(100vh - 1rem));
      padding: 0.55rem;
      overflow: auto;
      border: 1px solid #a8a8a8;
      border-radius: 0.4rem;
      color: #2f3742;
      background: #fff;
      box-shadow: 0 0.45rem 1rem rgb(0 0 0 / 18%);
      font-size: 0.7rem;
      line-height: 1.3;
      margin: 0;
    }

    :host([details-open]) .details { display: block; }
    .details.disabled-reason { width: max-content; overflow-wrap: anywhere; }
    .package-details {
      width: min(25rem, calc(100vw - 1rem));
      color: hsl(240 7.3% 8%);
      overflow-wrap: anywhere;
    }
    .package-details.with-preview {
      --package-popup-width: 500px;
      --package-preview-size: 200px;
      container: package-details / inline-size;
      width: min(var(--package-popup-width), 100%);
      min-width: min(25rem, var(--package-popup-width), calc(100vw - 1rem));
    }
    .with-preview .details-layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 0.75rem;
    }
    .details-preview {
      inline-size: min(var(--package-preview-size), 100%);
      aspect-ratio: 1;
      border-radius: 0.3rem;
      background: #f2f4f7;
      overflow: clip;
    }
    .details-preview > :is(img, video) {
      display: block;
      inline-size: 100%;
      block-size: 100%;
    }
    .details-preview.icon-loading::after {
      width: 1.25rem;
      height: 1.25rem;
    }
    @media (prefers-reduced-motion: reduce) {
      .details-preview.icon-loading::after { animation-duration: 6s; }
    }
    .package-details.with-preview .details-keywords {
      gap: 4px;
      font-size: 0.85em;
    }
    .package-details.with-preview .details-keyword {
      gap: 3px;
      min-block-size: 1rem;
    }
    .package-details.with-preview .details-keyword-icon {
      inline-size: 0.8125rem;
      block-size: 0.8125rem;
    }
    @container package-details (min-width: 29rem) {
      .with-preview .details-layout {
        grid-template-columns: var(--package-preview-size) minmax(0, 1fr);
        grid-template-areas: "preview copy";
      }
      .details-preview { grid-area: preview; }
      .details-copy { grid-area: copy; }
    }
    .package-details .details-heading {
      display: grid;
      grid-template-columns: 2.5rem minmax(0, 1fr);
      column-gap: 0.5rem;
    }
    .button-icon.details-heading-icon {
      position: relative;
      width: 100%;
      height: auto;
    }
    .details-heading-icon svg { position: absolute; inset: 0; }
    .details h3 { margin: 0; font-size: 0.8rem; }
    .package-details h3 { font-size: 0.75rem; }
    .details-subheading { color: #667085; font-size: 0.63rem; }
    .details-authors {
      overflow: hidden;
      margin-top: 0.1rem;
      color: #667085;
      font-size: 0.64rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .details-description { margin: 0.4rem 0; }
    .details dl { display: grid; grid-template-columns: auto 1fr; gap: 0.2rem 0.55rem; margin: 0; }
    .details dt { color: #667085; font-weight: 600; }
    .details dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
    :host([variant="package"]) {
      grid-column: span 2;
      min-width: 0;
    }

    :host([variant="toolbar"]) {
      flex: 1 1 0;
      min-width: 0;
    }

    :host([variant="tab"]) .button-row {
      height: 40px;
      transform: translateY(1px);
    }

    /* Keep the popover shadow outside the connected button. */
    ribbon-menu[data-connected="below"] {
      clip-path: inset(0 -2rem -2rem -2rem);
    }

    ribbon-menu[data-connected="above"] {
      clip-path: inset(-2rem -2rem 0 -2rem);
    }

    /* The popover is in the top layer, so cover its shared border there. */
    ribbon-menu[data-connected]::before {
      content: "";
      position: absolute;
      z-index: 1;
      top: 0;
      left: var(--ribbon-menu-join-left);
      width: var(--ribbon-menu-join-width);
      height: 1px;
      background: #ffffff;
      pointer-events: none;
    }

    ribbon-menu[data-connected="above"]::before {
      top: auto;
      bottom: 0;
    }

    :host([variant="toolbar"]) .button-row,
    :host([variant="toolbar"]) .main-button {
      height: 1.55rem;
      min-height: 1.55rem;
    }

    :host([variant="toolbar"]) .main-button {
      flex-direction: row;
      gap: 0.3rem;
      padding: 0 0.45rem;
    }

    :host([variant="toolbar"]) .button-icon {
      flex: 0 0 0.85rem;
      width: 0.85rem;
      height: 0.85rem;
    }

    :host([variant="widget-action"]) {display: block; min-width: 0;}

    :host([variant="widget-action"]) .button-row {
      height: 100%;
      border-width: var(--widget-action-border-width, 1px);
      border-color: #c5ccd5;
      border-radius: var(--widget-action-border-radius, 4px);
      background: #f7f7f7;
    }

    :host([variant="widget-action"][disabled]) .button-row,
    :host([variant="widget-action"][disabled]) .button-row:hover {border-color: #c5ccd5; background: #f2f2f2;}

    :host([variant="widget-action"]) .main-button {
      flex-direction: row;
      min-height: 1.65rem;
      padding: .2rem .35rem;
      font-size: .68rem;
    }

    :host([variant="widget-action"]) .main-button:is(:disabled, [aria-disabled="true"]) {color: #748090; opacity: 1;}
    .main-button[aria-disabled="true"] {cursor: help;}
    .main-button[data-disabled-title] {color: #69737f; cursor: not-allowed; opacity: .55; filter: grayscale(1);}
    :host([variant="widget-action"]) .button-label-text {white-space: normal; overflow-wrap: anywhere;}
    :host([variant="widget-action"]) .button-icon {flex: 0 0 .85rem; width: .85rem; height: .85rem;}


    :host([variant="qr"]) {
      grid-column: span 1;
      grid-row: span 2;
      min-width: 0;
      min-height: 0;
    }

    :host([variant="qr"]) .button-row,
    :host([variant="qr"]) .main-button {
      height: 100%;
    }

    :host([variant="qr"]) .main-button {
      gap: 0.1rem;
      padding: 0 1.15rem 0 0.15rem;
    }

    :host([variant="qr"]) .button-icon {
      width: 3.5rem;
      height: 3.5rem;
    }

    :host([variant="qr"]) .submenu-trigger {
      top: 50%;
      transform: translateY(-50%);
    }

    :host([variant="package"]) .button-row {
      box-sizing: border-box;
      height: 100%;
    }

    :host([variant="package"][active]) .button-row:not([data-connected]) {
      border-color: transparent;
      background: transparent;
      box-shadow: none;
    }

    :host([variant="package"][active]) .button-row:not(.has-icon-action):not([data-connected]):hover {
      border-color: #c8d2df;
      background: #eef4fb;
    }

    :host([variant="package"][active]) .button-icon {
      color: #526b86;
    }

    :host([variant="package"]) .main-button {
      flex-direction: row;
      justify-content: flex-start;
      gap: 0.4rem;
      height: 100%;
      min-height: 0;
      padding-block: calc(0.15rem - 1px);
      padding-left: 0.4rem;
      padding-right: 1.35rem;
      text-align: left;
    }

    :host([variant="package"]) .button-icon {
      flex: 0 0 1rem;
    }

    :host([variant="package"]) .button-row.has-submenu .main-button,
    :host([variant="package"]) .button-row.has-corner .main-button {
      padding-right: 0.4rem;
    }

    :host([variant="package"]) .submenu-trigger {
      position: static;
      flex: 0 0 auto;
      align-self: stretch;
      width: auto;
      height: 100%;
      min-height: 100%;
      aspect-ratio: 1 / 1;
      padding-block: calc(0.25rem - 1px);
      transform: none;
    }

    :host([variant="package"]) .button-row.has-corner {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 1.2rem;
      grid-template-rows: repeat(2, minmax(0, 1fr));
    }

    :host([variant="package"]) .has-corner .main-button {
      grid-row: 1 / -1;
    }

    :host([variant="package"]) .has-corner :is(.corner-trigger, .submenu-trigger) {
      position: static;
      grid-column: 2;
      width: 100%;
      height: 100%;
      min-height: 0;
      aspect-ratio: auto;
      padding: 0;
    }

    :host([variant="package"]) .has-corner .corner-trigger { grid-row: 1; }
    :host([variant="package"]) .has-corner .submenu-trigger { grid-row: 2; }

    :host([variant="package"]) .corner-icon {
      width: 0.75rem;
      height: 0.75rem;
    }

    :host([variant="package"]) .has-icon-action .icon-action-trigger,
    :host([variant="package"]) .has-icon-action .main-button,
    :host([variant="package"]) .has-icon-action .submenu-trigger {
      align-self: stretch;
      height: auto;
      min-height: 0;
      margin: 0;
    }

    :host([variant="package"]) .has-icon-action .main-button {
      padding-left: 0;
      border-radius: 0.25rem 0 0 0.25rem;
    }

    :host([variant="package"]) .has-icon-action .submenu-trigger {
      border-radius: 0 0.25rem 0.25rem 0;
    }

    :host([variant="package"]) .button-label {
      display: -webkit-box;
      flex: 1 1 auto;
      line-height: 1.1;
      font-size: calc(0.6rem + 1px);
      overflow: clip;
      overflow-clip-margin: 0.2em;
      white-space: normal;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }

    :host([variant="package"]) .button-label-text {
      overflow: visible;
      overflow-wrap: anywhere;
      text-overflow: clip;
      white-space: normal;
    }

    :host([variant="package"][muted]) .button-row:not([data-connected]) {
      color: #7c8794;
      opacity: 0.55;
    }

    :host([variant="package"][muted]) .button-row:not([data-connected]):hover {
      opacity: 0.8;
    }

    :host([variant="package"][management][active]) .corner-trigger:hover {
      background: #fee2e2;
      color: #991b1b;
    }

    :host([variant="package"][management][active]) .corner-trigger:hover .corner-icon {
      color: #991b1b;
    }

    ${packageUpdateStyles}

    :host([variant="package"]) .button-row:has(.package-update) .main-button {
      padding-inline-end: 1.75rem;
    }

    :host([variant="package"]) button.package-update {
      inset-inline-end: 1.45rem;
    }

    :host([variant="package"]) .button-row:not([data-connected]) button.package-update:not(:disabled):active {
      background: #a8c9ee;
    }

    .button-row[data-connected] {
      border: 1px solid #a8a8a8;
      border-bottom-color: #ffffff;
      border-radius: 0.45rem 0.45rem 0 0;
      background: #ffffff;
      box-shadow: none;
    }

    .button-row[data-connected="above"] {
      border-top-color: #ffffff;
      border-bottom-color: #a8a8a8;
      border-radius: 0 0 0.45rem 0.45rem;
    }

    .button-row[data-connected] > button {
      background: transparent;
    }

    .button-row[data-connected] .button-icon {
      color: #1e4f87;
    }

  `]

  label = "Placeholder"
  literalLabel = false
  action = ""
  dragAction: string | undefined
  dragHTML: string | undefined
  iconAction = ""
  iconActionLabel = ""
  active = false
  compact = false
  disabled = false
  disabledReason = ""
  disabledTitle = ""
  insertionDisabled = false
  icon = ""
  hoverIcon = ""
  loading = false
  iconUrl = ""
  iconOnly = false
  iconPath = ""
  qrValue = ""
  shortcut = ""
  submenu: RibbonMenuButton[] = []
  submenuGroups: RibbonMenuGroup[] | undefined
  dropdown: TemplateResult | null = null
  dropdownOnClick = false
  dropdownIncludesAction = false
  lazyDropdown = false
  dropdownNoScroll = false
  dropdownCompact = false
  corner = ""
  cornerLabel = ""
  cornerAction = ""
  packageUpdate?: {action: string, label: string}
  keepDrawerOpen = false
  openDrawer = false
  management = false
  muted = false
  details: RibbonButtonDetails | null = null
  toggle = false
  selectionCount = 0
  variant = "default"
  notification = ""
  private submenuOpen = false
  private touchMenu = false
  private touchPointer?: MediaQueryList
  private notificationVisible = false
  private notificationTimer: ReturnType<typeof setTimeout> | undefined
  private detailsOpen = false
  private detailsShowTimer: ReturnType<typeof setTimeout> | undefined
  private detailsHideTimer: ReturnType<typeof setTimeout> | undefined
  private detailsPreview?: LoadedDetailsPreview
  private detailsPreviewLoading = false
  private detailsPreviewAbort?: AbortController
  private anchors = createAnchorPositioner(this.ownerDocument)
  private submenuTrigger: HTMLButtonElement | null = null
  private readonly insertionHover = new InsertionHover(this)

  private showPopoverElement(element: HTMLElement | null) {
    if(typeof element?.showPopover !== "function") return
    try {
      element.showPopover()
    }
    catch {
      // The element may already be open while pointer and focus events overlap.
    }
  }

  private hidePopoverElement(element: HTMLElement | null) {
    if(typeof element?.hidePopover !== "function") return
    try {
      element.hidePopover()
    }
    catch {
      // The element may already be closed during teardown or rerendering.
    }
  }

  private closeSubmenuPopover(restoreFocus = false) {
    const trigger = this.submenuTrigger
    this.submenuTrigger = null
    const submenu = this.renderRoot.querySelector<RibbonMenu>("ribbon-menu")
    submenu?.closeSubmenus()
    if(submenu) this.anchors.release(submenu)
    this.hidePopoverElement(submenu)
    submenu?.removeAttribute("data-connected")
    this.submenuOpen = false
    this.renderRoot.querySelector(".button-row")?.removeAttribute("data-connected")
    if(restoreFocus && trigger?.isConnected) trigger.focus()
  }

  private readonly handleDocumentPointerDown = (event: PointerEvent) => {
    const tooltipOpen = this.disabledTooltip && this.detailsOpen
    if(!(this.submenuOpen || tooltipOpen) || event.composedPath().includes(this)) return
    if(this.submenuOpen) this.closeSubmenuPopover()
    if(tooltipOpen) this.hideDetails()
  }

  private readonly handleDocumentKeydown = (event: KeyboardEvent) => {
    if(event.key !== "Escape") return
    if(this.submenuOpen) {
      event.preventDefault()
      event.stopPropagation()
      this.closeSubmenuPopover(true)
    }
    else if(this.disabledTooltip && (this.detailsOpen || this.detailsShowTimer !== undefined)) {
      event.preventDefault()
      this.hideDetails()
    }
  }

  private readonly updateTouchMenu = () => {
    this.touchMenu = this.touchPointer?.matches === true
  }

  connectedCallback() {
    super.connectedCallback()
    const root = this.getRootNode()
    if(root instanceof ShadowRoot && root.host.localName === "app-ribbon"
      && this.closest(".ribbon-content, .file-quick-actions") && !this.parentElement?.closest("ribbon-menu, ribbon-button")) {
      this.touchPointer = this.ownerDocument.defaultView?.matchMedia("(pointer: coarse)")
      this.touchPointer?.addEventListener("change", this.updateTouchMenu)
      this.updateTouchMenu()
    }
    document.addEventListener("pointerdown", this.handleDocumentPointerDown)
    document.addEventListener("keydown", this.handleDocumentKeydown)
  }

  disconnectedCallback() {
    this.touchPointer?.removeEventListener("change", this.updateTouchMenu)
    this.touchPointer = undefined
    this.touchMenu = false
    this.insertionHover.clear(this)
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown)
    document.removeEventListener("keydown", this.handleDocumentKeydown)
    this.closeSubmenuPopover()
    this.hideDetails()
    this.hidePopoverElement(this.renderRoot.querySelector<HTMLElement>(".button-notification"))
    if(this.notificationTimer !== undefined) clearTimeout(this.notificationTimer)
    this.anchors.destroy()
    super.disconnectedCallback()
  }

  protected updated(changedProperties: Map<PropertyKey, unknown>) {
    if(changedProperties.has("disabled") && this.disabled || changedProperties.has("insertionDisabled") && this.insertionDisabled) this.insertionHover.clear(this)
    if(changedProperties.has("disabled") && this.disabled && this.submenuOpen) {
      this.closeSubmenuPopover()
    }
    if(changedProperties.has("details") || changedProperties.has("variant")
      || changedProperties.has("disabled") || changedProperties.has("disabledReason") || changedProperties.has("disabledTitle")
      || changedProperties.has("insertionDisabled")) {
      this.refreshDetailsPreview()
    }
    if(this.detailsOpen && (changedProperties.has("detailsOpen") || changedProperties.has("detailsPreview"))) {
      const video = this.detailsPreview?.element
      if(video instanceof HTMLVideoElement) void this.updateComplete.then(() => {
        if(this.detailsOpen && this.detailsPreview?.element === video) {
          // Keep the decoded frame visible if the browser blocks playback.
          void video.play().catch(() => {})
        }
      })
    }
  }

  showNotification(message: string, duration = 1800) {
    if(this.notificationTimer !== undefined) clearTimeout(this.notificationTimer)
    this.notification = message
    this.notificationVisible = true
    if(this.variant === "reader-sharing") void this.updateComplete.then(() => {
      if(!this.isConnected || !this.notificationVisible) return
      const bubble = this.renderRoot.querySelector<HTMLElement>(".button-notification")
      const row = this.renderRoot.querySelector<HTMLElement>(".button-row")
      if(!bubble || !row) return
      this.showPopoverElement(bubble)
      this.anchors.bind(bubble, row, popupAnchorCSS(8) + "position-area:bottom span-left;justify-self:end;")
      this.anchors.refresh()
    })
    this.notificationTimer = setTimeout(() => {
      this.notificationVisible = false
      const bubble = this.renderRoot.querySelector<HTMLElement>(".button-notification")
      if(bubble) this.anchors.release(bubble)
      this.hidePopoverElement(bubble)
      this.notificationTimer = undefined
    }, duration)
  }

  private dispatchClick(action: string, closeSubmenu = true) {
    if(closeSubmenu) this.closeSubmenuPopover()
    this.dispatchEvent(new CustomEvent<{label: string, keepDrawerOpen?: boolean, openDrawer?: boolean}>("ribbon-button-click", {
      detail: {
        label: action || this.label,
        keepDrawerOpen: this.keepDrawerOpen,
        ...(this.openDrawer ? {openDrawer: true} : {}),
      },
      bubbles: true,
      composed: true,
    }))
  }

  private dispatchIconAction() {
    this.dispatchClick(this.iconAction, false)
    if(!this.submenuOpen && this.hasDropdown) {
      const trigger = this.renderRoot.querySelector<HTMLButtonElement>(".submenu-trigger")
      if(trigger) this.openSubmenu(trigger)
    }
  }

  private dispatchIconHover(hovered: boolean) {
    this.dispatchEvent(new CustomEvent<{hovered: boolean}>("ribbon-icon-hover", {
      detail: {hovered}, bubbles: true, composed: true,
    }))
  }

  private dispatchInsertionHover(hovered: boolean, source: InsertionHoverSource) {
    const action = this.action || this.label
    const tag = ribbonElementTag(this.label, action)
    const eligible = !isWidgetConversionAction(action) && showsInsertionHover(action)
      && ((this.variant === "insertion" && Boolean(tag)) || isRibbonInsertionDragAction(action))
      && !this.disabled && !this.insertionDisabled
    this.insertionHover.update(this, source, hovered, eligible, tag)
  }

  private handleClick(event: Event) {
    if(this.disabled || this.insertionDisabled) {
      event.preventDefault()
      event.stopPropagation()
      if(this.disabledTooltip) this.showDetails()
      return
    }
    if(this.touchMenu || this.dropdownOnClick && this.hasDropdown) {
      this.toggleSubmenu(event)
      return
    }
    this.dispatchClick(this.action)
  }

  private handleCornerClick() {
    this.dispatchClick(this.cornerAction || this.action)
  }

  private toggleSubmenu(event: Event) {
    if(this.submenuOpen) {
      this.closeSubmenuPopover()
    }
    else {
      this.openSubmenu(event.currentTarget as HTMLButtonElement)
    }
  }

  private openSubmenu(trigger: HTMLButtonElement) {
    if(this.submenuOpen) return
    this.submenuTrigger = trigger
    this.submenuOpen = true
    this.dispatchEvent(new CustomEvent("ribbon-dropdown-open", {bubbles: true, composed: true}))
    void this.updateComplete.then(async () => {
        const submenu = this.renderRoot.querySelector<RibbonMenu>("ribbon-menu")
        if(!submenu || !this.submenuOpen || !this.isConnected) return
        if(submenu instanceof LitElement) await submenu.updateComplete
        if(!this.submenuOpen || !this.isConnected) return
        this.showPopoverElement(submenu)
        const row = this.renderRoot.querySelector<HTMLElement>(".button-row")!
        const galleryHeight = submenu.gallery ? "max-height:calc(100% - 8px);" : ""
        this.anchors.bind(submenu, row, popupAnchorCSS(-1) + `min-width:min(anchor-size(width),calc(100vw - 16px));${galleryHeight}`)
        this.anchors.refresh()
        // Border joins describe the native placement; they do not position it.
        const join = popupJoinGeometry(row.getBoundingClientRect(), submenu.getBoundingClientRect(), {edgeTolerance: 0})
        submenu.focusEditingLabel()
        if(this.touchMenu || this.variant === "element-conversion") {
          const commands = this.dropdown === null ? submenu : submenu.querySelector<RibbonMenu>("ribbon-menu")
          if(commands) {
            await commands.updateComplete
            if(this.submenuOpen) commands.renderRoot.querySelector<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)')?.focus({preventScroll: true})
          }
        }
        if(join) {
          row.setAttribute("data-connected", join.placement)
          submenu.setAttribute("data-connected", join.placement)
          submenu.style.setProperty("--ribbon-menu-join-left", `${join.left + 1}px`)
          submenu.style.setProperty("--ribbon-menu-join-width", `${join.width}px`)
          submenu.style.setProperty("--ribbon-menu-border-radius", join.borderRadius)
        }
    })
  }

  private handleSubmenuClick(event: CustomEvent<{keepDrawerOpen?: boolean}>) {
    if(!event.detail.keepDrawerOpen) this.closeSubmenuPopover()
  }

  closeSubmenu() {
    this.closeSubmenuPopover()
  }

  private renderIcon() {
    if(this.loading) return html`<span class="button-icon icon-loading" aria-hidden="true"></span>`
    if(this.variant === "widget-action" && !this.icon) return nothing
    if(this.variant === "qr") return html`
      <span class="button-icon" aria-hidden="true">
        <webwriter-qr-code .value=${this.qrValue} .size=${56}></webwriter-qr-code>
      </span>
    `
    const icon = this.icon || this.action || this.label
    if(this.iconPath) return html`<span class="button-icon shape-preview" aria-hidden="true">
      <svg viewBox="-10 -10 120 120" focusable="false"><path d=${this.iconPath} fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"></path></svg>
    </span>`
    return keyed(this.iconUrl, html`<span class=${`button-icon${this.iconUrl ? " image-icon" : ""}`}
      ?data-package-icon=${this.variant === "package" || icon === "Packages" || Boolean(this.iconUrl)} aria-hidden="true">
      <slot name="icon">${this.hoverIcon ? html`<span class="button-icon-default">${ribbonIcon(icon)}</span>` : ribbonIcon(icon)}
      ${this.hoverIcon ? html`<span class="button-icon-hover">${ribbonIcon(this.hoverIcon)}</span>` : nothing}</slot>
      ${this.renderIconImage()}
    </span>`)
  }

  private renderIconImage() {
    return this.iconUrl ? html`<img
      src=${this.iconUrl}
      alt=""
      draggable="false"
      @error=${(event: Event) => {
        const image = event.currentTarget as HTMLImageElement
        image.parentElement?.classList.remove("image-icon")
        image.remove()
      }}
    />` : nothing
  }

  private scheduleDetailsShow = () => {
    this.cancelDetailsHide()
    if(this.detailsOpen || this.detailsShowTimer !== undefined || !(this.disabledTooltip || this.details)) return
    this.detailsShowTimer = setTimeout(() => {
      this.detailsShowTimer = undefined
      this.showDetails()
    }, 500)
    void this.startDetailsPreview()
  }

  private cancelDetailsShow = () => {
    if(this.detailsShowTimer !== undefined) clearTimeout(this.detailsShowTimer)
    this.detailsShowTimer = undefined
  }

  private showDetails = () => {
    this.cancelDetailsShow()
    this.cancelDetailsHide()
    if(this.detailsOpen) return
    if(!(this.disabledTooltip || this.details) || !this.isConnected) return
    this.detailsOpen = true
    void this.startDetailsPreview()
    void this.updateComplete.then(() => {
      if(!this.detailsOpen || !this.isConnected) return
      const details = this.renderRoot.querySelector<HTMLElement>(".details")
      if(!details) return
      this.showPopoverElement(details)
      this.anchors.bind(details, this, popupAnchorCSS(6) + (this.disabledTooltip
        ? "position-area:top span-left;justify-self:end;align-self:end;max-width:min(17rem, calc(100vw - 16px));"
        : "position-area:left span-bottom;justify-self:end;align-self:start;margin:0 6px;"))
      this.anchors.refresh()
    })
  }

  private cancelDetailsHide = () => {
    if(this.detailsHideTimer !== undefined) clearTimeout(this.detailsHideTimer)
    this.detailsHideTimer = undefined
  }

  private leaveDetails = (event: MouseEvent) => {
    const next = event.relatedTarget
    if(next instanceof Node && [".button-row", ".details"].some(selector => this.renderRoot.querySelector(selector)?.contains(next))) return
    this.cancelDetailsShow()
    if(!this.detailsOpen) {
      this.stopDetailsPreview()
      return
    }
    this.cancelDetailsHide()
    this.detailsHideTimer = setTimeout(this.hideDetails, 120)
  }

  private hideDetails = () => {
    this.cancelDetailsShow()
    this.cancelDetailsHide()
    this.stopDetailsPreview()
    const details = this.renderRoot.querySelector<HTMLElement>(".details")
    if(details) this.anchors.release(details)
    this.hidePopoverElement(details)
    this.detailsOpen = false
  }

  private refreshDetailsPreview = () => {
    this.stopDetailsPreview()
    void this.startDetailsPreview()
  }

  private async startDetailsPreview() {
    const candidates = this.details?.previewCandidates
    if(this.detailsPreviewAbort || !this.isConnected || (!this.detailsOpen && this.detailsShowTimer === undefined)
      || this.disabledTooltip || this.variant !== "package" || !candidates?.length) return
    const {signal} = this.detailsPreviewAbort = new AbortController()
    const motion = matchMedia("(prefers-reduced-motion: reduce)")
    motion.addEventListener?.("change", this.refreshDetailsPreview, {signal})
    const available = motion.matches ? candidates.filter(candidate => candidate.kind === "image") : candidates
    if(!available.length) return
    // Versioned URLs and their order distinguish locales, local revisions, and reduced motion.
    const cacheKey = JSON.stringify(available)
    const cache = detailsPreviewCaches.get(this.ownerDocument)
    const cached = cache?.get(cacheKey)
    if(cached) {
      cache!.delete(cacheKey)
      if(!(cached.element instanceof HTMLVideoElement && cached.element.error)) {
        this.detailsPreview = cached
        return
      }
      disposePackagePreview(cached)
    }
    this.detailsPreviewLoading = true
    const preview = await loadPackagePreview(available, signal)
    if(signal.aborted) {
      if(preview) disposePackagePreview(preview)
      return
    }
    this.detailsPreview = preview && {...preview, cacheKey}
    this.detailsPreviewLoading = false
  }

  private stopDetailsPreview() {
    this.detailsPreviewAbort?.abort()
    this.detailsPreviewAbort = undefined
    this.detailsPreviewLoading = false
    const preview = this.detailsPreview
    if(!preview) return
    this.detailsPreview = undefined
    const {element, cacheKey} = preview
    if(element instanceof HTMLVideoElement) {
      element.pause()
      if(element.error) {
        disposePackagePreview(preview)
        return
      }
      element.currentTime = 0
    }
    element.remove()
    let cache = detailsPreviewCaches.get(this.ownerDocument)
    if(!cache) detailsPreviewCaches.set(this.ownerDocument, cache = new Map())
    const replaced = cache.get(cacheKey)
    if(replaced) {
      disposePackagePreview(replaced)
      cache.delete(cacheKey)
    }
    cache.set(cacheKey, preview)
    if(cache.size > detailsPreviewCacheLimit) {
      const [oldestKey, oldest] = cache.entries().next().value!
      disposePackagePreview(oldest)
      cache.delete(oldestKey)
    }
  }

  private get hasDropdown() {
    return this.submenu.length > 0 || Boolean(this.submenuGroups?.length) || this.dropdown !== null
  }

  private touchMenuActions(groups: RibbonMenuGroup[]): RibbonMenuButton[] {
    const actions = (buttons: RibbonMenuButton[]): string[] => buttons.flatMap(button => {
      if(typeof button === "string") return [button]
      return [...(button.menuOnly ? [] : [button.action ?? button.label]),
        ...actions(button.submenu ?? []), ...(button.submenuGroups ?? []).flatMap(group => actions(group.buttons))]
    })
    const existing = new Set(groups.flatMap(group => actions(group.buttons)))
    const items: RibbonMenuButton[] = []
    const add = (action: string, label: string, icon: string, details: Partial<Exclude<RibbonMenuButton, string>> = {}) => {
      if(!action || existing.has(action)) return
      existing.add(action)
      items.push({action, label, icon, keepDrawerOpen: this.keepDrawerOpen, ...details})
    }
    if(!(this.dropdownOnClick && this.hasDropdown) && !this.dropdownIncludesAction) {
      add(this.action || this.label, this.label, this.icon || this.label, {
        literalLabel: this.literalLabel, shortcut: this.shortcut, checked: this.toggle ? this.active : undefined, iconUrl: this.iconUrl,
      })
    }
    add(this.iconAction, this.iconActionLabel || this.iconAction, this.hoverIcon || this.icon)
    if(this.corner) add(this.cornerAction || this.action, this.cornerLabel || this.label, "Reject")
    if(this.packageUpdate) add(this.packageUpdate.action, this.packageUpdate.label, "Refresh", {literalLabel: true, disabled: this.loading})
    return items
  }

  private get disabledTooltip() {
    return this.disabled ? this.disabledTitle ? "" : this.disabledReason
      : this.insertionDisabled ? "Unavailable at the current selection" : ""
  }

  protected willUpdate(changed: Map<PropertyKey, unknown>) {
    if(changed.has("touchMenu") && this.submenuOpen) this.closeSubmenuPopover()
    if((this.detailsOpen || this.detailsShowTimer !== undefined) && !(this.disabledTooltip || this.details)) this.hideDetails()
  }

  render() {
    const hasDropdown = this.touchMenu || this.hasDropdown
    const showSubmenuTrigger = !this.touchMenu && (hasDropdown || this.openDrawer) && (!this.dropdownOnClick || Boolean(this.iconAction))
    const action = this.action || this.label
    const conversion = isWidgetConversionAction(action)
    const rawLabel = this.literalLabel || ["package", "widget-action", "element-conversion"].includes(this.variant) || conversion
    const label = rawLabel ? this.label : t(this.label)
    const hoverSubmenus = this.variant === "insertion" || this.variant === "package" || action === "Formula"
    const dragAction = this.dragAction ?? action
    const dragTag = !conversion && (this.variant === "insertion" || dragAction === "Formula") ? ribbonElementTag(this.label, dragAction) : null
    const dragPackageInsertion = this.variant === "package" && ribbonInsertionAction(dragAction) ? dragAction : null
    const shapeGallery = this.submenu.some(item => typeof item !== "string" && item.category)
    const menuLabel = t("{label} options", {label})
    const optionGroups = this.submenuGroups ?? [{label: menuLabel, buttons: this.submenu}]
    const primaryActions = this.touchMenu ? this.touchMenuActions(optionGroups) : []
    const actionGroups = primaryActions.length ? [{label: menuLabel, buttons: primaryActions}] : []
    const visibleGroups = this.touchMenu ? [...actionGroups, ...optionGroups.filter(group => group.buttons.length || group.content)] : optionGroups
    const menuGroups = this.dropdown === null && (!shapeGallery || this.submenuOpen)
      ? visibleGroups : []
    const disabledTooltip = this.disabledTooltip
    const disabledTitle = this.disabled ? this.disabledTitle : ""
    const showDetailsPreview = this.detailsOpen && (this.detailsPreviewLoading || this.detailsPreview)
    const title = this.variant === "element-conversion" ? t("Conversion options for {label}", {label})
      : action.startsWith("widget-conversion:") ? t("Convert to {label}", {label})
      : `${label}${this.selectionCount > 0 ? ` +${this.selectionCount}`: ""}${this.shortcut ? ` (${this.shortcut})`: ""}`
    return html`
      <div class=${`button-row${!this.touchMenu && (hasDropdown || this.openDrawer) ? " has-submenu" : ""}${!this.touchMenu && this.corner ? " has-corner" : ""}${!this.touchMenu && this.iconAction ? " has-icon-action" : ""}`}
        @mouseenter=${this.scheduleDetailsShow} @mouseleave=${this.leaveDetails}>
        ${this.iconAction && !this.touchMenu ? html`
          <button
            class="icon-action-trigger"
            type="button"
            aria-label=${this.iconActionLabel ? t(this.iconActionLabel) : this.iconAction}
            title=${this.iconActionLabel ? t(this.iconActionLabel) : this.iconAction}
            ?disabled=${this.disabled}
            @mouseenter=${() => this.dispatchIconHover(true)}
            @mouseleave=${() => this.dispatchIconHover(false)}
            @focus=${() => this.dispatchIconHover(true)}
            @blur=${() => this.dispatchIconHover(false)}
            @click=${this.dispatchIconAction}
          >${this.renderIcon()}</button>
        ` : nothing}
        <button
          class="main-button"
          ?data-conversion=${conversion}
          type="button"
          draggable=${String(Boolean(dragTag || dragPackageInsertion) && !this.disabled && !this.insertionDisabled)}
          aria-label=${conversion ? title : label}
          aria-disabled=${disabledTooltip || disabledTitle ? "true" : nothing}
          aria-describedby=${disabledTooltip ? "disabled-reason" : nothing}
          aria-description=${disabledTitle || nothing}
          ?data-disabled-title=${disabledTitle}
          aria-busy=${this.loading ? "true" : nothing}
          aria-pressed=${this.toggle && !this.touchMenu ? String(this.active) : nothing}
          aria-haspopup=${(this.touchMenu || this.dropdownOnClick) && hasDropdown ? this.dropdown !== null ? "dialog" : "menu" : nothing}
          aria-expanded=${(this.touchMenu || this.dropdownOnClick) && hasDropdown ? String(this.submenuOpen) : nothing}
          title=${disabledTitle || (disabledTooltip ? "" : title)}
          ?disabled=${this.disabled && !disabledTooltip && !disabledTitle}
          @mouseenter=${() => this.dispatchInsertionHover(true, "pointer")}
          @mouseleave=${() => this.dispatchInsertionHover(false, "pointer")}
          @focus=${() => { this.showDetails(); this.dispatchInsertionHover(true, "focus") }}
          @blur=${() => { this.hideDetails(); this.dispatchInsertionHover(false, "focus") }}
          @click=${this.handleClick}
          @dragstart=${(event: DragEvent) => {
            if(this.disabled || this.insertionDisabled) { event.preventDefault(); return }
            this.insertionHover.clear(this)
            const icon = (event.currentTarget as HTMLElement).querySelector(".button-icon")
            startInsertionDrag(event, dragTag, dragPackageInsertion, icon, this.dragHTML)
          }}
        >
          ${this.iconAction && !this.touchMenu ? nothing : this.renderIcon()}
          <span class="button-label">
            <span class="button-label-text" dir="auto">${label}</span>
            ${this.selectionCount > 0 ? html`<small class="selection-count">+${this.selectionCount}</small>`: ""}
          </span>
          ${this.variant === "element-conversion" ? html`<span class="submenu-chevron" aria-hidden="true"></span>` : nothing}
        </button>
        ${this.packageUpdate && !this.touchMenu ? html`
          <button class="package-update" type="button" aria-label=${this.packageUpdate.label} title=${this.packageUpdate.label}
            ?disabled=${this.loading || this.disabled} @click=${() => this.dispatchClick(this.packageUpdate!.action)}>
            ${ribbonIcon("Refresh")}
          </button>
        ` : nothing}
        <slot name="trailing"></slot>
        ${this.corner === "close" && !this.touchMenu ? html`
          <button
            class="submenu-toggle corner-trigger"
            type="button"
            aria-label=${this.cornerLabel || t("Manage {label}", {label})}
            title=${this.cornerLabel || t("Manage {label}", {label})}
            ?disabled=${this.disabled}
            @click=${this.handleCornerClick}
          >
            <span class="button-icon corner-icon" aria-hidden="true">${ribbonIcon("Reject")}</span>
          </button>
        ` : ""}
        ${showSubmenuTrigger ? html`
          <button
            class="submenu-toggle submenu-trigger"
            type="button"
            aria-label=${t("Show more {label} options", {label})}
            title=${t("Show more {label} options", {label})}
            aria-haspopup=${this.openDrawer ? nothing : this.dropdown !== null ? "dialog" : "menu"}
            aria-expanded=${this.openDrawer ? nothing : this.submenuOpen}
            ?disabled=${this.disabled}
            @click=${this.openDrawer ? this.handleClick : this.toggleSubmenu}
          >
            <span class="submenu-chevron" aria-hidden="true"></span>
          </button>
        ` : ""}
        ${this.notification ? html`
          <span
            class=${`button-notification${this.notificationVisible ? " visible" : ""}`}
            popover=${this.variant === "reader-sharing" ? "manual" : nothing}
            role="status"
            aria-live="polite"
            aria-hidden=${this.notificationVisible ? "false" : "true"}
          >${this.notification}</span>
        ` : nothing}
      </div>
      ${hasDropdown ? html`
        <ribbon-menu
          variant="button"
          popover="manual"
          .groups=${menuGroups}
          .customContent=${this.dropdown !== null}
          .hoverSubmenus=${hoverSubmenus}
          .label=${menuLabel}
          ?no-scroll=${this.dropdownNoScroll}
          ?compact-content=${this.dropdownCompact}
          ?hidden=${!this.submenuOpen}
          @ribbon-button-click=${this.handleSubmenuClick}
        >
          ${this.dropdown !== null && (!this.lazyDropdown || this.submenuOpen) ? html`
            ${actionGroups.length ? html`<ribbon-menu variant="nested" .label=${menuLabel} .groups=${actionGroups}></ribbon-menu>` : nothing}
            <div class="button-dropdown-content">${this.dropdown}</div>
          ` : ""}
        </ribbon-menu>
      ` : ""}
      ${disabledTooltip ? html`
        <aside id="disabled-reason" class="details disabled-reason" role="tooltip" popover="manual"
          @mouseenter=${this.cancelDetailsHide} @mouseleave=${this.leaveDetails}>${disabledTooltip}</aside>
      ` : this.details ? html`
        <aside
          class=${this.variant === "package" ? `details package-details${showDetailsPreview ? " with-preview" : ""}` : "details"}
          role="tooltip"
          popover="manual"
          @mouseenter=${this.cancelDetailsHide}
          @mouseleave=${this.leaveDetails}
        >
          <div class="details-layout">
            <div class="details-copy">
              <div class="details-heading">
                ${this.variant === "package" && this.detailsOpen ? keyed(this.iconUrl, html`
                  <span class=${`button-icon details-heading-icon${this.iconUrl ? " image-icon" : ""}`} aria-hidden="true">
                    ${ribbonIcon(this.icon || "Packages")}
                    ${this.renderIconImage()}
                  </span>
                `) : nothing}
                <div>
                  <h3>${this.details.heading}</h3>
                  ${this.details.subheading ? html`<div class="details-subheading">${this.details.subheading}</div>` : ""}
                  ${this.details.authors?.length ? html`
                    <div class="details-authors" title=${this.details.authors.join(", ")}>${t("By")} ${this.details.authors.join(", ")}</div>
                  ` : ""}
                </div>
              </div>
              ${this.details.description ? html`<p class="details-description">${this.details.description}</p>` : ""}
              ${this.details.fields?.length ? html`<dl>${this.details.fields.map(field => html`<dt>${field.label}</dt><dd>${field.value}</dd>`)}</dl>` : ""}
              ${this.details.keywords?.length ? html`
                <div class="details-keywords">
                  ${this.details.keywords.map(keyword => html`
                    <span class="details-keyword" data-kind=${keyword.kind} title=${keyword.description ?? nothing}>
                      ${keyword.icon ? html`<span class="details-keyword-icon" aria-hidden="true">${ribbonIcon(keyword.icon)}</span>` : ""}
                      ${keyword.label ? html`<span>${keyword.label}</span>` : nothing}
                      ${keyword.additionalLanguages?.length ? html`
                        <span title=${keyword.additionalLanguages.join(", ")}>+${keyword.additionalLanguages.length}</span>
                      ` : nothing}
                    </span>
                  `)}
                </div>
              ` : ""}
            </div>
            ${showDetailsPreview ? html`
              <div class=${this.detailsPreviewLoading ? "details-preview icon-loading" : "details-preview"} aria-hidden="true">
                ${this.detailsPreview?.element ?? nothing}
              </div>
            ` : nothing}
          </div>
        </aside>
      ` : ""}
    `
  }
}

if(!customElements.get("ribbon-button")) {
  customElements.define("ribbon-button", RibbonButton)
}

declare global {
  interface HTMLElementTagNameMap {
    "ribbon-button": RibbonButton
  }
}
