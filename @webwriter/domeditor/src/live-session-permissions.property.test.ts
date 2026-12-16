// @vitest-environment node
import {Buffer} from "node:buffer"
import fc from "fast-check"
import {describe, expect, it} from "vitest"
import * as Y from "yjs"
import type {LiveSessionStep} from "./live-session"
import {IncrementalPreviewRecorder} from "./live-session-incremental"
import {acceptLearnerUpdate, applyPreviewUpdate, validLiveSessionWidgetEvent} from "./live-session-permissions.js"
import {parseLiveSessionReplay, restoreReplayCheckpoint, serializeLiveSessionReplay} from "./live-session-replay"
import {propertyOptions} from "./property.test-utils"

const text = fc.string({unit: "binary", maxLength: 24})
const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64")
const identity = (id: string) => ({id, name: id, color: "#123", firstSeen: 1, lastSeen: 1, connected: true})
const documentStep = {learner: "ada", kind: "document" as const, id: "new", time: 2}

function session() {
  const host = new Y.Doc()
  host.clientID = 1
  host.getMap("live-session-meta").set("baseHTML", "<p>Lesson</p>")
  for(const id of ["ada", "lin"]) {
    host.getMap("live-session-learners").set(id, identity(id))
    host.getMap("live-session-states").set(id, {learner: id, time: 1, html: id})
  }
  host.getArray("live-session-steps").push([{id: "old", learner: "lin", time: 1, kind: "click"}])
  return host
}

function protectedState(doc: Y.Doc) {
  return {
    roots: [...doc.share.keys()],
    meta: doc.getMap("live-session-meta").toJSON(),
    learner: doc.getMap("live-session-learners").get("lin"),
    state: doc.getMap("live-session-states").get("lin"),
    steps: doc.getArray<LiveSessionStep>("live-session-steps").toArray().filter(step => step.learner !== "ada"),
  }
}

function checkStep(step: LiveSessionStep, allowed: boolean) {
  const peer = new Y.Doc(), host = session()
  peer.clientID = 2
  try {
    peer.getArray("live-session-steps").push([step])
    expect(acceptLearnerUpdate(host, Y.encodeStateAsUpdate(peer), "ada")).toBe(allowed)
    const replay = {format: "webwriter-live-replay" as const, startedAt: 1, endedAt: 3, baseHTML: "",
      learners: [identity("ada")], steps: [step], feedback: []}
    const read = () => parseLiveSessionReplay(serializeLiveSessionReplay(replay))
    if(allowed) expect(read()).toEqual(replay)
    else expect(read).toThrow()
  }
  finally { peer.destroy(); host.destroy() }
}

describe("learner updates", () => {
  it("accepts only the sender's writes, even in a batch with valid updates", () => {
    const edits = fc.array(fc.constantFrom("own", "step", "submit", "meta", "roster", "state", "activity", "erase", "root"),
      {minLength: 1, maxLength: 6})
    fc.assert(fc.property(edits, text, fc.boolean(), fc.boolean(), (actions, value, privateChannel, full) => {
      const peer = new Y.Doc(), host = session()
      peer.clientID = 2
      try {
        const before = Y.encodeStateAsUpdate(host), protectedBefore = protectedState(host)
        Y.applyUpdate(peer, before)
        const steps = peer.getArray("live-session-steps")
        for(const [index, action] of actions.entries()) {
          const step = {...documentStep, id: String(index)}
          switch(action) {
            case "own": peer.getMap("live-session-states").set("ada", {learner: "ada", time: 2, html: value}); break
            case "step": steps.push([{...step, html: value}]); break
            case "submit": steps.push([{...step, kind: "submission", answers: [["choice", value]]}]); break
            case "meta": peer.getMap("live-session-meta").set("baseHTML", value); break
            case "roster": peer.getMap("live-session-learners").set("lin", {...identity("lin"), name: value}); break
            case "state": peer.getMap("live-session-states").set("lin", {learner: "lin", time: 2, html: value}); break
            case "activity": steps.push([{...step, learner: "lin", html: value}]); break
            case "erase": if(steps.length) steps.delete(0, 1); break
            case "root": peer.getArray("live-session-feedback").push([value]); break
          }
        }
        const update = Y.encodeStateAsUpdate(peer, full ? undefined : Y.encodeStateVector(host))
        const allowed = actions.every(action => action === "own" || action === "step" || action === "submit" && privateChannel)
        expect(acceptLearnerUpdate(host, update, "ada", undefined, privateChannel)).toBe(allowed)
        expect(Y.encodeStateAsUpdate(host)).toEqual(before)
        if(allowed) {
          Y.applyUpdate(host, update)
          Y.applyUpdate(host, update)
          expect(host.getArray("live-session-steps").toArray()).toEqual(steps.toArray())
          expect(host.getMap("live-session-states").get("ada")).toEqual(peer.getMap("live-session-states").get("ada"))
        }
        expect(protectedState(host)).toEqual(protectedBefore)
      }
      finally { peer.destroy(); host.destroy() }
    }), propertyOptions(80))
  })

  it("never mutates protected data while decoding arbitrary bytes or truncated transactions", () => {
    // Keep length prefixes small even when decoding noise as Yjs varints.
    const noise = fc.oneof(fc.uint8Array({maxLength: 3}), fc.uint8Array({max: 127, maxLength: 48}))
    fc.assert(fc.property(noise, fc.nat(), (bytes, cut) => {
      const host = session(), playback = new Y.Doc()
      try {
        const before = Y.encodeStateAsUpdate(host), protectedBefore = protectedState(host)
        const truncated = before.slice(0, cut % before.length)
        expect(acceptLearnerUpdate(host, truncated, "ada")).toBe(false)
        expect(() => applyPreviewUpdate(playback, encode(truncated))).toThrow()
        const accepted = acceptLearnerUpdate(host, bytes, "ada")
        expect(Y.encodeStateAsUpdate(host)).toEqual(before)
        // A random update can be a valid no-op.
        if(accepted) Y.applyUpdate(host, bytes)
        expect(protectedState(host)).toEqual(protectedBefore)
        expect(host.store.pendingDs).toBeNull()
        expect(host.store.pendingStructs).toBeNull()
        const htmlCheckpoint = encode(bytes)
        let valid = true
        try { applyPreviewUpdate(playback, htmlCheckpoint) }
        catch { valid = false }
        expect([...playback.share.keys()].every(key => key === "preview")).toBe(true)
        checkStep({...documentStep, htmlCheckpoint}, valid)
      }
      finally { host.destroy(); playback.destroy() }
    }), propertyOptions(100))
  })

  it("rejects foreign shared types before changing a playback document", () => {
    const root = fc.oneof(fc.constantFrom("live-session-meta", "live-session-states", "live-session-steps"), text.map(s => "other-" + s))
    fc.assert(fc.property(root, fc.constantFrom("array", "map", "text", "embed"), text, (name, kind, value) => {
      const playback = new Y.Doc(), peer = new Y.Doc()
      playback.clientID = 1
      peer.clientID = 2
      try {
        playback.getText("preview").insert(0, "Original")
        const before = Y.encodeStateAsUpdate(playback)
        const preview = peer.getText("preview")
        preview.insert(0, "Changed")
        if(kind === "array") peer.getArray(name).push([value])
        if(kind === "map") peer.getMap(name).set("value", value)
        if(kind === "text") peer.getText(name).insert(0, "x" + value)
        if(kind === "embed") preview.insertEmbed(0, new Y.Map())
        const htmlCheckpoint = encode(Y.encodeStateAsUpdate(peer))
        expect(() => applyPreviewUpdate(playback, htmlCheckpoint)).toThrow()
        expect([...playback.share.keys()]).toEqual(["preview"])
        expect(Y.encodeStateAsUpdate(playback)).toEqual(before)
        checkStep({...documentStep, htmlCheckpoint}, false)
        const states = [{learner: "ada", time: 1, html: preview.toString()}]
        expect(() => restoreReplayCheckpoint({states, documents: {ada: htmlCheckpoint}})).toThrow()
      }
      finally { playback.destroy(); peer.destroy() }
    }), propertyOptions(40))
  })

  it("reconstructs plain preview text across repeated updates and new checkpoints", () => {
    fc.assert(fc.property(text, fc.array(fc.tuple(text, fc.boolean()), {minLength: 1, maxLength: 8}), (start, changes) => {
      const recorder = new IncrementalPreviewRecorder(start)
      let playback = new Y.Doc()
      try {
        expect(applyPreviewUpdate(playback, encode(recorder.checkpoint()))).toBe(start)
        for(const [html, restart] of changes) {
          const delta = recorder.capture(html)
          if(restart) { playback.destroy(); playback = new Y.Doc() }
          const update = encode(restart || !delta ? recorder.checkpoint() : delta)
          expect(applyPreviewUpdate(playback, update)).toBe(html)
          expect(applyPreviewUpdate(playback, update)).toBe(html)
          expect([...playback.share.keys()]).toEqual(["preview"])
        }
        checkStep({...documentStep, htmlCheckpoint: encode(recorder.checkpoint())}, true)
      }
      finally { recorder.destroy(); playback.destroy() }
    }), propertyOptions(40))
  })

  it("applies the same widget analytics policy at the peer and replay boundaries", () => {
    // Generate JSON wire values so e.g. -0 has the same representation after replay.
    const payload = fc.json({maxDepth: 2}).map(source => JSON.parse(source) as unknown)
    const invalidField = fc.constantFrom("profile", "verb", "tag", "path", "extension", "bytes")
    fc.assert(fc.property(text, fc.array(fc.nat(), {maxLength: 10}), payload, invalidField, (label, path, extra, field) => {
      const event = {profile: "urn:example:lesson", verb: {id: "https://example.org/used", display: {en: label}},
        widget: {tag: "demo-quiz", path}, resultExtensions: {"urn:example:score": extra}}
      const step = {...documentStep, kind: "widget" as const, analytics: event}
      expect(validLiveSessionWidgetEvent(event)).toBe(true)
      checkStep(step, true)
      const invalid = {
        profile: {profile: " " + label}, verb: {verb: {...event.verb, unknown: extra}},
        tag: {widget: {...event.widget, tag: "!" + label}}, path: {widget: {...event.widget, path: [...path, -1]}},
        extension: {contextExtensions: {"bad key": extra}}, bytes: {resultExtensions: {"urn:example:label": "🎓".repeat(4096)}},
      }[field]
      const analytics = {...event, ...invalid}
      expect(validLiveSessionWidgetEvent(analytics)).toBe(false)
      checkStep({...step, analytics}, false)
    }), propertyOptions(40))
  })
})
