// @vitest-environment happy-dom
import fc from "fast-check"
import {describe, expect, it, vi} from "vitest"
import * as Y from "yjs"
import {SharedDOMDoc} from "./domdoc"
import {propertyOptions} from "./property.test-utils"

function replica(clientID: number, initial: string | Y.Doc) {
  const ydoc = new Y.Doc()
  ydoc.clientID = clientID
  const root = document.createElement("body")
  if(typeof initial === "string") root.innerHTML = initial
  else Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(initial))
  return new SharedDOMDoc(undefined, undefined, [], ["◆"], {root, ydoc})
}

// While partitioned, each peer knows exactly which of its own insertions
// should still be visible. Check both authors once the queues drain.
function checkEdits(root: HTMLElement, expected: string[], actor?: number) {
  const tokens = root.outerHTML.match(/#[01]-\d+📙/gu) ?? []
  const visible = actor === undefined ? tokens : tokens.filter(token => token.startsWith(`#${actor}-`))
  expect(visible).toHaveLength(expected.length)
  expect(visible).toEqual(expect.arrayContaining(expected))
}

describe("SharedDOMDoc properties", () => {
  it("converges without lost or duplicated edits after partitions, out-of-order delivery and local undo", () => {
    const step = fc.record({
      actor: fc.constantFrom(0, 1),
      action: fc.constantFrom("type", "comment", "widget", "attribute", "review", "undo", "redo"),
      delivery: fc.constantFrom("hold", "oldest", "newest", "duplicate", "heal"),
    })
    fc.assert(fc.property(fc.array(step, {minLength: 1, maxLength: 24, size: "max"}), steps => {
      const left = replica(1, "<p>text</p><!--note--><x-note></x-note><aside>seed</aside>")
      const right = replica(2, left.doc)
      const peers = [left, right]
      const inbox: Uint8Array[][] = [[], []]
      const wire = Symbol("remote")
      let nextID = 3
      const history = peers.map((peer, actor) => {
        peer.observeRenderedDoc(doc => {
          if(doc !== peer.doc) doc.clientID = nextID++
        })
        peer.doc.on("update", (update, origin) => {
          if(origin !== wire) inbox[1 - actor].push(update)
        })
        return {undo: [] as string[], redo: [] as string[], accepted: [] as string[]}
      })
      const deliver = (target: number, newest: boolean, duplicate: boolean) => {
        const update = newest ? inbox[target].pop() : inbox[target].shift()
        if(!update) return
        Y.applyUpdate(peers[target].doc, update, wire)
        if(duplicate) Y.applyUpdate(peers[target].doc, update, wire)
      }
      const heal = () => {
        for(const target of [0, 1]) while(inbox[target].length) deliver(target, true, true)
        expect(left.root.isEqualNode(right.root), right.root.innerHTML).toBe(true)
        expect(Y.encodeStateVector(left.doc)).toEqual(Y.encodeStateVector(right.doc))
        checkEdits(left.root, history.flatMap(stack => [...stack.undo, ...stack.accepted]))
      }
      try {
        for(const [index, {actor, action, delivery}] of steps.entries()) {
          const peer = peers[actor], {root} = peer
          const {undo, redo, accepted} = history[actor]
          if(action === "undo" || action === "redo") {
            peer[action]()
            const token = history[actor][action].pop()
            if(token) (action === "undo" ? redo : undo).push(token)
          }
          else {
            // Give each change a unique value. Each author's stack predicts
            // membership, independently of Yjs's order for concurrent inserts.
            const token = `#${actor}-${index}📙`
            peer.stopCapturing()
            const review = action === "review" ? peer.beginDOMPreview() : null
            if(action === "type") (root.querySelector("p")!.firstChild as Text).data += token
            else if(action === "comment") (root.childNodes[1] as Comment).data += token
            else if(action === "attribute") {
              root.setAttribute(`data-edit-${index}`, token)
              // Concurrent edits can also target the same attribute and
              // replace the same subtree. Require convergence on their order.
              root.title = String(index)
              root.querySelector("aside")!.replaceChildren(String(index))
            }
            else {
              const child = document.createElement("em")
              child.textContent = token
              root.querySelector("x-note")!.prepend(child)
            }
            peer.flushDOMChanges()
            if(review) {
              // Review commits have independent selective history.
              expect(review.accept(token)).toBe(true)
              accepted.push(token)
            }
            else {
              undo.push(token)
              redo.length = 0
            }
          }
          if(delivery !== "hold" && delivery !== "heal") deliver(1 - actor, delivery !== "oldest", delivery === "duplicate")
          if(delivery === "heal" || inbox.every(queue => !queue.length)) heal()
          for(const [id, current] of peers.entries()) {
            expect(current.root.isEqualNode(current.yxmlToDomNode(current.body)), current.root.outerHTML).toBe(true)
            checkEdits(current.root, [...history[id].undo, ...history[id].accepted], id)
            expect([current.canUndo, current.canRedo]).toEqual([!!history[id].undo.length, !!history[id].redo.length])
          }
        }
        heal()
      }
      finally {
        peers.forEach(peer => peer.destroy())
      }
    }), propertyOptions(40))
  })

  it("preserves pending edits and queued remote updates across nested pauses and private reviews", () => {
    const step = fc.record({
      mode: fc.constantFrom("pause", "accept", "merge", "reject"),
      depth: fc.integer({min: 1, max: 3}),
    })
    fc.assert(fc.property(fc.array(step, {minLength: 1, maxLength: 8}), steps => {
      const source = replica(1, "<p>text</p><aside>remote</aside><x-note>original</x-note>")
      const peer = replica(2, source.doc)
      let rendered = source.doc, nextID = 3
      source.observeRenderedDoc(doc => {
        rendered = doc
        if(doc !== source.doc) doc.clientID = nextID++
      })
      let authored = "original", remote = "remote"
      const read = (root: ParentNode) => [
        root.querySelector("p")!.title,
        root.querySelector("aside")!.textContent,
        root.querySelector("x-note")!.textContent,
      ]
      try {
        for(const [index, {mode, depth}] of steps.entries()) {
          const id = String(index), draft = `draft-${id}`, incoming = `remote-${id}`
          // Deliberately leave this edit in the MutationObserver queue.
          source.root.querySelector("p")!.title = id
          const review = mode === "pause" ? null : source.beginDOMPreview()
          if(!review) for(let n = 0; n < depth; n++) source.pauseDOMSync()
          expect(rendered === source.doc).toBe(!review)
          source.root.querySelector("x-note")!.replaceChildren(draft)
          source.flushDOMChanges()
          peer.root.querySelector("aside")!.textContent = incoming
          peer.flushDOMChanges()
          Y.applyUpdate(source.doc, Y.encodeStateAsUpdate(peer.doc))

          expect(read(source.root)).toEqual([id, remote, draft])
          expect(read(source.yxmlToDomNode(source.body))).toEqual([id, incoming, authored])
          if(!review) {
            for(let n = 1; n < depth; n++) {
              expect(source.resumeDOMSync()).toBe(false)
              expect(read(source.root)).toEqual([id, remote, draft])
            }
            expect(source.resumeDOMSync()).toBe(true)
          }
          else if(mode === "reject") expect(review.reject()).toBe(true)
          else {
            expect(review.accept(id, mode === "merge" ? merge => {
              merge!()
              expect(read(source.root)).toEqual([id, incoming, draft])
            } : undefined)).toBe(true)
            expect(source.doc.clientID).toBe(source.awareness.clientID)
            expect(read(source.root)).toEqual([id, incoming, draft])
            expect(source.undoCapturedChange(id)).toBe(true)
            expect(read(source.root)).toEqual([id, incoming, authored])
            expect(source.redoCapturedChange(id)).toBe(true)
            authored = draft
          }
          if(review) expect(review.reject()).toBe(false)
          expect(rendered).toBe(source.doc)
          remote = incoming
          expect(read(source.root)).toEqual([id, remote, authored])
          Y.applyUpdate(peer.doc, Y.encodeStateAsUpdate(source.doc))
          expect(peer.root.isEqualNode(source.root)).toBe(true)
        }
      }
      finally {
        source.destroy()
        peer.destroy()
      }
    }), {...propertyOptions(25), examples: [[[{mode: "pause", depth: 2}, {mode: "accept", depth: 1}]]]})
  })

  it("restores authored DOM, private widget answers and selection as one chronological history", async () => {
    const step = fc.record({
      action: fc.constantFrom("body", "first", "second", "widgets", "all", "undo", "redo"),
      caret: fc.integer({min: 0, max: 6}),
    })
    const widget = (id: string, answer: number) =>
      `<x-widget id="${id}"><script type="application/json" slot="data">{"answer":${answer}}</script></x-widget>`
    const markup = (body: number, first = 0, second = 0) =>
      `<p>abcdef</p><aside>${body}</aside>${widget("first", first)}${widget("second", second)}`
    await fc.assert(fc.asyncProperty(fc.array(step, {minLength: 1, maxLength: 20, size: "max"}), async steps => {
      const root = document.createElement("main")
      root.innerHTML = markup(0)
      document.body.append(root)
      const ydoc = new Y.Doc()
      ydoc.clientID = 1
      const shared = new SharedDOMDoc(undefined, undefined, [], [], {
        root, ydoc,
        supportsWidgetData: element => element.localName === "x-widget",
        widgetData: {resolve: ({widget}) => {
          const doc = new Y.Doc()
          doc.clientID = widget === "first" ? 2 : 3
          return {doc, destroy: () => doc.destroy()}
        }},
      })
      const text = root.querySelector("p")!.firstChild!
      const selection = document.getSelection()!
      let state = {body: 0, first: 0, second: 0, caret: 0}
      const undo: typeof state[] = [], redo: typeof state[] = []
      // Browser clocks may return the same value for successive commands.
      const clock = vi.spyOn(performance, "now").mockReturnValue(1)
      try {
        selection.setPosition(text, 0)
        shared.updateLocalSelection()
        // Walk all the way back and forward, including histories that forked.
        const rewind = steps.map(() => ({action: "undo", caret: 0} as const))
        const replay = steps.map(() => ({action: "redo", caret: 0} as const))
        for(const [index, {action, caret}] of [...steps, ...rewind, ...replay].entries()) {
          if(action === "undo" || action === "redo") {
            const next = (action === "undo" ? undo : redo).pop()
            if(next) {
              (action === "undo" ? redo : undo).push(state)
              state = next
            }
            shared[action]()
          }
          else {
            undo.push(state)
            redo.length = 0
            state = {...state}
            const finish = shared.beginUndoGroup()
            if(action === "body" || action === "all") {
              state.body = index + 1
              root.querySelector("aside")!.textContent = String(state.body)
              state.caret = caret
              selection.setPosition(text, caret)
            }
            for(const id of ["first", "second"] as const) {
              if(action !== id && action !== "widgets" && action !== "all") continue
              state[id] = index + 1
              root.querySelector(`#${id} script`)!.textContent = JSON.stringify({answer: state[id]})
            }
            finish()
          }
          await Promise.resolve() // widget-data renders Yjs changes in a microtask
          expect(root.innerHTML).toBe(markup(state.body, state.first, state.second))
          const mirror: Node = shared.yxmlToDomNode(shared.body)
          expect(mirror instanceof HTMLElement && mirror.innerHTML).toBe(markup(state.body))
          expect([shared.canUndo, shared.canRedo]).toEqual([!!undo.length, !!redo.length])
          expect(selection.anchorNode).toBe(text)
          expect(selection.focusNode).toBe(text)
          expect([selection.anchorOffset, selection.focusOffset]).toEqual([state.caret, state.caret])
        }
      }
      finally {
        clock.mockRestore()
        shared.destroy()
        selection.removeAllRanges()
        root.remove()
      }
    }), {...propertyOptions(35), examples: [[[{action: "body", caret: 2}, {action: "first", caret: 0}]]]})
  })
})
