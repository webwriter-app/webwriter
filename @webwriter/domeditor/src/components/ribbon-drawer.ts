import {LitElement, css, html} from "lit"
import {defaultChoiceBackground} from "./choice-group.styles"
import {uiMotionDisabled} from "../utility"
import {ribbonIcon} from "../ribbon-icons"
import {styleMap} from "lit/directives/style-map.js"
import {SiteLanguageController, t} from "../site-language"

export type RibbonDrawerLayoutWidths = {
  collapsed: number
  compact?: number
  expanded: number
  minimum?: number
}

/**
 * A labelled ribbon drawer with an optional second tier of controls. At narrow
 * widths it exchanges its controls for a representative summary and reuses the
 * complete control grid in a fixed-width panel below the ribbon. The marks
 * layout is intentionally fixed and does not use the second tier.
 *
 * Widths can be tailored with `--ribbon-drawer-expanded-width`,
 * `--ribbon-drawer-compact-width`, `--ribbon-drawer-collapsed-width`,
 * `--ribbon-drawer-min-width`, and `--ribbon-drawer-width`.
 */
export class RibbonDrawer extends LitElement {
  private readonly locale = new SiteLanguageController(this)
  static properties = {
    collapsed: {type: Boolean, reflect: true},
    compact: {type: Boolean, reflect: true},
    drawerOpen: {type: Boolean, reflect: true, attribute: "drawer-open"},
    drawerContentOpen: {type: Boolean, reflect: true, attribute: "drawer-visible"},
    drawerSettled: {type: Boolean, reflect: true, attribute: "drawer-settled"},
    drawerScrollable: {type: Boolean, reflect: true, attribute: "drawer-scrollable"},
    expandable: {type: Boolean, reflect: true},
    advancedCount: {type: Number, attribute: false},
    icon: {type: String},
    iconUrl: {type: String, attribute: "icon-url"},
    iconPath: {type: String, attribute: "icon-path"},
    iconBadge: {type: String, attribute: "icon-badge"},
    label: {type: String},
    displayLabel: {attribute: false},
    elementCount: {type: Number, attribute: "element-count"},
    showPaneIcon: {type: Boolean, attribute: "show-pane-icon"},
    selectableHeading: {type: Boolean, attribute: "selectable-heading"},
    hidePaneLabel: {type: Boolean, reflect: true, attribute: "hide-pane-label"},
    layout: {type: String, reflect: true},
    pane: {type: Boolean, reflect: true},
    singleColumn: {type: Boolean, reflect: true, attribute: "single-column"},
  }

  static styles = css`
    :host {
      --ribbon-drawer-expanded-width: 13.25rem;
      --ribbon-drawer-compact-width: var(--ribbon-drawer-expanded-width);
      --ribbon-drawer-collapsed-width: 5.25rem;
      --ribbon-drawer-min-width: var(--ribbon-drawer-expanded-width);
      --ribbon-drawer-width: var(--ribbon-drawer-expanded-width);
      --ribbon-drawer-height: 5.625rem;
      --ribbon-drawer-more-height: 5.85rem;
      --ribbon-drawer-panel-padding-block: 0.5rem;
      --ribbon-drawer-inline-start: 0;
      --ribbon-drawer-inline-end: auto;
      display: block;
      flex: 0 0 var(--ribbon-drawer-expanded-width);
      position: relative;
      z-index: 0;
      min-width: var(--ribbon-drawer-min-width);
    }

    :host([layout="marks"]) {
      --ribbon-drawer-expanded-width: 18.475rem;
      --font-dropdown-width: calc(var(--ribbon-drawer-expanded-width) - 1rem - 2px);
      --ribbon-drawer-height: 8.35rem;
      --ribbon-drawer-more-height: 3.9rem;
      --ribbon-drawer-panel-padding-block: 0.375rem;
    }

    :host([layout="text"]) {
      --ribbon-drawer-expanded-width: 9.25rem;
    }

    :host([layout="lists"]) {
      --ribbon-drawer-expanded-width: 5.25rem;
    }

    :host([layout="elements"]) {
      --ribbon-drawer-expanded-width: 18.65rem;
      --ribbon-drawer-compact-width: 8rem;
      /* The gallery is a second tier below the two-row Elements controls. */
      --ribbon-drawer-height: 9rem;
      --ribbon-drawer-more-height: min(28rem, calc(100vh - 4.5rem));
    }

    :host([layout="media"]) {
      --ribbon-drawer-expanded-width: 13.25rem;
    }

    :host([layout="interactive"]) {
      --ribbon-drawer-expanded-width: 5.25rem;
    }

    :host([layout="table-layout"]) {
      --ribbon-drawer-expanded-width: 20.25rem;
    }

    :host([layout="table-borders"]) {
      --ribbon-drawer-expanded-width: 16.25rem;
    }

    :host([layout="table-background"]) {
      --ribbon-drawer-expanded-width: 9.25rem;
    }

    :host([layout="comments"]) {
      --ribbon-drawer-expanded-width: 17rem;
    }

    :host([layout="graphic"]) {
      --ribbon-drawer-expanded-width: 18.5rem;
    }

    :host([layout="graphic-geometry"]) {
      --ribbon-drawer-expanded-width: 24rem;
    }

    :host([layout="graphic-text"]) {
      --ribbon-drawer-expanded-width: 13rem;
    }

    :host([layout="graphic-connector"]) {
      --ribbon-drawer-expanded-width: 12.5rem;
    }

    :host([layout="graphic-canvas"]) {
      --ribbon-drawer-expanded-width: 13rem;
    }

    :host([layout="graphic-arrange"]) {
      --ribbon-drawer-expanded-width: 25rem;
    }

    :host([layout="elements"]) .controls {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 0;
      padding-bottom: 0.25rem;
      overflow: hidden;
    }

    :host([layout="elements"][compact]) .controls {
      padding-bottom: 0.25rem;
    }

    .elements-primary-controls {
      box-sizing: border-box;
      display: grid;
      flex: 0 0 var(--elements-header-height, 5.625rem);
      grid-template-columns: repeat(5, minmax(0, 1fr));
      grid-template-rows: repeat(2, minmax(0, 1fr));
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
      align-content: stretch;
      align-items: center;
      min-height: 0;
      overflow: hidden;
    }

    :host([layout="elements"][compact]) .elements-primary-controls {
      flex-basis: var(--elements-header-height, 5.625rem);
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-rows: repeat(2, minmax(0, 1fr));
      grid-auto-flow: row;
      grid-auto-columns: minmax(0, 1fr);
    }

    :host([layout="elements"][collapsed]) .elements-primary-controls {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }

    .elements-gallery-controls {
      box-sizing: border-box;
      flex: 1 1 auto;
      min-height: 0;
      overflow: hidden;
      scrollbar-width: thin;
    }

    :host([layout="elements"][drawer-open][drawer-settled][drawer-scrollable]) .elements-gallery-controls {
      overflow-y: auto;
    }

    /* The primary region owns the two insertion rows; the gallery begins
     * after it instead of participating in the header's auto-placement. */
    :host([layout="elements"]) ::slotted(.layout-gallery) {
      min-width: 0;
    }

    :host([layout="file"]) {
      --ribbon-drawer-expanded-width: 17.5rem;
      --ribbon-drawer-width: min(17.5rem, calc(100vw - 1rem));
    }

    :host([layout="settings"]) {
      --ribbon-drawer-expanded-width: 3.25rem;
      --ribbon-drawer-collapsed-width: 3.25rem;
      --ribbon-drawer-width: min(44rem, calc(100vw - 1rem));
      --ribbon-drawer-height: min(42rem, calc(100vh - 9rem));
      --ribbon-drawer-panel-padding-block: 0;
    }

    :host([layout="sharing"]) {
      --ribbon-drawer-expanded-width: 10.25rem;
      --ribbon-drawer-width: min(10.25rem, calc(100vw - 1rem));
      --ribbon-drawer-height: 6rem;
    }

    :host([layout="sharing-preview"]) {
      --ribbon-drawer-expanded-width: 4.5rem;
      --ribbon-drawer-width: min(4.5rem, calc(100vw - 1rem));
      --ribbon-drawer-height: 6rem;
    }

    :host([layout="learners"]) {
      --ribbon-drawer-expanded-width: 20rem;
      --ribbon-drawer-min-width: 0;
      flex: 1 1 0;
      container: reader-sharing / inline-size;
    }

    :host([layout="metadata"]) {
      --ribbon-drawer-expanded-width: 17rem;
    }

    :host([layout="document-head"]) {
      --ribbon-drawer-expanded-width: 25rem;
      --ribbon-drawer-width: min(25rem, calc(100vw - 1rem));
      --ribbon-drawer-height: min(29rem, calc(100vh - 3rem));
      --ribbon-drawer-more-height: 24rem;
    }

    :host([layout="history-versions"]) {
      --ribbon-drawer-expanded-width: 26rem;
      --ribbon-drawer-width: min(26rem, calc(100vw - 1rem));
      flex-grow: 1;
    }

    :host([layout="element-style"]) {
      --ribbon-drawer-expanded-width: 22.5rem;
      --ribbon-drawer-width: min(33rem, calc(100vw - 1rem));
      --ribbon-drawer-height: min(32rem, calc(100vh - 3rem));
      --ribbon-drawer-more-height: min(27rem, calc(100vh - 8rem));
      --ribbon-drawer-panel-padding-block: 0.35rem;
    }

    :host([layout="development"]) {
      --ribbon-drawer-expanded-width: 10rem;
    }

    :host([layout="packages"]) {
      /* The compact one-column package grid remains fully usable at this
       * width. Keeping the responsive minimum in line with that layout stops
       * the overflow coordinator from replacing Packages with its pullout
       * before the grid needs to collapse. */
      --ribbon-drawer-expanded-width: 12rem;
      --ribbon-drawer-min-width: 8rem;
      --ribbon-drawer-width: min(42rem, calc(100vw - 1rem));
      --ribbon-drawer-height: 10rem;
      --ribbon-drawer-more-height: 8rem;
      --ribbon-drawer-viewport-bottom-margin: 0.5rem;
      flex-grow: 1;
      flex-shrink: 1;
    }

    :host([compact]) {
      flex: 0 0 var(--ribbon-drawer-compact-width);
      min-width: var(--ribbon-drawer-compact-width);
    }

    :host([collapsed]) {
      flex: 0 0 var(--ribbon-drawer-collapsed-width);
      min-width: var(--ribbon-drawer-collapsed-width);
    }

    :host([drawer-open]),
    :host([drawer-visible]) {
      z-index: 3;
    }

    .drawer {
      --collapsed-drawer-height: calc(100% - var(--ribbon-drawer-more-height));
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      position: relative;
      anchor-name: --responsive-ribbon-drawer;
      height: 100%;
      max-height: var(--drawer-collapsed-height, 100%);
      min-height: 0;
      padding: 0 0.5rem;
      border: 1px solid transparent;
      border-right-color: #d8dee6;
      background: #f2f2f2;
    }

    :host(:last-child) .drawer {
      border-right-color: transparent;
    }

    :host([layout="packages"]) .drawer {
      border-right-color: #d8dee6;
    }

    :host([layout="marks"]) .drawer {
      border-left-color: #d8dee6;
    }

    .drawer.expanded {
      height: calc(100% + var(--ribbon-drawer-more-height));
      max-height: calc(100% + var(--ribbon-drawer-more-height));
      border-color: transparent;
      border-right-color: #d8dee6;
      border-bottom-color: #d8dee6;
      border-left-color: #d8dee6;
      background: #f2f2f2;
      box-shadow: 0 0.45rem 1rem rgb(0 0 0 / 18%);
      clip-path: inset(0 -1rem -1rem -1rem);
    }

    .drawer.expanded.closing {
      clip-path: inset(0 -1rem calc(100% - var(--drawer-collapsed-height, 100%)) -1rem);
    }

    :host([layout="marks"]) .drawer.expanded {
      height: auto;
    }

    .controls {
      box-sizing: border-box;
      display: grid;
      flex: 1 1 auto;
      grid-template-rows: repeat(2, minmax(0, 1fr));
      grid-auto-flow: column;
      grid-auto-columns: 4rem;
      align-content: stretch;
      align-items: center;
      gap: 0;
      padding-bottom: 0.25rem;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }

    slot {
      display: contents;
    }

    slot[hidden] {
      display: none;
    }

    :host([layout="marks"]) .controls {
      grid-template-columns: repeat(7, 1.75rem) 3.5rem;
      grid-template-rows: repeat(2, minmax(0, 1fr));
      grid-auto-flow: row;
      grid-auto-columns: auto;
      grid-auto-rows: minmax(0, 1fr);
      align-content: stretch;
      align-items: center;
      gap: 0.2rem;
      padding-top: 0;
      padding-bottom: 0.25rem;
      overflow-x: hidden;
      overflow-y: hidden;
    }

    :host([layout="comments"]) .controls {
      grid-template-columns: minmax(8rem, 1fr) repeat(2, 4rem);
      grid-template-rows: repeat(2, minmax(0, 1fr));
      grid-auto-flow: column;
      grid-auto-columns: 4rem;
      gap: 0.15rem;
    }

    :host([layout="comments"]) ::slotted(.comment-editor) {
      grid-row: 1 / 3;
      align-self: stretch;
      min-width: 0;
    }

    :host([layout="packages"]) .controls {
      grid-template-columns: repeat(auto-fill, minmax(min(8rem, 100%), 1fr));
      /* Match the equal fixed tracks used when the drawer opens, including
       * how the browser rounds fractional row heights. */
      grid-template-rows: repeat(3, calc(100% / 3));
      grid-auto-flow: row;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-rows: minmax(0, 1fr);
      align-content: stretch;
      align-items: stretch;
      scrollbar-width: none;
      overflow-x: visible;
      overflow-y: clip;
    }

    :host([layout="graphic"]) .controls {
      grid-template-rows: repeat(2, minmax(0, 1fr));
      grid-auto-flow: column;
      grid-auto-columns: 3.5rem;
    }

    :host([layout="graphic-geometry"]) .controls,
    :host([layout="graphic-text"]) .controls,
    :host([layout="graphic-connector"]) .controls,
    :host([layout="graphic-arrange"]) .controls {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr);
      grid-auto-flow: row;
      grid-auto-columns: minmax(0, 1fr);
      align-items: stretch;
    }

    :host([layout="packages"][single-column]) .controls {
      grid-template-columns: minmax(0, 1fr);
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-flow: row;
    }

    :host([layout="file"]) .controls {
      grid-template-columns: repeat(4, minmax(0, 1fr));
      grid-template-rows: repeat(2, minmax(0, 1fr));
      grid-auto-flow: row;
      grid-auto-columns: minmax(0, 1fr);
      gap: 0.1rem;
    }

    :host([layout="sharing"]) .controls {
      grid-template-columns: minmax(5rem, 1.15fr) minmax(0, 1fr);
      grid-template-rows: repeat(2, minmax(0, 1fr));
      grid-auto-flow: row;
      grid-auto-columns: minmax(0, 1fr);
      gap: 0.1rem;
    }

    :host([layout="sharing-preview"]) .drawer {
      padding-inline: 0.2rem;
    }

    :host([layout="sharing-preview"]) .controls {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: repeat(2, minmax(0, 1fr));
      grid-auto-flow: row;
      grid-auto-columns: minmax(0, 1fr);
      gap: 0.1rem;
    }

    :host([layout="learners"]) .controls {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: 2rem minmax(0, 1fr);
      grid-auto-flow: row;
      gap: 0.15rem;
      align-items: stretch;
    }

    :host([layout="learners"]) .drawer {
      padding-inline-start: 0;
      border-left: 0;
    }

    :host([layout="learners"]) ::slotted(.reader-sharing-bar) {
      grid-column: 1;
      grid-row: 1;
    }

    :host([layout="learners"]) ::slotted(.reader-learners) {
      grid-column: 1;
      grid-row: 2;
    }

    :host([layout="metadata"]) .controls,
    :host([layout="development"]) .controls {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr);
      grid-auto-flow: row;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-rows: minmax(0, 1fr);
    }

    :host([layout="document-head"]) .controls {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      padding-bottom: 0.25rem;
    }

    :host([layout="settings"]) .controls {
      display: block;
    }

    :host([layout="history-versions"]) .controls {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: minmax(0, 1fr);
      grid-auto-flow: row;
      grid-auto-columns: minmax(0, 1fr);
      grid-auto-rows: minmax(0, 1fr);
      align-items: stretch;
      padding-bottom: 0;
    }

    :host([layout="element-style"]) .controls {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      padding-top: 0;
      padding-bottom: 0.25rem;
    }

    :host([layout="element-style"]) .drawer.expanded .controls {
      padding-bottom: 0;
    }

    :host([layout="element-style"]) .drawer.expanded {
      padding-right: 0;
    }

    :host([layout="document-head"]) ::slotted(document-head-editor[mode="common"]) {
      flex: 0 0 4.6rem;
      min-height: 0;
    }

    :host([layout="document-head"]) ::slotted(document-head-editor[mode="advanced"]) {
      flex: 1 1 auto;
      min-height: 0;
    }

    :host([layout="element-style"]) ::slotted(element-style-editor[mode="basic"]) {
      flex: 0 0 4.45rem;
      min-height: 0;
    }

    :host([layout="element-style"]) ::slotted(element-style-editor[mode="advanced"]) {
      flex: 1 1 auto;
      min-height: 0;
    }

    :host([layout="element-style"]) .drawer.expanded ::slotted(element-style-editor[mode="basic"]) {
      margin-right: 0.5rem;
    }

    :host([layout="packages"]) .drawer.expanded {
      height: var(--package-expanded-height, calc(100% + var(--ribbon-drawer-more-height)));
      max-height: var(--package-expanded-height, calc(100% + var(--ribbon-drawer-more-height)));
      /* Reuse the adjacent drawer's separator without shifting the grid. */
      margin-left: -1px;
      padding-left: calc(0.5rem + 1px);
      border-bottom-color: transparent;
      box-shadow: none;
    }

    :host([layout="packages"][expandable]) .drawer.expanded {
      border-bottom-color: #d8dee6;
      box-shadow: 0 0.45rem 1rem rgb(0 0 0 / 18%);
    }

    :host([layout="elements"]) .drawer.expanded {
      /* Share the preceding separator without moving the controls. */
      margin-left: -1px;
      padding-left: calc(0.5rem + 1px);
      height: var(--layout-expanded-height, calc(100% + var(--ribbon-drawer-more-height)));
      max-height: var(--layout-expanded-height, calc(100% + var(--ribbon-drawer-more-height)));
    }

    :host([layout="packages"][drawer-visible]) .controls {
      grid-template-rows: repeat(3, var(--package-row-height, 2.45rem));
      grid-auto-rows: var(--package-row-height, 2.45rem);
      flex: 0 1 auto;
      width: 100%;
      align-content: start;
      padding-top: var(--package-expanded-grid-offset, 0);
      padding-bottom: var(--package-expanded-grid-padding, 0.25rem);
      overflow-x: visible;
      overflow-y: clip;
    }

    :host([layout="packages"][drawer-open][drawer-settled][drawer-scrollable]) .controls {
      overflow-x: hidden;
      overflow-y: auto;
    }

    :host([layout="packages"][drawer-scrollable]) ::slotted(package-search) {
      /* Scrolling clips both axes, so leave room for the focus outline. */
      padding-inline: 1px;
    }

    :host([layout="packages"]) .controls::-webkit-scrollbar {
      display: none;
    }

    :host([layout="packages"]) ::slotted(ribbon-button) {
      grid-column: auto;
    }

    :host([layout="packages"]) ::slotted(package-search) {
      grid-column: auto;
      width: 100%;
    }

    :host([layout="packages"]) ::slotted(select) {
      grid-column: auto;
      width: 100%;
    }

    :host([layout="packages"][single-column]) ::slotted(ribbon-button),
    :host([layout="packages"][single-column]) ::slotted(package-search),
    :host([layout="packages"][single-column]) ::slotted(ribbon-button[variant="package"]),
    :host([layout="packages"][single-column]) ::slotted(select) {
      grid-column: 1 / -1;
    }

    :host([layout="marks"]) ::slotted(.font-family) {
      grid-column: span 3;
    }

    :host([layout="marks"]) ::slotted(.font-size) {
      grid-column: span 2;
    }

    :host([layout="marks"]) ::slotted(.mark-remove) {
      grid-column: 6;
      grid-row: 2;
    }

    :host([layout="marks"]) ::slotted(.mark-text-color) {
      grid-column: 1;
      grid-row: 2;
    }

    :host([layout="marks"]) ::slotted(.mark-background-color) {
      grid-column: 2;
      grid-row: 2;
    }

    :host([layout="marks"]) ::slotted(.mark-formula) {
      grid-column: 8;
      grid-row: 1;
    }

    :host([layout="marks"]) ::slotted(.mark-span) {
      grid-column: 8;
      grid-row: 2;
    }

    .summary {
      display: none;
    }

    .drawer-toggle {
      box-sizing: border-box;
      display: grid;
      place-items: center;
      position: absolute;
      left: 50%;
      bottom: -0.25rem;
      z-index: 1;
      justify-self: center;
      align-self: center;
      width: 5rem;
      height: 1.125rem;
      padding: 0;
      border: 1px solid transparent;
      border-radius: 0.3rem;
      color: var(--ribbon-control-color, #526b86);
      background: transparent;
      cursor: pointer;
      transform: translateX(-50%);
    }

    .drawer.expanded .drawer-toggle {
      bottom: -0.625rem;
    }

    .drawer-toggle[hidden] {
      display: none;
    }

    .drawer-toggle:hover:not(:disabled),
    .drawer-toggle[aria-expanded="true"] {
      border-color: #c8d2df;
      color: var(--ribbon-control-color, #1e4f87);
      background: #eef4fb;
    }

    .drawer-toggle:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: -1px;
    }

    .drawer-icon {
      display: block;
      box-sizing: border-box;
      width: 0.35rem;
      height: 0.35rem;
      border-right: 1.25px solid currentColor;
      border-bottom: 1.25px solid currentColor;
      transform: rotate(45deg);
      transition: var(--ww-ui-transition, transform 120ms ease);
    }

    .drawer-toggle[aria-expanded="true"] .drawer-icon {
      transform: rotate(225deg);
    }

    :host([conversion-overflow]:not([drawer-open])) .drawer-toggle::after,
    :host([has-conversions][collapsed]:not([drawer-open])) .drawer-toggle::after {
      content: "";
      position: absolute;
      width: 0.85rem;
      height: 0.85rem;
      border: 1px solid currentColor;
      border-radius: 50%;
      pointer-events: none;
    }

    :host([layout="widget"]) .controls {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 0.15rem;
    }
    :host([layout="widget"][drawer-open]) .controls {overflow: auto;}
    :host([layout="widget"]) ::slotted(*) {flex: 0 0 auto;}

    .advanced-count,
    .element-count {
      display: inline-flex; align-items: center; justify-content: center;
      min-width: 1.1rem; height: 1rem; padding: 0 0.25rem; margin-left: 0.35rem;
      box-sizing: border-box; border-radius: 999px; background: #dce7f2; color: #526b86;
      font-size: 0.6rem; font-weight: 650; font-variant-numeric: tabular-nums;
    }

    .advanced-count[data-default] {background: ${defaultChoiceBackground}; color: #52606d;}

    .drawer-toggle-label {
      display: none;
    }

    :host([collapsed]) .drawer,
    :host([collapsed]) .drawer.expanded,
    :host([collapsed]) .drawer.expanded.closing {
      height: 100%;
      max-height: 100%;
      margin-left: 0;
      padding: 0 0.25rem;
      border-color: transparent;
      border-right-color: #d8dee6;
      background: #f2f2f2;
      box-shadow: none;
      clip-path: none;
    }

    :host([layout="marks"][collapsed]) .drawer,
    :host([layout="marks"][collapsed]) .drawer.expanded,
    :host([layout="marks"][collapsed]) .drawer.expanded.closing {
      border-left-color: #d8dee6;
    }

    :host([layout="history-versions"]) .drawer {
      padding-left: 0;
      padding-right: 0;
    }

    :host([collapsed]) .summary {
      display: flex;
      flex: 1 1 auto;
      flex-direction: var(--ribbon-drawer-summary-direction, column);
      align-items: center;
      justify-content: center;
      gap: 0.25rem;
      min-height: 0;
      padding: 0.1rem 0 0.65rem;
      color: #2f3742;
      text-align: center;
    }

    :host([layout="settings"][collapsed]) .summary {
      padding-bottom: 0.75rem;
    }

    :host([layout="settings"][collapsed]) .summary-label {
      display: none;
    }

    .summary-icon {
      display: block;
      flex: 0 0 1.25rem;
      width: 1.25rem;
      height: 1.25rem;
      color: var(--ribbon-control-color, #526b86);
    }

    .summary-icon svg, .summary-icon img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    .summary-icon[data-package-icon] > :is(.image-icon, svg),
    .summary-icon[data-package-icon] > .icon-composite > :is(.image-icon, svg) { filter: grayscale(1); }

    .icon-composite {position: relative; display: block; width: 100%; height: 100%;}
    .icon-badge {position: absolute; top: -0.25rem; right: -0.25rem; display: block; width: 55%; height: 55%; padding: 0.5px; border: 1.5px solid var(--ribbon-drawer-icon-background, #fff); border-radius: 50%; background: var(--ribbon-drawer-icon-background, #fff);}
    .image-icon {display: block; width: 100%; height: 100%;}
    :host([data-selected]) .image-icon {background: currentColor; mask: var(--ribbon-drawer-image) center / contain no-repeat;}
    :host([data-selected]) .image-icon img {visibility: hidden;}

    .summary-label {
      display: block;
      max-width: 100%;
      overflow: hidden;
      font-size: 0.6rem;
      line-height: 0.8rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    :host([collapsed]) .controls {
      position: absolute;
      top: calc(100% - 1px);
      inset-inline-start: var(--ribbon-drawer-inline-start);
      inset-inline-end: var(--ribbon-drawer-inline-end);
      z-index: 0;
      width: var(--ribbon-drawer-width);
      height: var(--ribbon-drawer-height);
      max-height: var(--ribbon-drawer-height);
      padding: var(--ribbon-drawer-panel-padding-block) 0.5rem;
      border: 1px solid #d8dee6;
      background: #f2f2f2;
      box-shadow: 0 0.45rem 1rem rgb(0 0 0 / 18%);
      visibility: hidden;
      overflow: hidden;
      pointer-events: none;
      transform: translateY(-0.5rem);
      opacity: 0;
      transition: none;
    }

    :host([collapsed][drawer-visible]) .controls {
      visibility: visible;
      transition: var(--ww-ui-transition,
        transform 180ms ease,
        opacity 180ms ease);
    }

    :host([collapsed][drawer-open]) .controls {
      visibility: visible;
      pointer-events: auto;
      transform: none;
      opacity: 1;
      transition-delay: 0s;
    }

    :host([layout="elements"][collapsed]) .controls {
      height: var(--layout-expanded-height, var(--ribbon-drawer-height));
      max-height: var(--layout-expanded-height, var(--ribbon-drawer-height));
    }

    :host([layout="settings"][collapsed]) .controls {
      padding: 0;
    }

    :host([collapsed]) .drawer-toggle {
      width: calc(100% - 0.5rem);
    }

    :host([collapsed][drawer-open]) .drawer-toggle {
      bottom: calc(0px - var(--ribbon-drawer-height) + 1px - 0.5625rem);
    }

    :host([layout="elements"][collapsed][drawer-open]) .drawer-toggle {
      bottom: calc(0px - var(--layout-expanded-height, var(--ribbon-drawer-height)) + 1px - 0.5625rem);
    }

    .size-probe {
      position: absolute;
      width: var(--probe-width);
      height: 0;
      visibility: hidden;
      pointer-events: none;
    }

    .expanded-size-probe {
      --probe-width: var(--ribbon-drawer-expanded-width);
    }

    .compact-size-probe {
      --probe-width: var(--ribbon-drawer-compact-width);
    }

    .minimum-size-probe {
      --probe-width: var(--ribbon-drawer-min-width);
    }

    .collapsed-size-probe {
      --probe-width: var(--ribbon-drawer-collapsed-width);
    }

    @supports (top: anchor(bottom)) {
      :host([collapsed]) .controls {
        position: fixed;
        position-anchor: --responsive-ribbon-drawer;
        top: calc(anchor(bottom) - 1px);
        inset-inline: auto;
        left: clamp(
          0.5rem,
          anchor(left),
          calc(100vw - var(--ribbon-drawer-width) - 0.5rem)
        );
      }
    }

    .pane-label {
      display: none;
    }

    .pane-icon {
      flex-basis: 1rem;
      width: 1rem;
      height: 1rem;
      margin-inline-end: 0.35rem;
      color: var(--ribbon-drawer-heading-color, var(--ribbon-control-color, #526b86));
    }

    :host([pane]) {
      --ribbon-drawer-expanded-width: 100%;
      --ribbon-drawer-collapsed-width: 100%;
      --ribbon-drawer-width: 100%;
      box-sizing: border-box;
      flex: 0 0 auto;
      width: 100%;
      min-width: 0;
    }

    :host([pane]) .drawer,
    :host([pane]) .drawer.expanded,
    :host([pane]) .drawer.expanded.closing {
      box-sizing: border-box;
      margin-left: 0;
      height: auto;
      max-height: none;
      min-height: 0;
      padding: 0 var(--ribbon-drawer-pane-padding-inline, 0.7rem) 0.75rem;
      border: 0;
      border-bottom: var(--ribbon-drawer-pane-border-bottom, 1px solid #d8dee6);
      background: transparent;
      box-shadow: none;
      clip-path: none;
    }

    :host([pane]) .pane-label {
      display: flex;
      align-items: center;
      min-height: 2.15rem;
      padding-right: 2rem;
      color: var(--ribbon-drawer-heading-color, #465465);
      font-size: 0.72rem;
      font-weight: 650;
    }

    .pane-label-button { display: inline-flex; align-items: center; padding: 0; border: 0; color: inherit; background: none; font: inherit; cursor: pointer; }
    .pane-label-button:hover .pane-label-text { text-decoration: underline; }

    :host([pane]) .drawer.options .pane-label,
    :host([pane][layout="comments"]) .pane-label { padding-right: 0; }
    slot[name="heading-action"] { display: flex; margin-left: auto; }
    slot[name="heading-control"] { display: flex; align-items: center; }
    :host([theme-primary]) .options-row { display: none; }

    :host([pane][hide-pane-label][layout="history-versions"]) .drawer {
      display: flex; flex-direction: column; height: 100%; min-height: 0; padding: 0; border: 0; overflow: hidden;
    }
    :host([pane][hide-pane-label][layout="history-versions"]) .controls {
      display: block; flex: 1; min-height: 0; height: 100%; overflow: hidden;
    }

    :host([pane][hide-pane-label]) .pane-label {
      display: none;
    }

    :host([pane][hide-pane-label]) .drawer,
    :host([pane][hide-pane-label]) .drawer.expanded,
    :host([pane][hide-pane-label]) .drawer.expanded.closing {
      padding-top: 0.7rem;
    }

    :host([pane][layout="packages"][single-column][hide-pane-label]) .drawer,
    :host([pane][layout="packages"][single-column][hide-pane-label]) .drawer.expanded,
    :host([pane][layout="packages"][single-column][hide-pane-label]) .drawer.expanded.closing {
      padding: 0.35rem var(--ribbon-drawer-pane-padding-inline, 0.7rem) 0.45rem;
    }

    :host([pane]) .controls,
    :host([pane][layout="marks"]) .controls,
    :host([pane][layout="comments"]) .controls,
    :host([pane][layout="graphic"]) .controls {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-rows: none;
      grid-auto-flow: row;
      grid-auto-columns: auto;
      grid-auto-rows: minmax(2.35rem, auto);
      align-items: stretch;
      gap: 0.2rem;
      height: auto;
      max-height: none;
      padding: 0;
      overflow: visible;
    }

    :host([pane][layout="marks"]) .controls {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    :host([pane][layout="graphic"]) .controls,
    :host([pane][layout="document-head"]) .controls,
    :host([pane][layout="metadata"]) .controls,
    :host([pane][layout="popup"]) .controls,
    :host([pane][layout="packages"][single-column]) .controls {
      grid-template-columns: minmax(0, 1fr);
    }

    :host([pane][layout="packages"][single-column]) .controls {
      grid-template-rows: none;
      grid-auto-rows: auto;
      align-content: start;
      gap: 0.3rem;
    }

    :host([pane][layout="table-layout"]) .controls {
      grid-auto-rows: minmax(3rem, auto);
      gap: 0.5rem;
    }

    :host([pane][layout="marks"]) ::slotted(*) {
      grid-column: auto !important;
      grid-row: auto !important;
    }

    :host([pane][layout="marks"]) ::slotted(.font-family),
    :host([pane][layout="marks"]) ::slotted(.font-size) {
      grid-column: span 2 !important;
    }

    :host([pane][layout="comments"]) {display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0;}
    :host([pane][layout="comments"]) .drawer {display: flex; flex-direction: column; flex: 1 1 auto; overflow: hidden; padding-bottom: 0;}
    :host([pane][layout="comments"]) .pane-label {flex: 0 0 auto;}
    :host([pane][layout="comments"]) .controls {display: block; flex: 1 1 auto; min-height: 0; overflow-x: hidden; overflow-y: auto; scrollbar-width: thin; padding-bottom: .75rem;}

    :host([pane][layout="comments"]) ::slotted(.comment-threads) {
      grid-column: 1 / -1;
      grid-row: auto;
    }

    :host([pane][layout="comments"]) ::slotted(.comment-editor) {
      grid-column: 1 / -1;
      grid-row: auto;
      min-height: 0;
    }

    :host([pane][layout="media"]) .controls {
      display: block;
    }

    :host([pane][layout="media"]) ::slotted(.media-toolbox-controls) {
      width: 100%;
    }

    :host([pane]) .drawer.options .controls {
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 0;
      height: auto;
      max-height: none;
      overflow: visible;
    }

    :host([pane][layout="element-style"]) ::slotted(element-style-editor) {
      flex: 0 0 auto;
      width: 100%;
      min-width: 0;
    }

    :host([pane][layout="element-style"]) ::slotted(element-style-editor[mode="basic"]) {
      height: auto;
    }

    :host([pane]) .drawer-toggle,
    :host([pane]) .drawer.expanded .drawer-toggle {
      top: 0.35rem;
      right: 0.45rem;
      bottom: auto;
      left: auto;
      width: 1.6rem;
      height: 1.35rem;
      transform: none;
    }

    :host([pane]) .drawer.options .drawer-toggle,
    :host([pane]) .drawer.options.expanded .drawer-toggle {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      justify-content: space-between;
      position: static;
      width: 100%;
      height: 1.75rem;
      margin: 0.35rem 0 0;
      padding: 0 0.45rem;
      border-color: transparent;
      background: transparent;
      transform: none;
      transition: var(--ww-ui-transition, border-color 120ms ease, color 120ms ease, background-color 120ms ease);
    }

    @media (pointer: coarse) {
      @container reader-toolbox (width > 0px) {
        :host([pane]) .drawer.options .drawer-toggle {min-height: 44px;}
      }
    }

    :host([pane]) .drawer.options .drawer-toggle:hover:not(:disabled) {
      border-color: transparent;
      background: #e8eef5;
    }

    :host([pane]) .drawer.options .drawer-toggle:disabled {
      color: #a5adb7;
      cursor: default;
    }

    :host([pane]) .drawer.options .drawer-toggle-label {
      display: block;
      font-size: 0.68rem;
      font-weight: 650;
      line-height: 1;
    }

    :host([pane][options-actions]) .options-row { position: relative; display: flex; align-items: center; margin: .35rem 0 0; }
    :host([pane][options-actions]) .drawer.options .options-row .drawer-toggle {
      width: auto; flex: 0 0 auto; margin: 0; padding-right: .2rem;
    }
    :host([pane][options-actions]) .options-row .drawer-icon { position: absolute; right: .9rem; }
    :host([pane][options-actions]) slot[name="options-action"] { display: flex; align-items: center; }

    @media (prefers-reduced-motion: reduce) {
      .drawer,
      .controls,
      .drawer-toggle,
      .drawer-icon {
        transition-duration: 0s;
      }
    }
  `

  collapsed = false
  compact = false
  expandable = false
  advancedCount: number | null = null
  icon = ""
  iconUrl = ""
  iconPath = ""
  iconBadge = ""
  label = "Drawer"
  displayLabel = ""
  elementCount = 1
  showPaneIcon = false
  selectableHeading = false
  hidePaneLabel = false
  layout = "default"
  pane = false
  singleColumn = false
  private drawerOpen = false
  private drawerContentOpen = false
  private drawerSettled = false
  private drawerScrollable = false
  private forcedOpen = false
  private drawerCloseTimer: ReturnType<typeof setTimeout> | undefined
  private drawerSettleTimer: ReturnType<typeof setTimeout> | undefined
  private revealAnimation: Animation | undefined

  private get motionDisabled() {
    return uiMotionDisabled(this) || window.matchMedia("(prefers-reduced-motion: reduce)").matches
  }

  private readonly handleWindowResize = () => {
    if(!this.drawerOpen) return
    if(this.updatePackageDrawerSize()) {
      this.drawerSettled = false
      this.drawerScrollable = false
      this.scheduleDrawerSettle()
    }
  }

  private readonly handleDocumentPointerDown = (event: PointerEvent) => {
    if(
      this.drawerOpen && !event.composedPath().includes(this) &&
      !this.pane &&
      !(this.layout === "marks" && this.forcedOpen)
    ) this.closeDrawer()
  }

  private readonly handleDocumentKeydown = (event: KeyboardEvent) => {
    if(!this.drawerOpen || event.key !== "Escape" || this.pane && !event.composedPath().includes(this)) return
    this.closeDrawer()
    this.dispatchUserToggle()
    const opener = this.layout === "elements" && !this.collapsed
      ? this.querySelector(this.compact ? '.layout-opener[slot="compact"]' : '.layout-opener:not([slot="compact"])')
        ?.shadowRoot?.querySelector<HTMLButtonElement>(".submenu-trigger")
      : this.renderRoot.querySelector<HTMLButtonElement>(".drawer-toggle")
    opener?.focus()
  }

  private readonly handleRibbonAction = (event: Event) => {
    const detail = (event as CustomEvent<{keepDrawerOpen?: boolean, openDrawer?: boolean}>).detail
    if(detail?.openDrawer) {
      this.openDrawer(true)
      return
    }
    const keepOpen = detail?.keepDrawerOpen
    if(!keepOpen && !this.pane) this.closeDrawer()
  }

  connectedCallback() {
    super.connectedCallback()
    this.addEventListener("ribbon-button-click", this.handleRibbonAction)
    document.addEventListener("pointerdown", this.handleDocumentPointerDown)
    document.addEventListener("keydown", this.handleDocumentKeydown)
    window.addEventListener("resize", this.handleWindowResize)
  }

  disconnectedCallback() {
    this.revealAnimation?.cancel()
    this.revealAnimation = undefined
    this.cancelDrawerClose()
    this.cancelDrawerSettle()
    this.removeEventListener("ribbon-button-click", this.handleRibbonAction)
    document.removeEventListener("pointerdown", this.handleDocumentPointerDown)
    document.removeEventListener("keydown", this.handleDocumentKeydown)
    window.removeEventListener("resize", this.handleWindowResize)
    super.disconnectedCallback()
  }

  protected willUpdate(changed: Map<string, unknown>) {
    if(changed.has("collapsed") && !this.collapsed) this.closeDrawer()
    if(changed.has("expandable") && !this.expandable && !this.collapsed && !this.forcedOpen) this.closeDrawer()
  }

  protected updated(changed: Map<string, unknown>) {
    if(!changed.has("drawerOpen")) return
    const drawer = this.renderRoot.querySelector<HTMLElement>(".drawer")
    const currentClip = this.revealAnimation && drawer ? getComputedStyle(drawer).clipPath : undefined
    this.revealAnimation?.cancel()
    this.revealAnimation = undefined
    if(!drawer || this.collapsed || this.pane || !this.drawerContentOpen ||
      typeof drawer.animate !== "function" || this.motionDisabled) return
    // Keep the final grid size throughout the reveal, including interrupted closes.
    const closed = "inset(0 -1rem calc(100% - var(--drawer-collapsed-height, 100%)) -1rem)"
    const opened = "inset(0 -1rem -1rem -1rem)"
    const animation = drawer.animate([
      {clipPath: currentClip || (this.drawerOpen ? closed : opened)},
      {clipPath: this.drawerOpen ? opened : closed},
    ], {duration: 180, easing: "ease"})
    this.revealAnimation = animation
    animation.onfinish = () => {
      if(this.revealAnimation !== animation) return
      this.revealAnimation = undefined
      if(this.drawerOpen) this.finishDrawerSettle()
      else this.finishDrawerClose()
    }
  }

  private lengthInPixels(value: string, fallback: number) {
    const numeric = Number.parseFloat(value)
    if(!Number.isFinite(numeric)) return fallback
    if(value.endsWith("rem")) {
      const rootFontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      return numeric * rootFontSize
    }
    if(value.endsWith("em")) {
      const fontSize = Number.parseFloat(getComputedStyle(this).fontSize) || 16
      return numeric * fontSize
    }
    if(value.endsWith("px")) return numeric
    return fallback
  }

  private measuredWidth(selector: string, property: string, fallback: number) {
    const measured = this.renderRoot.querySelector<HTMLElement>(selector)?.getBoundingClientRect().width ?? 0
    if(measured > 0) return measured
    const value = getComputedStyle(this).getPropertyValue(property).trim()
    return this.lengthInPixels(value, fallback)
  }

  /** Fixed widths used by the ribbon's overflow coordinator. */
  get layoutWidths(): RibbonDrawerLayoutWidths {
    const widths: RibbonDrawerLayoutWidths = {
      collapsed: this.measuredWidth(
        ".collapsed-size-probe",
        "--ribbon-drawer-collapsed-width",
        80,
      ),
      expanded: this.measuredWidth(
        ".expanded-size-probe",
        "--ribbon-drawer-expanded-width",
        this.layout === "marks" ? 422 : 212,
      ),
    }
    if(this.layout === "elements") {
      widths.compact = this.measuredWidth(
        ".compact-size-probe",
        "--ribbon-drawer-compact-width",
        widths.expanded,
      )
    }
    if(this.layout === "packages") {
      widths.minimum = this.measuredWidth(
        ".minimum-size-probe",
        "--ribbon-drawer-min-width",
        widths.expanded,
      )
    }
    return widths
  }

  closeDrawer() {
    this.querySelectorAll<HTMLElement & {close?: () => void}>(
      "ribbon-combobox, document-head-combobox",
    )
      .forEach(combobox => combobox.close?.())
    this.forcedOpen = false
    if(!this.drawerOpen) return
    if(this.layout === "packages") {
      const controls = this.renderRoot.querySelector<HTMLElement>(".controls")
      if(controls) controls.scrollTop = 0
    }
    this.cancelDrawerSettle()
    this.drawerSettled = false
    this.drawerScrollable = false
    this.drawerOpen = false
    this.dispatchDrawerState()
    this.scheduleDrawerClose()
  }

  private captureExpandedContentOffset() {
    if(this.layout !== "packages") return
    const drawer = this.renderRoot.querySelector<HTMLElement>(".drawer")
    const controls = this.renderRoot.querySelector<HTMLElement>(".controls")
    if(!drawer || !controls) return
    const drawerBounds = drawer.getBoundingClientRect()
    const controlsBounds = controls.getBoundingClientRect()
    const controlsStyle = getComputedStyle(controls)
    if(this.collapsed) return
    const rowGap = Number.parseFloat(controlsStyle.rowGap) || 0
    const paddingTop = Number.parseFloat(controlsStyle.paddingTop) || 0
    const paddingBottom = Number.parseFloat(controlsStyle.paddingBottom) || 0
    const collapsedRowCount = 3
    const controlsHeight = controlsBounds.height / (controls.currentCSSZoom || 1)
    const rowHeight = Math.max(
      0,
      (controlsHeight - paddingTop - paddingBottom - rowGap * (collapsedRowCount - 1)) /
        collapsedRowCount,
    )
    // The fixed expanded rows already reproduce the closed grid's top edge.
    // Reusing the measured child inset as padding would apply that inset twice
    // and make the drawer contents jump down during expansion.
    controls.style.setProperty("--package-expanded-grid-offset", "0px")
    controls.style.setProperty("--package-expanded-grid-padding", "4px")
    if(rowHeight > 0) controls.style.setProperty("--package-row-height", `${rowHeight}px`)
    drawer.style.setProperty(
      "--package-drawer-chrome-height",
      `${Math.max(0, drawerBounds.height - controlsBounds.height)}px`,
    )
  }

  /** Number of full package columns shared by capacity and expansion sizing. */
  get packageColumnCount() {
    const controls = this.renderRoot.querySelector<HTMLElement>(".controls")
    if(!controls || this.singleColumn) return 1
    const style = getComputedStyle(controls)
    const padding = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0)
    const width = controls.getBoundingClientRect().width || this.getBoundingClientRect().width || this.layoutWidths.expanded
    const gap = Number.parseFloat(style.columnGap) || 0
    const columnWidth = this.lengthInPixels("8rem", 128)
    return Math.max(1, Math.floor((width - padding + gap) / (columnWidth + gap)))
  }

  private updatePackageDrawerSize() {
    if(this.layout !== "packages" && this.layout !== "elements") return false
    if(this.layout === "packages" && this.collapsed) return false
    const drawer = this.renderRoot.querySelector<HTMLElement>(".drawer")
    const controls = this.renderRoot.querySelector<HTMLElement>(".controls")
    if(!drawer || !controls) return false
    const bounds = this.getBoundingClientRect()
    const drawerBounds = drawer.getBoundingClientRect()
    const controlsBounds = controls.getBoundingClientRect()
    const controlsStyle = getComputedStyle(controls)
    const rowGap = Number.parseFloat(controlsStyle.rowGap) || 0
    const paddingTop = Number.parseFloat(controlsStyle.paddingTop) || 0
    const paddingBottom = Number.parseFloat(controlsStyle.paddingBottom) || 0
    if(this.layout === "elements") {
      const viewportBottomMargin = this.lengthInPixels(
        getComputedStyle(this).getPropertyValue("--ribbon-drawer-viewport-bottom-margin").trim(),
        8,
      )
      const available = Math.max(
        bounds.height,
        window.innerHeight - Math.max(
          0,
          (this.collapsed ? controlsBounds.top : drawerBounds.top),
        ) - viewportBottomMargin,
      )
      const collapsedHeight = Number.parseFloat(drawer.style.getPropertyValue("--drawer-collapsed-height"))
        || this.lengthInPixels("5.625rem", 90)
      const gallery = this.querySelector<HTMLElement>(".layout-gallery")
      const galleryHeight = gallery?.scrollHeight || gallery?.getBoundingClientRect().height || 0
      const primary = this.renderRoot.querySelector<HTMLElement>(".elements-primary-controls")
      const headerHeight = primary?.getBoundingClientRect().height || this.lengthInPixels("5.625rem", 90)
      const panelStyle = getComputedStyle(this.collapsed ? controls : drawer)
      // Use the authored padding token independently of the reveal's position.
      const blockPadding = this.collapsed
        ? 2 * this.lengthInPixels(getComputedStyle(this).getPropertyValue("--ribbon-drawer-panel-padding-block").trim(), 8)
        : paddingTop + paddingBottom
      const chromeHeight = (Number.parseFloat(panelStyle.borderTopWidth) || 0)
        + (Number.parseFloat(panelStyle.borderBottomWidth) || 0)
        + blockPadding
      const naturalHeight = Math.ceil(headerHeight + galleryHeight + chromeHeight)
      const preferredHeight = Math.max(collapsedHeight, Math.min(naturalHeight, available))
      const currentTarget = Number.parseFloat(drawer.style.getPropertyValue("--layout-expanded-height")) || 0
      const changed = currentTarget <= 0 || Math.abs(preferredHeight - currentTarget) > 0.5
      if(changed) drawer.style.setProperty("--layout-expanded-height", `${preferredHeight}px`)
      this.style.setProperty("--ribbon-drawer-available-height", `${available}px`)
      return changed
    }
    const storedRowHeight = Number.parseFloat(controlsStyle.getPropertyValue("--package-row-height")) || 0
    const collapsedRowCount = 3
    const rowHeight = storedRowHeight || Math.max(
      0,
      (controlsBounds.height - paddingTop - paddingBottom - rowGap * (collapsedRowCount - 1)) /
        collapsedRowCount,
    )
    const itemCount = Array.from(this.children).filter(child => child instanceof HTMLElement).length
    const rowCount = Math.max(3, Math.ceil(itemCount / this.packageColumnCount))
    const storedChromeHeight = Number.parseFloat(
      drawer.style.getPropertyValue("--package-drawer-chrome-height"),
    )
    const chromeHeight = Number.isFinite(storedChromeHeight)
      ? storedChromeHeight
      : Math.max(0, drawerBounds.height - controlsBounds.height)
    const topPadding = Number.parseFloat(
      controlsStyle.getPropertyValue("--package-expanded-grid-offset"),
    ) || 0
    const bottomPadding = Number.parseFloat(
      controlsStyle.getPropertyValue("--package-expanded-grid-padding"),
    ) || 4
    const contentHeight = chromeHeight + topPadding + bottomPadding + rowCount * rowHeight + Math.max(0, rowCount - 1) * rowGap
    const viewportBottomMargin = this.lengthInPixels(
      getComputedStyle(this).getPropertyValue("--ribbon-drawer-viewport-bottom-margin").trim(),
      8,
    )
    const available = Math.max(
      bounds.height,
      window.innerHeight - Math.max(0, bounds.top) - viewportBottomMargin,
    )
    const collapsedHeight = Number.parseFloat(drawer.style.getPropertyValue("--drawer-collapsed-height")) || drawerBounds.height
    const preferredHeight = Math.max(collapsedHeight, Math.min(contentHeight, available))
    const currentTarget = Number.parseFloat(drawer.style.getPropertyValue("--package-expanded-height")) || 0
    const expanded = preferredHeight
    const changed = currentTarget <= 0 || Math.abs(expanded - currentTarget) > 0.5
    if(changed) drawer.style.setProperty("--package-expanded-height", `${expanded}px`)
    this.style.setProperty("--ribbon-drawer-available-height", `${available}px`)
    return changed
  }

  openDrawer(force = false) {
    if(this.layout === "marks" && !this.collapsed) return
    if(force) this.forcedOpen = true
    if(this.drawerOpen) return
    if(!this.drawerContentOpen) this.captureExpandedContentOffset()
    this.cancelDrawerClose()
    if(!this.drawerContentOpen) {
      const drawer = this.renderRoot.querySelector<HTMLElement>(".drawer")
      const measuredHeight = drawer?.getBoundingClientRect().height ?? 0
      const collapsedHeight = this.layout === "elements"
        ? Math.max(measuredHeight, this.lengthInPixels("5.625rem", 90))
        : measuredHeight
      if(collapsedHeight > 0) {
        drawer?.style.setProperty("--collapsed-drawer-height", `${collapsedHeight}px`)
        drawer?.style.setProperty("--drawer-collapsed-height", `${collapsedHeight}px`)
        if(this.layout === "elements" && !this.collapsed) {
          const primary = this.renderRoot.querySelector<HTMLElement>(".elements-primary-controls")
          const headerHeight = primary?.getBoundingClientRect().height ?? 0
          if(headerHeight > 0) drawer?.style.setProperty("--elements-header-height", `${headerHeight}px`)
        }
      }
    }
    this.updatePackageDrawerSize()
    this.drawerContentOpen = true
    this.drawerSettled = false
    this.drawerScrollable = false
    this.drawerOpen = true
    this.dispatchDrawerState()
    this.scheduleDrawerSettle()
    if(this.layout === "elements") {
      void this.updateComplete.then(() => {
        if(!this.drawerOpen) return
        this.updatePackageDrawerSize()
        this.scheduleDrawerSettle()
      })
    }
  }

  private toggleDrawer() {
    if(!this.collapsed && (this.layout === "marks" || !this.expandable)) return
    if(this.drawerOpen) {
      this.closeDrawer()
    }
    else this.openDrawer(false)
    this.dispatchUserToggle()
  }

  private dispatchUserToggle() {
    this.dispatchEvent(new CustomEvent("ribbon-drawer-toggle", {
      detail: {open: this.drawerOpen}, bubbles: true, composed: true,
    }))
  }

  private dispatchDrawerState() {
    this.dispatchEvent(new CustomEvent<{label: string, open: boolean}>("ribbon-drawer-state-change", {
      detail: {label: this.label, open: this.drawerOpen},
      bubbles: true,
      composed: true,
    }))
  }

  private cancelDrawerClose() {
    if(this.drawerCloseTimer === undefined) return
    clearTimeout(this.drawerCloseTimer)
    this.drawerCloseTimer = undefined
  }

  private cancelDrawerSettle() {
    if(this.drawerSettleTimer === undefined) return
    clearTimeout(this.drawerSettleTimer)
    this.drawerSettleTimer = undefined
  }

  private finishDrawerSettle() {
    this.cancelDrawerSettle()
    if(!this.drawerOpen) return
    this.drawerSettled = true
    const controls = this.renderRoot.querySelector<HTMLElement>(".controls")
    const scrollContainer = this.layout === "elements"
      ? this.renderRoot.querySelector<HTMLElement>(".elements-gallery-controls")
      : controls
    // Fractional grid sizing can round scrollHeight just above clientHeight
    // while the drawer is settling. Do not briefly show a scrollbar for that
    // non-overflow.
    this.drawerScrollable = (this.layout === "packages" || this.layout === "elements") && !!controls &&
      !!scrollContainer && scrollContainer.scrollHeight > scrollContainer.clientHeight + 1
  }

  private scheduleDrawerSettle() {
    this.cancelDrawerSettle()
    // The reveal lasts 180ms. Give the browser a frame to settle
    // its final grid layout before deciding whether a scrollbar is needed.
    this.drawerSettleTimer = setTimeout(() => this.finishDrawerSettle(), this.motionDisabled ? 0 : 220)
  }

  private finishDrawerClose() {
    this.cancelDrawerClose()
    if(this.drawerOpen || !this.drawerContentOpen) return
    this.revealAnimation?.cancel()
    this.revealAnimation = undefined
    this.drawerContentOpen = false
    const controls = this.renderRoot.querySelector<HTMLElement>(".controls")
    controls?.style.removeProperty("--package-row-height")
    this.renderRoot.querySelector<HTMLElement>(".drawer")?.style.removeProperty("--layout-expanded-height")
    this.dispatchEvent(new CustomEvent<{label: string}>("ribbon-drawer-close-complete", {
      detail: {label: this.label},
      bubbles: true,
      composed: true,
    }))
  }

  private scheduleDrawerClose() {
    this.cancelDrawerClose()
    this.drawerCloseTimer = setTimeout(() => this.finishDrawerClose(), this.motionDisabled ? 0 : 180)
  }

  private readonly handleDrawerTransitionEnd = (event: TransitionEvent) => {
    const controls = this.renderRoot.querySelector(".controls")
    if(event.target !== controls || event.propertyName !== "transform") return
    if(this.drawerOpen) this.finishDrawerSettle()
    else this.finishDrawerClose()
  }

  private handleHeadingHover(event: MouseEvent) {
    if(this.selectableHeading) this.dispatchEvent(new CustomEvent("drawer-heading-hover", {
      detail: {hovered: event.type === "mouseenter"}, bubbles: true, composed: true,
    }))
  }

  render() {
    const label = this.displayLabel || (["element-style", "popup"].includes(this.layout) ? this.label : t(this.label))
    const baseIcon = this.iconUrl ? html`<span class="image-icon" style=${styleMap({"--ribbon-drawer-image": `url(${JSON.stringify(this.iconUrl)})`})}><img src=${this.iconUrl} alt=""></span>`
      : this.iconPath ? html`<svg viewBox="-10 -10 120 120" fill="none" stroke="currentColor" stroke-width="5" stroke-linejoin="round"><path d=${this.iconPath}></path></svg>`
        : ribbonIcon(this.icon || this.label)
    const icon = this.iconBadge ? html`<span class="icon-composite">${baseIcon}<span class="icon-badge">${ribbonIcon(this.iconBadge)}</span></span>` : baseIcon
    const packageIcon = this.icon === "Packages" || Boolean(this.iconUrl)
    const elementCount = this.elementCount > 1 ? html`<span class="element-count" aria-label=${t("{count} elements", {count: this.elementCount})}>${this.elementCount}</span>` : ""
    const toggleUnavailable = (!this.collapsed && !this.expandable)
      || (this.layout === "elements" && !this.collapsed && !this.drawerOpen)
    const toggleLabel = this.collapsed
      ? this.drawerOpen ? t("Hide {label} controls", {label}) : t("Show {label} controls", {label})
      : (this.layout === "element-style" || this.layout === "float")
        ? this.drawerOpen ? t("Hide advanced {label} controls", {label: label.toLocaleLowerCase()})
          : t("Show advanced {label} controls", {label: label.toLocaleLowerCase()})
        : t("More {label}", {label: label.toLocaleLowerCase()})
    const stylePaneToggle = this.pane && (this.layout === "element-style" || this.layout === "float")
    const toggle = this.layout === "marks" && !this.collapsed ? "" : html`<button
      class="drawer-toggle"
      type="button"
      ?hidden=${toggleUnavailable && !stylePaneToggle}
      ?disabled=${toggleUnavailable}
      aria-controls="drawer-controls"
      aria-expanded=${this.drawerOpen}
      aria-label=${toggleLabel}
      title=${toggleLabel}
      @click=${this.toggleDrawer}
    >
      <span class="drawer-toggle-label">${t("Options")}${this.advancedCount !== null ? html`<span
        class="advanced-count" ?data-default=${this.advancedCount === 0}
        aria-label=${t("{count} advanced options set", {count: this.advancedCount})}>${this.advancedCount}</span>` : ""}</span>
      <span class="drawer-icon" aria-hidden="true"></span>
    </button>`
    return html`
      <section
        class=${(this.drawerOpen
          ? "drawer expanded"
          : this.drawerContentOpen ? "drawer expanded closing" : "drawer") + (this.layout === "element-style" || this.layout === "float" ? " options" : "")}
        aria-label=${label}
        @transitionend=${this.handleDrawerTransitionEnd}
      >
        <div class="summary">
          <span class="summary-icon" ?data-package-icon=${packageIcon} aria-hidden="true">${icon}</span>
          <span class="summary-label">${label}${elementCount}</span>
        </div>
       <span class="pane-label">
         <slot name="heading-label" @mouseenter=${this.handleHeadingHover} @mouseleave=${this.handleHeadingHover}>
           ${this.selectableHeading ? html`<button type="button" class="pane-label-button"
             @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
             @click=${() => this.dispatchEvent(new CustomEvent("drawer-heading-select", {bubbles: true, composed: true}))}>
             ${this.showPaneIcon ? html`<span class="summary-icon pane-icon" ?data-package-icon=${packageIcon} aria-hidden="true">${icon}</span>` : ""}
             <span class="pane-label-text">${label}${elementCount}</span></button>` : html`
             ${this.showPaneIcon ? html`<span class="summary-icon pane-icon" ?data-package-icon=${packageIcon} aria-hidden="true">${icon}</span>` : ""}
             ${label}${elementCount}`}
         </slot>
         <slot name="heading-control"></slot>
         <slot name="heading-action"></slot>
       </span>
       <div id="drawer-controls" class="controls">
          ${this.layout === "elements" ? html`
            <div class="elements-primary-controls">
              <slot ?hidden=${this.compact}></slot>
              <slot name="compact" ?hidden=${!this.compact}></slot>
            </div>
            <div class="elements-gallery-controls">
              <slot name="more" ?hidden=${!this.drawerContentOpen}></slot>
            </div>
          ` : html`
            <slot ?hidden=${this.compact}></slot>
            <slot name="compact" ?hidden=${!this.compact}></slot>
            ${stylePaneToggle ? html`<div class="options-row">${toggle}<slot name="options-action"></slot></div>` : ""}
            <slot name="more" ?hidden=${!this.drawerContentOpen}></slot>
            <slot name="detail" ?hidden=${this.layout !== "marks" && !this.drawerContentOpen}></slot>
          `}
        </div>
        ${stylePaneToggle ? "" : toggle}
      </section>
      <span class="size-probe expanded-size-probe" aria-hidden="true"></span>
      <span class="size-probe compact-size-probe" aria-hidden="true"></span>
      <span class="size-probe minimum-size-probe" aria-hidden="true"></span>
      <span class="size-probe collapsed-size-probe" aria-hidden="true"></span>
    `
  }
}

if(!customElements.get("ribbon-drawer")) {
  customElements.define("ribbon-drawer", RibbonDrawer)
}

declare global {
  interface HTMLElementTagNameMap {
    "ribbon-drawer": RibbonDrawer
  }
}
