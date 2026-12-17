import type {DistributionReaderContext} from "./distribution-reader"
import {rewriteAuthoredIdReference} from "./authored-id-references.js"

/** New copies receive identities; references internal to a template follow those identities. */
function copy(fragment: DocumentFragment, destination: Document): DocumentFragment {
  const clone = fragment.cloneNode(true) as DocumentFragment
  const ids = new Map<string, string>()
  const occupied = new Set<string>()
  for(const child of clone.querySelectorAll("[id]")) if(child.id) {
    let id: string
    do { id = `ww${crypto.randomUUID()}` }
    while(occupied.has(id) || destination.getElementById(id))
    occupied.add(id)
    ids.set(child.id, id); child.id = id
  }
  for(const child of clone.querySelectorAll("*")) {
    for(const attribute of Array.from(child.attributes)) {
      const value = rewriteAuthoredIdReference(attribute.name, attribute.value, ids)
      if(value !== attribute.value) attribute.value = value
    }
  }
  return clone
}

export function installInsert(context: DistributionReaderContext) {
  const picker = context.root.createElement("select")
  picker.setAttribute("aria-label", context.t("Reader palette"))
  const insert = context.root.createElement("button")
  insert.type = "button"; insert.textContent = context.t("Insert")
  const insertionTarget = () => {
    // Select can be denied independently of Insert. Keep a denied inline
    // target inside its own policy instead of climbing to its paragraph.
    const selected = context.selected() ?? context.editor?.features.selection.selectedOrCapturedElement
    if(selected) return selected
    const anchor = context.root.getSelection()?.anchorNode
    if(!anchor || !context.root.body.contains(anchor)) return context.root.body
    return anchor instanceof Element ? anchor : anchor.parentElement ?? context.root.body
  }
  // A wildcard on an ancestor can be inherited by a more restrictive
  // container. Check the actual insertion point again when committing.
  const fits = (target: Element, fragment: DocumentFragment) => Boolean(context.editor?.schema.isContentValid(
    target, [...target.childNodes, ...fragment.childNodes]))
  const refresh = () => {
    const target = insertionTarget()
    const config = context.policy(target)
    const allowed = context.allows("insert", target)
    const previous = picker.value
    const template = context.root.createElement("template")
    const choices = allowed && config ? config.items.filter(item => {
      if(!config.add.includes("element:*") || !item.id.startsWith("element:")) return true
      template.innerHTML = item.html
      return fits(target, template.content)
    }) : []
    picker.replaceChildren(...choices.map(item => {
      const option = context.root.createElement("option"); option.value = item.id; option.textContent = item.label; return option
    }))
    if(Array.from(picker.options).some(option => option.value === previous)) picker.value = previous
    insert.disabled = !picker.options.length
    picker.hidden = insert.hidden = !allowed
    context.controls.parentElement!.hidden = !allowed
  }
  insert.addEventListener("click", () => {
    const target = insertionTarget()
    const config = context.policy(target), item = config?.items.find(item => item.id === picker.value)
    if(!context.allows("insert", target) || !config || !item || !(config.add.includes(item.id) || config.add.includes("element:*") && item.id.startsWith("element:"))) return
    if(target.localName.includes("-") || target.hasAttribute("is")) { context.message(context.t("Select an insertion container outside the widget.")); return }
    const template = context.root.createElement("template")
    template.innerHTML = item.html
    if(config.add.includes("element:*") && item.id.startsWith("element:") && !fits(target, template.content)) return
    const nodes = Array.from(copy(template.content, context.root).childNodes)
    context.mutate(() => target.append(...nodes), target)
  })
  context.controls.append(picker, insert)
  context.listen(context.root, "click", refresh)
  context.listen(context.root.defaultView!, "webwriter-distribution-ready", refresh)
  context.listen(context.root.defaultView!, "webwriter-distribution-selection", refresh)
  refresh()
}
