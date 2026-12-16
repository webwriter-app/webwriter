import {isOnApple} from "./utility"
import type {ShortcutLayout} from "./app-settings"

function shortcutLabel(part: string, layout?: ShortcutLayout) {
  const code = /^[A-Z]$/.test(part) ? `Key${part}` : /^[0-9]$/.test(part) ? `Digit${part}` : ""
  return (code && layout?.get(code))?.toUpperCase() || part
}

export function shortcutParts(shortcut: string, applePlatform = isOnApple(), layout?: ShortcutLayout) {
  const labels: Record<string, string> = applePlatform
    ? {Meta: "⌘ Command", Ctrl: "⌃ Control", Alt: "⌥ Option", Shift: "⇧ Shift", Space: "Space"}
    : {Meta: "Meta", Ctrl: "Ctrl", Alt: "Alt", Shift: "⇧ Shift", Space: "Space"}
  return shortcut.replace(/^Physical:/, "").split("+").filter(Boolean).map(part => labels[part] ?? shortcutLabel(part, layout))
}

export function formatShortcut(shortcut: string, applePlatform = isOnApple(), layout?: ShortcutLayout) {
  if(!shortcut) return ""
  shortcut = shortcut.replace(/^Physical:/, "")
  if(applePlatform) {
    const compact: Record<string, string> = {Meta: "⌘", Ctrl: "⌃", Alt: "⌥", Shift: "⇧"}
    return shortcut.split("+").map(part => compact[part] ?? shortcutLabel(part, layout)).join("")
  }
  return shortcut.split("+").map(part => shortcutLabel(part, layout)).join("+")
}
