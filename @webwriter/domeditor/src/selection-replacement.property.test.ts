// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import * as Y from "yjs"
import {sharedDOMBody} from "./domdoc"
import {createSelectionHarness} from "./features/selection.test-utils"
import {filterLiveSessionDocument, localDistributionInstruction, writeDistributionConfig} from "./distribution-dom"
import {editorTrace, propertyOptions} from "./property.test-utils"
import {$} from "./utility"

const chunk = fc.string({unit: fc.constantFrom("a", "Ω", "文", "😀", "e\u0301"), minLength: 1, maxLength: 4})
const replacement = fc.record({
  prefix: chunk, from: chunk, middle: fc.array(chunk, {maxLength: 2}), to: chunk, suffix: chunk, typed: chunk,
  backwards: fc.boolean(), bold: fc.boolean(), italic: fc.boolean(),
  scope: fc.constantFrom("body", "blockquote", "td"),
  command: fc.constantFrom("insertText", "insertReplacementText", "backspace", "delete"),
})

it("undoes a composition as one directed replacement while preserving concurrent peer edits", editorTrace, () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor} = setup()
  const selection = document.getSelection()!
  const trace = fc.record({
    prefix: chunk, selected: chunk, suffix: chunk, backwards: fc.boolean(),
    candidates: fc.array(chunk, {minLength: 2, maxLength: 5}),
    deliverAt: fc.nat(4), beforeSync: fc.boolean(), finalSync: fc.constantFrom("input", "marked", "end"),
  })
  try {
    fc.assert(fc.property(trace, ({prefix, selected, suffix, backwards, candidates, deliverAt, beforeSync, finalSync}) => {
      selection.removeAllRanges()
      document.body.innerHTML = "<p></p><p>Peer</p>"
      const [local, other] = document.querySelectorAll("p")
      const unchanged = candidates.every(candidate => candidate === selected)
      const original = prefix + selected + suffix
      local.textContent = original + (unchanged ? "!" : "")
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const text = local.firstChild as Text, start = prefix.length, end = start + selected.length
      if(unchanged) {
        // A no-op composition should leave this earlier edit on top.
        text.deleteData(original.length, 1)
        editor.doc.syncFromDOM()
        editor.doc.stopCapturing()
      }
      $.selectRange(text, backwards ? end : start, text, backwards ? start : end)
      editor.doc.updateLocalSelection()
      const peer = new Y.Doc()
      try {
        Y.applyUpdate(peer, Y.encodeStateAsUpdate(editor.doc.doc))
        const paragraph = sharedDOMBody(peer).get(1) as Y.XmlElement
        const remote = paragraph.get(0) as Y.XmlText
        remote.insert(4, "!")
        const update = Y.encodeStateAsUpdate(peer, Y.encodeStateVector(editor.doc.doc))
        const deliver = () => Y.applyUpdate(editor.doc.doc, update, "peer")
        let current = selected
        document.body.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}))
        for(const [i, data] of candidates.entries()) {
          if(i) $.selectRange(text, start, text, start + current.length)
          const change = {bubbles: true, isComposing: true, inputType: "insertCompositionText", data}
          document.body.dispatchEvent(new InputEvent("beforeinput", change))
          text.replaceData(start, current.length, data)
          current = data
          const last = i === candidates.length - 1
          const marked = last && finalSync === "marked"
          if(marked) $.selectRange(text, start, text, start + current.length)
          else selection.collapse(text, start + current.length)
          document.body.dispatchEvent(new InputEvent("input", change))
          const send = i === deliverAt % candidates.length
          if(send && beforeSync) deliver()
          if(!last || finalSync !== "end") editor.doc.syncFromDOM()
          if(send) { deliver(); deliver() }
          expect(local.textContent).toBe(prefix + current + suffix)
          // The IME can collapse its marked range after the final mutation
          // was synchronized. Redo must use this later caret.
          if(marked) selection.collapse(text, start + current.length)
          expect(selection.anchorNode === text && selection.isCollapsed && selection.anchorOffset === start + current.length).toBe(true)
        }
        document.body.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true, data: current}))
        if(unchanged) {
          editor.doc.undo()
          expect(local.textContent).toBe(original + "!")
          expect(other.textContent).toBe("Peer!")
          return
        }
        for(let cycle = 0; cycle < 2; cycle++) {
          editor.doc.undo()
          expect(local.textContent).toBe(original)
          expect(other.textContent).toBe("Peer!")
          expect(selection.toString()).toBe(selected)
          expect([selection.anchorOffset, selection.focusOffset]).toEqual(backwards ? [end, start] : [start, end])
          editor.doc.redo()
          expect(local.textContent).toBe(prefix + current + suffix)
          expect(other.textContent).toBe("Peer!")
          expect(selection.isCollapsed && selection.anchorOffset === start + current.length).toBe(true)
        }
      }
      finally { peer.destroy() }
    }), {...propertyOptions(12), examples: [
      [{prefix: "A", selected: "😀", suffix: "Z", backwards: true, candidates: ["h", "ひ", "秘密"], deliverAt: 1, beforeSync: true, finalSync: "marked"}],
      [{prefix: "a", selected: "😀e\u0301", suffix: "a", backwards: true, candidates: ["😀e\u0301", "a"], deliverAt: 0, beforeSync: false, finalSync: "end"}],
      [{prefix: "a", selected: "Ω", suffix: "a", backwards: true, candidates: ["Ω", "Ω"], deliverAt: 1, beforeSync: false, finalSync: "input"}],
      [{prefix: "一", selected: "原", suffix: "二", backwards: true, candidates: ["h", "原"], deliverAt: 0, beforeSync: false, finalSync: "marked"}],
    ]})
  }
  finally { teardown() }
})

it("replaces a text range spanning sibling paragraphs at the same seam as Backspace and Delete", editorTrace, () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor} = setup()
  const selection = document.getSelection()!
  const example = {prefix: "Cha", from: "rm", middle: [], to: "Del", suffix: "ta", typed: "X",
    backwards: false, bold: false, italic: false, scope: "body" as const, command: "insertText" as const}
  try {
    fc.assert(fc.property(replacement, ({prefix, from, middle, to, suffix, typed, backwards, scope, command, bold, italic}) => {
      const first = bold ? `<strong>${prefix}${from}</strong>` : prefix + from
      const last = italic ? `<em>${to}${suffix}</em>` : to + suffix
      const html = ["Before", first, ...middle, last, "After"].map(value => `<p>${value}</p>`).join("")
      selection.removeAllRanges()
      document.body.innerHTML = scope === "td" ? `<table><tbody><tr><td>${html}</td></tr></tbody></table>`
        : scope === "blockquote" ? `<blockquote>${html}</blockquote>` : html
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const root = document.querySelector(scope)!
      const start = root.children[1], end = root.children[root.children.length - 2]
      const left = start.querySelector("strong")?.firstChild ?? start.firstChild!
      const right = end.querySelector("em")?.firstChild ?? end.firstChild!
      if(backwards) $.selectRange(right, to.length, left, prefix.length)
      else $.selectRange(left, prefix.length, right, to.length)
      expect($.copy().textContent).toBe(from + middle.join("") + to)

      const deleting = command === "backspace" || command === "delete"
      if(deleting) editor.features.manipulation.delete(command === "backspace" ? "backward" : "forward")
      else {
        const edit = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: command, data: typed})
        document.body.dispatchEvent(edit)
        expect(edit.defaultPrevented).toBe(true)
      }
      const inserted = deleting ? "" : typed
      expect(Array.from(root.children, child => child.textContent)).toEqual(["Before", prefix + inserted + suffix, "After"])
      const [survivor, removed] = command === "delete" ? [end, start] : [start, end]
      expect(root.children[1] === survivor && !removed.isConnected).toBe(true)
      if(bold) expect(survivor.querySelector("strong")?.textContent).toBe(prefix + inserted)
      if(italic) expect(survivor.querySelector("em")?.textContent).toBe(suffix)

      // Compare logical UTF-16 offsets even when the mark boundaries and
      // native text node splits differ on the two sides of the caret.
      expect(selection.isCollapsed && survivor.contains(selection.anchorNode)).toBe(true)
      const beforeCaret = document.createRange()
      beforeCaret.selectNodeContents(survivor)
      beforeCaret.setEnd(selection.anchorNode!, selection.anchorOffset)
      expect(beforeCaret.toString()).toBe(prefix + inserted)
    }), {...propertyOptions(12), examples: [
      [example],
      [{...example, scope: "blockquote", command: "backspace"}],
      [{...example, scope: "td", command: "delete"}],
      [{...example, backwards: true, bold: true, italic: true, scope: "td", command: "insertReplacementText"}],
    ]})
  }
  finally { teardown() }
})

it.each([[false, false], [true, false], [false, true], [true, true]])(
  "keeps replacement text in its original scope (private start %s, private end %s)", (hideStart, hideEnd) => {
    const {setup, teardown} = createSelectionHarness(vi)
    const {editor} = setup()
    try {
      // Text endpoints still specify the insertion scope at offsets 0 and
      // length. A selection of the paragraph nodes is a structural command.
      for(const i of [0, 1]) for(const j of [1, 2]) for(const backwards of [false, true]) {
        document.getSelection()!.removeAllRanges()
        document.body.innerHTML = "<p>Public</p><p>ab</p><p>cd</p>"
        const [, start, end] = document.querySelectorAll("p")
        for(const [owner, hidden] of [[start, hideStart], [end, hideEnd]] as const) {
          if(hidden) writeDistributionConfig(owner, {version: 1, scope: "individual", permissions: [], add: [], view: false, items: []})
        }
        editor.doc.syncFromDOM()
        if(backwards) $.selectRange(end.firstChild!, j, start.firstChild!, i)
        else $.selectRange(start.firstChild!, i, end.firstChild!, j)
        document.body.dispatchEvent(new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "X"}))
        editor.doc.syncFromDOM()
        const prefix = "ab".slice(0, i), suffix = "cd".slice(j)
        const trace = JSON.stringify({i, j, backwards})
        expect(document.body.textContent, trace).toBe("Public" + prefix + "X" + suffix)
        if(hideStart) expect(localDistributionInstruction(start)?.config.view, trace).toBe(false)
        if(hideEnd && suffix) expect(localDistributionInstruction(end)?.config.view, trace).toBe(false)
        const live = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
        filterLiveSessionDocument(live)
        expect(live.body.textContent, trace).toBe("Public" + (hideStart ? "" : prefix + "X") + (hideEnd ? "" : suffix))
      }
    }
    finally { teardown() }
  },
)
