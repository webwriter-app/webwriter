export async function checkEditableSlots() {
  const assert = (condition: unknown, message: string) => { if(!condition) throw new Error(message) }
  const frame = document.createElement("iframe")
  frame.style.cssText = "width:640px;height:400px"
  frame.srcdoc = '<!doctype html><body><p>Ready</p><script class="◆editor-only" type="module" src="/tests/native-browser-frame.ts"></script></body>'
  document.body.append(frame)
  try {
    const view = frame.contentWindow as Window & typeof globalThis
    for(let attempt = 0; !view.editor && !view.editorError && attempt < 400; attempt++) await new Promise(resolve => setTimeout(resolve, 25))
    assert(view.editor, `slot editing fixture did not initialize: ${view.editorError ?? "timed out"}`)
    const editor = view.editor!, doc = frame.contentDocument!, selection = doc.getSelection()!
    const tagName = "slot-card-test"
    editor.schema.extendWidgets([{tagName, editingConfig: {content: "flow+", editableSlots: ["front", "back"]}}])
    view.customElements.define(tagName, class extends view.HTMLElement {
      constructor() {
        super()
        this.attachShadow({mode: "open"}).innerHTML = '<div><slot name="front"></slot></div><div><slot name="back"></slot></div>'
      }
    })
    doc.body.innerHTML = '<slot-card-test><p slot="front">Question</p><p slot="back">Answer</p></slot-card-test>'
    const card = doc.querySelector(tagName)!
    const [frontSlot, backSlot] = card.shadowRoot!.querySelectorAll<HTMLSlotElement>("slot")
    const [front, back] = Array.from(card.children)
    frontSlot.parentElement!.hidden = true
    assert(!front.getClientRects().length && back.getClientRects().length, "the two faces were not projected independently")
    doc.body.focus()
    selection.collapse(back.firstChild, 3)
    const data = new view.DataTransfer()
    data.setData("text/html", '<p slot="front">Pasted</p><p>More</p>')
    doc.dispatchEvent(new view.ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    const projected = (slot: HTMLSlotElement) => slot.assignedElements().map(element => element.textContent).join("|")
    assert(projected(backSlot) === "Ans|Pasted|More|wer", `paste escaped the back face: ${card.innerHTML}`)
    assert(projected(frontSlot) === "Question", "paste changed the front face")

    doc.dispatchEvent(new view.KeyboardEvent("keydown", {key: "a", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true}))
    assert(selection.toString().replace(/\s/g, "") === "AnsPastedMorewer",
      `Select All escaped the face: ${selection.toString()}`)
    doc.dispatchEvent(new view.InputEvent("beforeinput", {inputType: "insertText", data: "New answer", bubbles: true, cancelable: true}))
    assert(projected(backSlot) === "New answer", `typing did not replace the face: ${card.innerHTML}`)
    const html = editor.toHTML(true)
    const saved = new view.DOMParser().parseFromString(html, "text/html").querySelector(tagName)
    assert(saved?.innerHTML === '<p slot="front">Question</p><p slot="back">New answer</p>',
      `saved HTML lost the authored slot attributes: ${html}`)
    doc.dispatchEvent(new view.KeyboardEvent("keydown", {key: "a", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true}))
    doc.dispatchEvent(new view.InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true}))
    assert(frontSlot.assignedElements()[0] === front && backSlot.assignedElements().length === 1 && projected(backSlot) === "",
      `Enter did not leave an empty block on the back face: ${card.innerHTML}`)
  }
  finally { frame.contentWindow?.editor?.destroy(); frame.remove() }
}
