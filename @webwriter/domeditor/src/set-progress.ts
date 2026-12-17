import type {DocumentSet, HostedRoom, SetGroup, SetItem} from "./document-sets"

export function groupItems(group: SetGroup): SetItem[] {
  // A group with no files still has its own time and presenter notes.
  // Slash is reserved here because manifest identifiers cannot contain one.
  return group.items.length || group.kind === "pool" ? group.items
    : [{title: group.title, key: "/group/" + group.id, documentId: "", writable: false}]
}

export const setSequence = (set: DocumentSet) =>
  set.groups.flatMap(group => groupItems(group).map(item => ({group, item})))

export function locateItem(set: DocumentSet, room: HostedRoom) {
  const sequence = setSequence(set)
  const exact = sequence.findIndex(({group, item}) => group.id === room.groupId && item.key === room.documentKey)
  return exact >= 0 ? exact : sequence.findIndex(({item}) => item.key === room.documentKey)
}

export function startGroup(room: HostedRoom, id: string, now = Date.now()) {
  if(room.groupId === id && room.groupStartedAt !== undefined) return
  room.groupId = id
  room.groupStartedAt = now
  room.groupPausedAt = room.paused ? now : undefined
}

export function pauseGroup(room: HostedRoom, paused: boolean, now = Date.now()) {
  if(room.paused === paused) return
  if(!paused && room.groupPausedAt !== undefined && room.groupStartedAt !== undefined) {
    room.groupStartedAt += now - room.groupPausedAt
  }
  room.groupPausedAt = paused ? now : undefined
  room.paused = paused
}

export function groupProgress(set: DocumentSet, selection: number, room: HostedRoom, now = Date.now()) {
  const sequence = setSequence(set)
  const {group} = sequence[selection]
  const steps = set.groups.filter(group => group.kind !== "pool")
  const position = steps.indexOf(group)
  const first = (step?: SetGroup) => sequence.findIndex(entry => entry.group === step)
  const elapsed = Math.max(0, (room.groupPausedAt ?? now) - (room.groupStartedAt ?? now))
  const seconds = group.durationSec ? Math.max(0, Math.ceil(group.durationSec - elapsed / 1000)) : undefined
  return {group, position, total: steps.length, seconds,
    previous: first(position < 0 ? steps.at(-1) : steps[position - 1]),
    next: first(position < 0 ? undefined : steps[position + 1])}
}

// The public key identifies the item in the set. Live work is scoped to the
// actual revision so a restored worksheet can never replace a new template.
export function liveItemKey(key: string, version?: string) {
  return version ? key + "/" + version : key
}
