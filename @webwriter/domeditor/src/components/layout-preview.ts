import type {DefaultLayout} from "../app-settings"
import {legacyLayoutHost} from "../legacy-layout-migration"
import {css, html, nothing} from "lit"
import {guard} from "lit/directives/guard.js"
import {documentLayoutConversionReason, type DocumentLayoutMode, type DocumentLayoutState} from "../document-layout"
import {isPackageLayout, packageDisplayText, packageMemberConfig, type PackageMember, type WebWriterPackage} from "../packages"
import {documentLayoutLabel, documentLayoutModes} from "../document-template"
import {ribbonIcon} from "../ribbon-icons"
import {language, t} from "../site-language"

export {documentLayoutLabel, documentLayoutModes} from "../document-template"
export const documentLayoutIcon = (mode: DocumentLayoutMode) => ({document: "Document", canvas: "Canvas", slides: "Presentation", board: "Columns"}[mode])

/** Shared with the layout gallery so both pickers use the same visual language. */
export const documentLayoutPreviewStyles = css`
    .layout-preset-icon {display: none}
    .layout-preset-icon img { display: block; width: 100%; height: 100%; object-fit: contain; }
    .layout-preset {
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 0.3rem;
      min-width: 0;
      min-height: 7rem;
      padding: 0.35rem;
      border: 1px solid #c8d2df;
      border-radius: 0.35rem;
      color: #2f3742;
      background: #ffffff;
      font: inherit;
      font-size: 0.66rem;
      text-align: start;
      cursor: pointer;
      transition: var(--ww-ui-transition, border-color 120ms ease, background-color 120ms ease);
    }

    .layout-preset:hover {
      border-color: #8eb6df;
      background: #f6faff;
    }

    .layout-preset:focus-visible {
      outline: 2px solid #3977c7;
      outline-offset: 1px;
    }

    .layout-preset-preview {
      box-sizing: border-box;
      display: grid;
      flex: 1 1 auto;
      align-items: stretch;
      min-height: 4.6rem;
      padding: 0.25rem;
      border: 1px solid #d8dee6;
      border-radius: 0.2rem;
      background: #f8fafc;
      overflow: hidden;
    }

    .layout-preset-item {
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      min-width: 0;
      min-height: 0;
      padding: 0.18rem;
      border: 1px solid #b8c8d9;
      border-radius: 0.15rem;
      background: #e5eef7;
    }

    .layout-preset-line {
      display: block;
      width: 72%;
      height: 0.18rem;
      margin-top: 0.18rem;
      border-radius: 999px;
      background: #9db4ca;
    }

    .layout-preset-line.short {
      width: 46%;
    }

    .layout-preset-name {
      display: block;
      overflow: hidden;
      font-weight: 650;
      line-height: 0.85rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .layout-preset[aria-pressed="true"] {
      border-color: #3977c7;
      background: #edf5fd;
    }

    .layout-preset:disabled { cursor: default; }
    .layout-preset:disabled:not([aria-pressed="true"]) { opacity: 0.5; }

    .document-layout-preview {
      position: relative;
      height: 4.6rem;
      flex: 0 0 auto;
      place-items: center;
    }

    .document-layout-preview > svg { width: 2rem; height: 2rem; color: #9db4ca; }
    .document-layout-preview img { background: #f8fafc; position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
    .document-layout-preview .layout-preset-item { box-sizing: border-box; overflow: hidden; }
    .document-layout-preview .mock-page { width: 2.9rem; max-width: 60%; height: 100%; padding: 0.35rem; background: white; }
    .document-layout-preview .mock-heading { width: 62%; height: 0.3rem; margin-bottom: 0.2rem; }
    .document-layout-preview .mock-image { height: 1rem; margin-top: 0.3rem; border-radius: 0.1rem; background: #d4e3f1; }
    .document-layout-preview.canvas { background-image: radial-gradient(#ccd7e3 0.65px, transparent 0.65px); background-size: 7px 7px; }
    .document-layout-preview.canvas .layout-preset-item { position: absolute; width: 35%; height: 42%; }
    .document-layout-preview.canvas .layout-preset-item:nth-child(1) { left: 10%; top: 12%; }
    .document-layout-preview.canvas .layout-preset-item:nth-child(2) { right: 10%; top: 27%; width: 29%; }
    .document-layout-preview.canvas .layout-preset-item:nth-child(3) { left: 22%; bottom: 8%; width: 32%; height: 25%; }
    .document-layout-preview.slides .mock-slide { position: relative; display: block; width: 74%; height: auto; aspect-ratio: 16 / 9; max-height: 85%; padding: 0; background: white; box-shadow: 3px 3px 0 #e5eef7, 4px 4px 0 #b8c8d9; }
    .document-layout-preview.slides .mock-slide > span { position: absolute; margin: 0; }
    .document-layout-preview.slides .layout-preset-line { left: 8%; top: 38%; width: 45%; }
    .document-layout-preview.slides .mock-heading { top: 12%; width: 62%; }
    .document-layout-preview.slides .layout-preset-line.short { top: 52%; width: 32%; }
    .document-layout-preview.slides .mock-image { right: 8%; top: 38%; width: 30%; height: 48%; }
    .document-layout-preview.board { container: board-preview / inline-size; grid-template-columns: repeat(6, minmax(0, 1fr)); place-items: stretch; gap: 0.25rem; }
    .document-layout-preview.board .board-column { grid-column: span 2; box-sizing: border-box; display: flex; flex-direction: column; gap: 0.22rem; min-width: 0; height: 100%; padding: 0.22rem; overflow: hidden; border: 1px solid #b8c8d9; border-radius: 0.15rem; background: #e5eef7; }
    .document-layout-preview.board .board-column > .mock-heading { flex: 0 0 0.25rem; width: 66%; margin: 0.02rem 0 0.06rem; }
    .document-layout-preview.board .board-card { flex: 0 0 auto; padding: 0.22rem; border-color: #c2d0df; background: white; }
    .document-layout-preview.board .board-card.short-card { height: 0.95rem; }
    .document-layout-preview.board .board-card.medium-card { height: 1.3rem; }
    .document-layout-preview.board .board-card.tall-card { height: 1.9rem; }
    .document-layout-preview.board .board-card .layout-preset-line { flex: 0 0 0.14rem; width: 84%; margin-top: 0.14rem; }
    .document-layout-preview.board .board-card .layout-preset-line.mock-heading { width: 65%; height: 0.2rem; margin: 0 0 0.03rem; }
    .document-layout-preview.board .board-card .layout-preset-line.short { width: 48%; }
    .document-layout-preview.board .mock-image { flex: 0 0 0.65rem; height: 0.65rem; margin-top: 0.18rem; }

    @container board-preview (max-width: 8rem) {
      .document-layout-preview.board .board-column {grid-column: span 3}
      .document-layout-preview.board .board-column:nth-child(3) {display: none}
    }
`

export function renderDocumentLayoutPreview(mode: DocumentLayoutMode) {
  const lines = html`<span class="layout-preset-line mock-heading"></span><span class="layout-preset-line"></span><span class="layout-preset-line short"></span>`
  return html`
    <span class="layout-preset-preview document-layout-preview ${mode}" aria-hidden="true">
      ${mode === "canvas" ? [0, 1, 2].map(() => html`<span class="layout-preset-item">${lines}</span>`)
        : mode === "board" ? [0, 1, 2].map((_, index) => html`<span class="board-column">
            <span class="layout-preset-line mock-heading"></span>
            <span class="layout-preset-item board-card ${index === 0 ? "tall-card" : index === 1 ? "short-card" : "medium-card"}">
              ${lines}${index === 0 ? html`<span class="mock-image"></span>` : ""}
            </span>
            <span class="layout-preset-item board-card ${index === 1 ? "tall-card" : "short-card"}">
              ${lines}${index === 1 ? html`<span class="layout-preset-line"></span><span class="layout-preset-line short"></span>` : ""}
            </span>
          </span>`)
        : html`<span class="layout-preset-item ${mode === "document" ? "mock-page" : "mock-slide"}">${lines}<span class="mock-image"></span></span>`}
    </span>
    <span class="layout-preset-name">${t(documentLayoutLabel(mode))}</span>
  `
}

function layoutCard(choice: LayoutChoice, label: string, selected: boolean, reason: string | null, disabled: boolean,
  select: () => void, preview: unknown) {
  return html`<button
    class="layout-preset document-layout-change"
    data-mode=${"mode" in choice ? choice.mode : nothing}
    data-layout-member=${"memberId" in choice ? choice.memberId : nothing}
    type="button"
    aria-pressed=${String(selected)}
    title=${reason ?? (selected ? `Current layout: ${label}` : label)}
    aria-label=${reason ? `${label}: ${reason}` : label}
    ?disabled=${disabled || selected || Boolean(reason)}
    @pointerdown=${(event: PointerEvent) => { if(event.button === 0) event.preventDefault() }}
    @mousedown=${(event: MouseEvent) => { if(event.button === 0) event.preventDefault() }}
    @click=${select}
  >${preview}</button>`
}

export function renderDocumentLayoutCard(mode: DocumentLayoutMode, state: DocumentLayoutState, disabled: boolean, select: (mode: DocumentLayoutMode) => void) {
  return layoutCard({mode}, t(documentLayoutLabel(mode)), mode === state.mode && !state.widgetHost,
    documentLayoutConversionReason(state, mode), disabled, () => select(mode), guard([mode, language()], () => html`
      <span class="layout-preset-icon" aria-hidden="true">${ribbonIcon(documentLayoutIcon(mode))}</span>${renderDocumentLayoutPreview(mode)}`))
}

export type WidgetLayout = {member: PackageMember, host: string, variant?: string, order?: number, label: string, preview?: string}
export type LayoutChoice = {mode: DocumentLayoutMode} | {memberId: string}

export const layoutKey = ({host, variant}: Pick<WidgetLayout, "host" | "variant">): DefaultLayout =>
  `widget:${host}:${variant ?? ""}`

export const layoutForPreference = (layouts: readonly WidgetLayout[], key: DefaultLayout) =>
  layouts.find(layout => layoutKey(layout) === key || !layout.variant && legacyLayoutHost(layout.member.packageName, key) === layout.host)

/** A host can offer several layouts distinguished by its live layoutController.state.variant. */
export function widgetLayouts(installed: WebWriterPackage[], local: WebWriterPackage[] = [], catalog: WebWriterPackage[] = []) {
  const layouts = new Map<string, WidgetLayout>()
  // A published release must never shadow the active version or a local build.
  const packages = new Map<string, WebWriterPackage>()
  for(const pkg of [...installed, ...local, ...catalog]) if(!packages.has(pkg.name)) packages.set(pkg.name, pkg)
  for(const pkg of packages.values()) for(const member of pkg.members) {
    if(!member.insertable) continue
    const config = packageMemberConfig(pkg, member)?.layout
    if(!isPackageLayout(config)) continue
    const host = member.kind === "widget" ? member.tagName : config.host
    const key = `${host}:${config.variant ?? ""}`
    if(!host || layouts.has(key) || !pkg.members.some(item => item.kind === "widget" && item.tagName === host)) continue
    layouts.set(key, {member, host, variant: config.variant, order: config.order, label: packageDisplayText(pkg, "label", language(), member),
      preview: member.layoutPreviewUrl})
  }
  return [...layouts.values()].sort((a, b) => a.order === b.order ? 0 : (a.order ?? Infinity) - (b.order ?? Infinity))
}

export function renderLayoutCards(layouts: WidgetLayout[], state: DocumentLayoutState, disabled: boolean,
  select: (choice: LayoutChoice) => void) {
  // Existing native documents retain their conversion paths.
  if(state.mode !== "document" || !layouts.length && !state.widgetHost) {
    const native = state.widgetHost ? {...state, widgetHost: undefined} : state
    return documentLayoutModes.map(mode => renderDocumentLayoutCard(mode, native, disabled, mode => select({mode})))
  }
  return html`
    ${renderDocumentLayoutCard("document", state, disabled, mode => select({mode}))}
    ${layouts.map(({host, variant, member, label, preview}) => {
      const current = host === state.widgetHost && variant === state.widgetVariant
      const blocked = !current && !state.canStartWidgetLayout && (host !== state.widgetCandidate || variant !== state.widgetVariant)
      const choice = {memberId: member.id}
      return layoutCard(choice, label, current, blocked ? t("Requires an empty layout") : null, disabled, () => select(choice),
        guard([host, preview, label, member.iconUrl], () => html`
          <span class="layout-preset-icon" aria-hidden="true">${member.iconUrl
            ? html`<img alt="" draggable="false" src=${member.iconUrl}>` : ribbonIcon("Packages")}</span>
          <span class="layout-preset-preview document-layout-preview" aria-hidden="true">
            ${ribbonIcon("Packages")}
            ${preview ? html`<img alt="" draggable="false" src=${preview}
              @load=${(event: Event) => (event.currentTarget as HTMLImageElement).hidden = false}
              @error=${(event: Event) => (event.currentTarget as HTMLImageElement).hidden = true}>` : nothing}
          </span>
          <span class="layout-preset-name">${label}</span>`))
    })}
  `
}
