import {isWidgetDataContainer} from "./active-content"
import type {Schema} from "./schema"

export type EditableSlot = {host: Element, name: string, child: Element}

function slotName(node: Node | null) {
  return node instanceof Element && !isWidgetDataContainer(node) ? node.getAttribute("slot") : null
}

function ignorable(node: Node) {
  return node.nodeType === Node.COMMENT_NODE || node instanceof Text && !node.data.trim()
}

/** Resolve the innermost named slot from authored nodes or a DOM gap in its host. */
export function editableSlotAt(schema: Schema, node: Node | null, offset?: number, bias: "before" | "after" = "before"): EditableSlot | null {
  const names = node instanceof Element && offset !== undefined ? schema.get(node)?.editableSlots : undefined
  if(node instanceof Element && offset !== undefined && names?.length) {
    let before: ChildNode | null = node.childNodes[offset - 1] ?? null
    let after: ChildNode | null = node.childNodes[offset] ?? null
    while(before && ignorable(before)) before = before.previousSibling
    while(after && ignorable(after)) after = after.nextSibling
    for(const child of bias === "before" ? [before, after] : [after, before]) {
      const name = slotName(child)
      if(child instanceof Element && name && names.includes(name)) return {host: node, name, child}
    }
  }
  for(let child = node instanceof Element ? node : node?.parentElement; child?.parentElement; child = child.parentElement) {
    const host = child.parentElement
    const name = slotName(child)
    if(name && schema.get(host)?.editableSlots?.includes(name)) return {host, name, child}
  }
  return null
}

/** A native range can only cover a contiguous run of a slot's authored children. */
export function editableSlotRun({child, host, name}: EditableSlot) {
  let first = child, last = child
  for(let node = child.previousSibling; node; node = node.previousSibling) {
    if(ignorable(node)) continue
    if(slotName(node) !== name) break
    first = node as Element
  }
  for(let node = child.nextSibling; node; node = node.nextSibling) {
    if(ignorable(node)) continue
    if(slotName(node) !== name) break
    last = node as Element
  }
  const range = host.ownerDocument.createRange()
  range.setStartBefore(first)
  range.setEndAfter(last)
  return {first, last, range}
}

/** Keep a text selection that starts in a slot within that slot. Whole-widget ranges remain valid. */
export function constrainEditableSlotSelection(schema: Schema, selection: Selection, slot?: EditableSlot | null) {
  const {anchorNode, anchorOffset, focusNode, focusOffset} = selection
  if(!anchorNode || !focusNode || selection.isCollapsed || selection.rangeCount !== 1) return
  const range = selection.getRangeAt(0)
  const backward = range.endContainer === anchorNode && range.endOffset === anchorOffset
  slot ??= editableSlotAt(schema, anchorNode, anchorOffset, backward ? "before" : "after")
  if(!slot || slot.child.parentElement !== slot.host || slot.host.getRootNode() !== focusNode.getRootNode()) return
  const bounds = editableSlotRun(slot).range
  const outside = bounds.comparePoint(focusNode, focusOffset)
  if(outside < 0) selection.extend(bounds.startContainer, bounds.startOffset)
  else if(outside > 0) selection.extend(bounds.endContainer, bounds.endOffset)
}

/** Apply destination membership only to new direct children of the slot host. */
export function inheritEditableSlot(slot: EditableSlot | null, parent: Node | null, nodes: readonly Node[]) {
  if(!slot || parent !== slot.host) return
  for(const node of nodes) {
    if(node instanceof Element && slotName(node) !== slot.name && !isWidgetDataContainer(node)) node.setAttribute("slot", slot.name)
  }
}
