// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it} from "vitest"
import * as Y from "yjs"
import {SharedDOMDoc} from "./domdoc"
import {propertyOptions} from "./property.test-utils"

function join(clientID: number) {
  const owner = document.implementation.createHTMLDocument("")
  owner.head.innerHTML = `<title>Title ${clientID}</title>`
  owner.body.innerHTML = `<p>Body ${clientID}</p>`
  owner.documentElement.lang = `x-${clientID}`
  owner.documentElement.id = `doc-${clientID}`
  owner.documentElement.setAttribute("data-local", String(clientID))
  const ydoc = new Y.Doc()
  ydoc.clientID = clientID
  return new SharedDOMDoc("ws://localhost:1234", "election", [], ["◆"], {ydoc, root: owner.body, connect: false})
}

function content(peer: SharedDOMDoc) {
  const {head, body, documentElement: html} = peer.root.ownerDocument
  return {head: head.innerHTML, body: body.innerHTML, lang: html.lang, id: html.id, local: html.getAttribute("data-local")}
}

const flags = ["initialized", "head-initialized", "language-initialized", "root-attributes-initialized"]
const sync = (peer: SharedDOMDoc, ok = true) => peer.provider!.emit("sync", [ok])
const send = (from: SharedDOMDoc, to: SharedDOMDoc) => Y.applyUpdate(to.doc, Y.encodeStateAsUpdate(from.doc), "room-sync")

it("elects one complete mirror or preserves the room, including partial and explicitly empty legacy scopes", () => {
  const schedule = fc.record({
    existing: fc.subarray(["body", "head", "lang", "attributes"]),
    marked: fc.subarray(flags),
    concurrent: fc.boolean(),
    reverse: fc.boolean(),
    retries: fc.array(fc.tuple(fc.boolean(), fc.boolean()), {maxLength: 6}),
  })
  fc.assert(fc.property(schedule, ({existing, marked, concurrent, reverse, retries}) => {
    const room = new Y.Doc()
    room.clientID = 3
    const a = join(reverse ? 2 : 1), b = join(reverse ? 1 : 2)
    try {
      for(const key of marked) room.getMap("domeditor").set(key, true)
      if(existing.includes("body")) room.getXmlElement("body").push([new Y.XmlElement("article")])
      if(existing.includes("head")) room.getXmlElement("document-head").push([new Y.XmlElement("meta")])
      if(existing.includes("lang")) room.getMap("head").set("language", "de")
      if(existing.includes("attributes")) room.getXmlElement("document-attributes").setAttribute("id", "original")

      const legacy = existing.length + marked.length > 0
      const elected = content(concurrent && !reverse ? b : a)
      for(const peer of [a, b]) {
        sync(peer, false)
        expect(peer.doc.getMap("domeditor").size).toBe(0)
        Y.applyUpdate(peer.doc, Y.encodeStateAsUpdate(room), "room-sync")
      }
      sync(a)
      if(!concurrent) send(a, b)
      sync(b)
      for(const [left, ok] of retries) {
        send(left ? a : b, left ? b : a)
        sync(left ? b : a, ok)
      }
      send(b, a)
      send(a, b)
      expect(content(a)).toEqual(content(b))
      for(const peer of [a, b]) {
        const metadata = peer.doc.getMap("domeditor")
        expect(metadata.has("document")).toBe(!legacy)
        for(const key of flags) expect(metadata.get(key)).toBe(true)
        if(legacy) {
          expect(content(peer)).toEqual({
            head: existing.includes("head") ? "<meta>" : "",
            body: existing.includes("body") ? "<article></article>" : "",
            lang: existing.includes("lang") ? "de" : "",
            id: existing.includes("attributes") ? "original" : expect.any(String),
            local: null,
          })
          expect(content(peer).id).toBeTruthy()
        }
        else expect(content(peer)).toEqual(elected)
        const state = Y.encodeStateAsUpdate(peer.doc)
        sync(peer, false)
        sync(peer)
        expect(Y.encodeStateAsUpdate(peer.doc)).toEqual(state)
      }
    }
    finally { a.destroy(); b.destroy(); room.destroy() }
  }), {...propertyOptions(60), examples: [
    [{existing: [], marked: [], concurrent: true, reverse: false, retries: []}],
    [{existing: [], marked: [], concurrent: false, reverse: false, retries: []}],
    [{existing: [], marked: ["initialized"], concurrent: true, reverse: false, retries: []}],
    [{existing: ["body"], marked: [], concurrent: true, reverse: true, retries: []}],
    [{existing: ["head"], marked: [], concurrent: false, reverse: false, retries: []}],
  ]})
})

it("keeps a review private when a competing initial mirror wins during review", () => {
  const a = join(1), b = join(2)
  try {
    expect(() => a.beginDOMPreview()).toThrow("before initial document sync")
    sync(a)
    sync(b)
    const preview = a.beginDOMPreview()
    a.root.replaceChildren("Private review")
    a.flushDOMChanges()
    send(b, a)
    expect(a.root.textContent).toBe("Private review")
    expect(preview.accept("obsolete")).toBe(false)
    expect(preview.active).toBe(false)
    expect(a.hasCapturedChange("obsolete")).toBe(false)
    expect(content(a)).toEqual(content(b))
    send(a, b)
    expect(b.root.textContent).toBe("Body 2")
  }
  finally { a.destroy(); b.destroy() }
})
