// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it} from "vitest"
import {DOMEditor} from "./domeditor"
import {markEditorOnlyNode} from "./editor-artifacts"
import {propertyOptions} from "./property.test-utils"

const word = fc.stringMatching(/^[a-z]{1,8}$/)
const inline = fc.tuple(
  fc.array(fc.constantFrom("strong", "em", "mark", "sub", "span"), {maxLength: 4}),
  fc.string({unit: fc.constantFrom("a", "Ω", "😊", "漢", "&amp;", "&lt;", " ", "\n"), maxLength: 16}),
).map(([marks, text]) => marks.reduce((html, tag) => `<${tag}>${html}</${tag}>`, text))
const block = fc.tuple(word, inline, fc.constantFrom("p", "div", "blockquote"))
  .map(([name, text, tag]) => `<${tag} data-${name}="&quot;&amp;">${text}<!--${name}--></${tag}>`)
const page = fc.record({
  suffix: word, title: inline, open: fc.boolean(), wrap: fc.constantFrom("none", "immediately", "after flush"),
  blocks: fc.array(block, {minLength: 1, maxLength: 4}),
  editable: fc.constantFrom("true", "false", "plaintext-only"),
})

it("preserves unfamiliar authored markup through schema repair and repeat HTML exports while excluding editor state", () => {
  const head = document.head.innerHTML
  const editor = new DOMEditor()
  try {
    editor.schema.extendWidgets([{tagName: "probe-card"}])
    fc.assert(fc.property(page, ({suffix, title, open, wrap, blocks, editable}) => {
      document.head.innerHTML = head
      document.body.innerHTML = `<details${open ? " open" : ""}><summary>${title}</summary>`
        + `<x-${suffix} custom-${suffix}="yes" contenteditable="">${blocks.join("")}`
        + '<svg viewBox="0 0 1 1"><linearGradient></linearGradient></svg>'
        + `<template><span class="note">${title}</span></template></x-${suffix}>`
        + '<probe-card id="probe" class="authored"><p>Light DOM</p></probe-card>'
        + `<probe-card id="explicit" contenteditable="${editable}" spellcheck="true"></probe-card></details>`
      const authored = document.body.innerHTML
      editor.schema.checkAndCorrect(document.body, true)
      expect(document.body.innerHTML).toBe(authored)
      editor.features.widget.refresh()
      editor.doc.flushDOMChanges()

      const widget = document.getElementById("probe")!
      expect(widget.getAttribute("contenteditable")).toBe("")
      const bridge = markEditorOnlyNode(document.createElement("meta"))
      bridge.name = "webwriter-editor-bridge"
      document.head.append(bridge)
      widget.classList.add("◆selected", "ww-beforeprint")
      widget.attachShadow({mode: "open"}).textContent = "shadow"
      const helper = markEditorOnlyNode(document.createElement("i"))
      helper.textContent = "helper"
      widget.append(helper)
      const template = document.querySelector("template")!
      template.content.firstElementChild!.classList.add("◆editing")
      template.content.appendChild(document.createElement("b")).setAttribute("data-webwriter-editor-only", "")
      const details = document.querySelector("details")!
      details.open = !open
      if(wrap !== "none") {
        // Moving a disclosure rebuilds the Yjs subtree from the live DOM.
        if(wrap === "after flush") editor.doc.flushDOMChanges()
        const wrapper = document.createElement("blockquote")
        details.replaceWith(wrapper)
        wrapper.append(details)
      }

      const expected = wrap === "none" ? authored : `<blockquote>${authored}</blockquote>`
      const first = editor.toHTML()
      const parsed = new DOMParser().parseFromString(first, "text/html")
      expect(parsed.head.querySelector('meta[name="webwriter-editor-bridge"]')).toBeNull()
      expect(parsed.body.innerHTML).toBe(expected)
      expect(details.open).toBe(!open)
      expect(editor.doc.yxmlToDomNode(editor.doc.body)).toHaveProperty("innerHTML", expected)

      document.head.innerHTML = parsed.head.innerHTML
      document.body.innerHTML = parsed.body.innerHTML
      expect(editor.toHTML()).toBe(first)
    }), propertyOptions(25))
  }
  finally {
    editor.destroy()
    document.head.innerHTML = head
    document.body.replaceChildren()
  }
})
