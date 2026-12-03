import {html, nothing} from "lit"
import {styleMap} from "lit/directives/style-map.js"
import {safeCssColor} from "../css-color"
import type {VersionHistoryCheckpoint, VersionHistoryState} from "../editor-bridge"
import {ribbonIcon} from "../ribbon-icons"
import {t} from "../site-language"

export const versionHistoryProperties = {
  historyState: {attribute: false},
  historyLoading: {type: Boolean, attribute: "history-loading"},
  historyError: {type: String, attribute: "history-error"},
} as const

type HistorySurface = HTMLElement & {historyState: VersionHistoryState, historyLoading: boolean}

function selectedHistoryCheckpointId(state: VersionHistoryState) {
  return state.preview?.checkpointId ?? state.versions.find(version => version.isCurrent)?.id ?? null
}

export function historyTimestamp(timestamp: number) {
  const date = new Date(timestamp)
  const timeLabel = new Intl.DateTimeFormat(undefined, {hour: "numeric", minute: "2-digit"}).format(date)
  const dateLabel = new Intl.DateTimeFormat(undefined, {dateStyle: "medium"}).format(date)
  return `${timeLabel} · ${dateLabel}`
}

export function historyCheckpointIndex(state: VersionHistoryState) {
  return new Map(state.checkpoints.map(checkpoint => [checkpoint.id, checkpoint]))
}

export function versionChanges(state: VersionHistoryState, version: VersionHistoryState["versions"][number],
  checkpoints = historyCheckpointIndex(state)) {
  const initialId = state.checkpoints.at(-1)?.id
  return version.checkpointIds.flatMap((id, index) => {
    const checkpoint = checkpoints.get(id)
    if(!checkpoint || id === initialId) return []
    // The version card represents the newest checkpoint when the authors agree.
    return index !== 0 || checkpoint.user.clientId !== version.user.clientId || checkpoint.user.name !== version.user.name ? [checkpoint] : []
  })
}

function dispatchHistoryCheckpoint(surface: HTMLElement, event: Event, type: "history-checkpoint-select" | "history-revert") {
  const checkpointId = (event.currentTarget as HTMLElement).dataset.checkpointId
  if(!checkpointId) return
  surface.dispatchEvent(new CustomEvent(type, {detail: {checkpointId}, bubbles: true, composed: true}))
}

export function renderHistoryEntry(surface: HistorySurface, entry: VersionHistoryCheckpoint, isVersion: boolean,
  isCurrent: boolean, isUnsaved = false, selected = selectedHistoryCheckpointId(surface.historyState) === entry.id) {
  return html`
    <div class=${isVersion ? "history-version-card" : "history-change-card"}
      data-checkpoint-id=${entry.id} ?data-selected=${selected}>
      <button class="history-checkpoint" type="button" data-checkpoint-id=${entry.id}
        aria-pressed=${selected} title=${entry.label} ?disabled=${surface.historyLoading}
        @click=${(event: Event) => dispatchHistoryCheckpoint(surface, event, "history-checkpoint-select")}>
        <span class="history-checkpoint-avatar" style=${styleMap({"--history-user-color": safeCssColor(entry.user.color)})}
          aria-hidden="true">${entry.user.initials}</span>
        <span class="history-checkpoint-label">${isUnsaved ? t("Unsaved changes") : historyTimestamp(entry.timestamp)}</span>
        <span class="history-checkpoint-meta">${t("By")} ${entry.user.clientId === surface.historyState.currentUserId ? t("you") : entry.user.name}</span>
        ${isVersion ? html`<span class="history-change-count" aria-label=${`${entry.changes.added + entry.changes.removed + entry.changes.modified} changes`}>
          ${entry.changes.added + entry.changes.removed + entry.changes.modified}
        </span>` : html`<span class="history-checkpoint-counts" aria-label=${`${entry.changes.added} added, ${entry.changes.removed} removed, ${entry.changes.modified} changed`}>
          <span class="history-count" data-kind="added">+${entry.changes.added}</span>
          <span class="history-count" data-kind="removed">−${entry.changes.removed}</span>
          <span class="history-count" data-kind="modified">~${entry.changes.modified}</span>
        </span>`}
      </button>
      <button class="history-card-restore-button" type="button" data-checkpoint-id=${entry.id}
        aria-label=${`Restore ${isVersion ? "version" : "change"} from ${historyTimestamp(entry.timestamp)}`}
        title=${isCurrent ? t("Already active") : entry.label}
        ?disabled=${surface.historyLoading || isCurrent} @click=${(event: Event) => dispatchHistoryCheckpoint(surface, event, "history-revert")}>
        <span class="history-card-restore-icon" aria-hidden="true">${ribbonIcon("Restore")}</span>
        ${isVersion ? html`<span>${t("Restore")}</span>` : nothing}
      </button>
    </div>
  `
}

export function renderHistoryPreviewClear(surface: HistorySurface) {
  return surface.historyState.preview ? html`
    <button class="history-preview-clear" type="button" ?disabled=${surface.historyLoading}
      @click=${() => surface.dispatchEvent(new Event("history-preview-clear", {bubbles: true, composed: true}))}>
      ${t("Return to current document")}
    </button>` : nothing
}

export function renderHistoryChange(surface: HistorySurface, checkpoint: VersionHistoryCheckpoint) {
  return renderHistoryEntry(surface, checkpoint, false, checkpoint.id === surface.historyState.currentCheckpointId)
}
