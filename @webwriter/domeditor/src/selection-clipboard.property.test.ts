// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import {createSelectionHarness} from "./features/selection.test-utils"
import {editorTrace, propertyOptions} from "./property.test-utils"
import {$} from "./utility"

const change = fc.constantFrom("elsewhere", "choose other", "choose original", "replace item",
  "replace text", "edit item", "lock", "unlock", "restart")

// The primary range and the selected HTML can stay identical while the
// secondary item changes. Compare against the original objects by identity.
it.each(["cut", "paste"] as const)("checks every canvas range when a delayed %s completes", editorTrace, async command => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor} = setup()
  const operation = editor.features.manipulation
  const lock = {}
  try {
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    const writes = vi.spyOn(navigator.clipboard, "write").mockResolvedValue(undefined)
    const reads = vi.spyOn(navigator.clipboard, "read").mockImplementation(async () => [new ClipboardItem({"text/plain": "Z"})])
    await fc.assert(fc.asyncProperty(fc.array(change, {maxLength: 5}), async steps => {
      $.clearLayoutRanges()
      document.getSelection()!.removeAllRanges()
      document.body.innerHTML = "<p>A</p><p>Gap</p><p>B</p><p>B</p>"
      const [primary, gap, original] = document.querySelectorAll("p")
      const text = original.firstChild
      editor.doc.syncFromDOM()
      const choose = (index: number) => $.selectElements([primary, document.body.children[index]])
      let target = 2, restarted = false, locked = false
      choose(target)
      expect($.selectedElements.length).toBe(2)
      const io = command === "cut" ? writes : reads
      io.mockClear()
      const pending = operation[command]()
      // An already fulfilled clipboard promise still resumes in a later job.
      expect(io).toHaveBeenCalledTimes(1)
      try {
        for(const step of steps) {
          const item = document.body.children[target]
          if(step === "elsewhere") gap.textContent += "!"
          if(step === "choose other" || step === "choose original") {
            target = step === "choose other" ? 3 : 2
            choose(target)
          }
          if(step === "replace item") { item.replaceWith(item.cloneNode(true)); choose(target) }
          if(step === "replace text") item.replaceChildren(item.firstChild!.cloneNode(true))
          if(step === "edit item") (item.firstChild as Text).appendData("!")
          if(step === "lock") { editor.lockEditing(lock, {keepEditingMode: true}); locked = true }
          if(step === "unlock") { editor.unlockEditing(lock); locked = false }
          if(step === "restart") { operation.disable(); operation.enable(); restarted = true }
        }
        const current = document.body.children[target]
        const valid = !locked && !restarted && current === original && current.firstChild === text && current.textContent === "B"
        const before = document.body.innerHTML
        const result = await pending
        expect(result).toBe(valid)
        if(!valid) {
          expect(document.body.innerHTML).toBe(before)
          expect($.selectedElements[0] === primary && $.selectedElements[1] === current).toBe(true)
        }
        else if(command === "cut") {
          expect(primary.isConnected || original.isConnected).toBe(false)
          expect(Array.from(document.body.children, el => el.textContent)).toEqual([gap.textContent, "B"])
        }
        else expect(document.body.textContent).toContain("Z")
      }
      finally { editor.unlockEditing(lock) }
    }), {...propertyOptions(14), examples: [
      [[]], [["elsewhere"]], [["choose other"]], [["replace item"]], [["replace text"]], [["lock"]], [["restart"]],
    ]})
  }
  finally { $.clearLayoutRanges(); teardown() }
})

// Two commands can read the same selection before either clipboard call
// settles. Exercise both orders without depending on the host's timers.
it("commits just the current text edit when two clipboard commands complete out of order", editorTrace, async () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor} = setup()
  const commands = ["cut", "paste"] as const
  const write = vi.spyOn(navigator.clipboard, "write")
  const read = vi.spyOn(navigator.clipboard, "read")
  try {
    for(const first of commands) for(const second of commands) {
      for(const moved of [false, true]) for(const order of [[0, 1], [1, 0]]) {
        const trace = JSON.stringify({first, second, moved, order})
        const scheduler = fc.schedulerFor(order.map(index => index + 1))
        write.mockImplementation(() => scheduler.schedule(Promise.resolve()))
        let next = 0
        read.mockImplementation(() => scheduler.schedule(Promise.resolve([
          new ClipboardItem({"text/plain": ++next === 1 ? "X" : "Y"}),
        ])))
        document.body.innerHTML = "<p>abc</p><p>abc</p>"
        const [left, right] = Array.from(document.querySelectorAll("p"), p => p.firstChild!)
        editor.doc.syncFromDOM()
        editor.doc.stopCapturing()
        $.selectRange(left, 2, left, 1)
        const older = editor.features.manipulation[first]()
        if(moved) $.selectRange(right, 2, right, 1)
        editor.doc.updateLocalSelection()
        const newer = editor.features.manipulation[second]()
        expect(scheduler.count(), trace).toBe(2)
        const pending = [older, newer]
        // Moving makes only the newer request eligible. At one unchanged
        // range the first completion wins and collapses the selection.
        const winner = moved ? 1 : order[0]
        const insertion = [first, second][winner] === "cut" ? "" : winner === 1 && first === "paste" ? "Y" : "X"
        const expected = ["abc", "abc"]
        for(const i of order) {
          await scheduler.waitNext(1)
          expect(await pending[i], trace).toBe(i === winner)
          if(i === winner) expected[Number(moved)] = "a" + insertion + "c"
          expect(Array.from(document.querySelectorAll("p"), p => p.textContent), trace).toEqual(expected)
        }
        editor.doc.syncFromDOM()
        expect($.isEmpty, trace).toBe(true)
        editor.doc.undo()
        expect(editor.toHTML(true), trace).toBe("<p>abc</p><p>abc</p>")
        expect($.copy().textContent, trace).toBe("b")
        expect($.isBackwards && document.body.children[Number(moved)].contains($.anchor), trace).toBe(true)
      }
    }
  }
  finally { teardown() }
})
