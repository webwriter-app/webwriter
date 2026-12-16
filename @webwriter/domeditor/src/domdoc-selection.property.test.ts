// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it} from "vitest"
import * as Y from "yjs"
import {SharedDOMDoc, sharedDOMBody} from "./domdoc"
import {propertyOptions} from "./property.test-utils"

const chunk = fc.string({unit: fc.constantFrom("a", "Ω", "文", "😀", "e\u0301", "👩‍💻"), minLength: 1, maxLength: 4})
const step = fc.record({
  position: fc.constantFrom("before", "start", "inside", "end", "after", "delete-prefix"),
  insert: chunk, typed: chunk, reload: fc.boolean(),
})

it("tracks directed selections through concurrent Unicode edits, local history, reload and remote deletion", () => {
  // The second edit keeps the deleted subtree alive in the new undo manager.
  const prefixEdit = {position: "before", insert: "a", typed: "a", reload: false} as const
  fc.assert(fc.property(chunk, fc.oneof(chunk, fc.constant("")), fc.boolean(),
    fc.array(step, {minLength: 1, maxLength: 6}), (before, selected, backwards, steps) => {
      let root = document.createElement("main")
      // Separate remote insertion points from the end where local typing occurs.
      let value = before + selected + "[]"
      let start = before.length, end = start + selected.length
      root.innerHTML = "<p></p><aside>safe</aside>"
      root.querySelector("p")!.textContent = value
      document.body.append(root)
      const selection = document.getSelection()!
      let clientID = 1
      const open = (update?: Uint8Array | number[]) => {
        const ydoc = new Y.Doc()
        ydoc.clientID = clientID++
        if(update) Y.applyUpdate(ydoc, new Uint8Array(update))
        return new SharedDOMDoc(undefined, undefined, [], [], {root, ydoc})
      }
      let local = open()
      const remote = new Y.Doc()
      remote.clientID = clientID++
      const text = () => root.querySelector("p")!.firstChild as Text
      const check = () => {
        // DOM offsets count UTF-16 code units, including both halves of an emoji.
        expect(text().data).toBe(value)
        const offsets = backwards ? [end, start] : [start, end]
        const absolute = local.selection
        expect([absolute?.anchorOffset, absolute?.focusOffset]).toEqual(offsets)
        for(const points of [selection, local.domSelection]) {
          expect(points?.anchorNode).toBe(text())
          expect(points?.focusNode).toBe(text())
          expect([points?.anchorOffset, points?.focusOffset]).toEqual(offsets)
        }
        expect(selection.toString()).toBe(value.slice(start, end))
      }
      try {
        selection.setBaseAndExtent(text(), backwards ? end : start, text(), backwards ? start : end)
        local.updateLocalSelection()
        Y.applyUpdate(remote, Y.encodeStateAsUpdate(local.doc))
        const body = sharedDOMBody(remote)
        const peerText = (body.get(0) as Y.XmlElement).get(0) as Y.XmlText
        for(const [index, {position, insert, typed, reload}] of steps.entries()) {
          local.stopCapturing()
          text().appendData(typed)
          local.flushDOMChanges()
          // Both endpoints are associated with the character to their right.
          // Inserting at the start moves both, inserting at the end extends
          // a nonempty selection, and a collapsed caret stays collapsed.
          if(position === "delete-prefix") {
            if(start) peerText.delete(0, start)
            value = value.slice(start)
            end -= start
            start = 0
          }
          else {
            const inside = start + (Array.from(value.slice(start, end))[0]?.length ?? 0)
            const at = {before: 0, start, inside, end, after: end + 1}[position]
            peerText.insert(at, insert)
            value = value.slice(0, at) + insert + value.slice(at)
            if(at <= start) start += insert.length
            if(at <= end) end += insert.length
          }
          Y.applyUpdate(local.doc, Y.encodeStateAsUpdate(remote))
          const remoteOnly = value
          value += typed
          check()
          for(let cycle = 0; cycle < 2; cycle++) {
            local.undo()
            value = remoteOnly
            check()
            local.redo()
            value += typed
            check()
          }
          if(reload || index === 0) {
            const snapshot = local.snapshot()
            local.destroy()
            selection.removeAllRanges()
            const fresh = document.createElement("main")
            root.replaceWith(fresh)
            root = fresh
            local = open(snapshot.update)
            local.restoreSelection(snapshot.selection)
            check()
          }
          Y.applyUpdate(remote, Y.encodeStateAsUpdate(local.doc))
        }
        const saved = local.snapshot().selection
        expect(saved).toBeDefined()
        const oldEndpoint = local.selection!.anchorNode
        body.delete(0, 1)
        Y.applyUpdate(local.doc, Y.encodeStateAsUpdate(remote))
        expect(local.selection === null, "Deleted Yjs endpoints must not survive through retained history").toBe(true)
        expect(local.domSelection).toBeNull()
        expect(() => local.setSelection(oldEndpoint)).toThrow(TypeError)
        const safe = root.querySelector("aside")!.firstChild!
        selection.setPosition(safe, 2)
        local.restoreSelection(saved)
        expect(local.domSelection).toBeNull()
        expect(selection.anchorNode).toBe(safe)
        expect(selection.anchorOffset).toBe(2)
      }
      finally {
        local.destroy()
        remote.destroy()
        selection.removeAllRanges()
        root.remove()
      }
    }), {...propertyOptions(40), examples: [["a", "a", false, [prefixEdit, prefixEdit]]]})
})
