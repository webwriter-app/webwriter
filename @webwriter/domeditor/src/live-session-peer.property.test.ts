// @vitest-environment node
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import {createLiveHostIdentity, type LivePeerTransport} from "./live-peer"
import {LiveSession, type LiveSessionStep} from "./live-session"
import {propertyOptions} from "./property.test-utils"

// Replace only the channel. Both ends still run LiveSession's open, hello,
// update, authorization and close handlers, including the real Yjs codec.
type Endpoint = ConstructorParameters<typeof LivePeerTransport>[0]
const endpoints = new Map<string, Endpoint>()
const duplicate = new Set<string>()
vi.mock("./live-peer", async importOriginal => ({
  ...await importOriginal<typeof import("./live-peer")>(),
  LivePeerTransport: class {
    readonly id: string
    constructor(options: Endpoint) {
      this.id = options.learnerKeyId ?? "host"
      endpoints.set(this.id, options)
    }
    send(to: string, message: unknown) {
      const target = endpoints.get(to)!
      target.onMessage(this.id, message)
      if(duplicate.has(this.id)) target.onMessage(this.id, message)
      return true
    }
    disconnect() { throw new Error("Unexpected rejection of a returning learner") }
    destroy() { endpoints.delete(this.id) }
  },
}))

it("returns a checkpoint only to the authenticated participant and rebuilds the room from reconnecting learners", async () => {
  const keys = await createLiveHostIdentity()
  const options = {id: "recover", serverUrl: "wss://example.test", peer: {hostPublicKey: keys.publicKey, secret: keys.secret}}
  const start = () => new LiveSession({...options, role: "host", documentKey: "a", baseHTML: "First",
    peer: {...options.peer, hostPrivateKey: keys.privateKey}})
  const join = (id: string, key = id) => {
    const learner = new LiveSession({...options, role: "learner", learner: {id, name: id, color: "#123"}})
    endpoints.get("host")!.onOpen(id, key)
    endpoints.get(id)!.onOpen("host", keys.publicKey)
    return learner
  }
  const close = (id: string) => {
    endpoints.get(id)!.onClose("host")
    endpoints.get("host")!.onClose(id)
  }
  let host = start()
  let ada = join("ada")
  const lin = join("lin")
  try {
    ada.backupLearner("a", "ciphertext")
    expect(lin.learnerCheckpoint).toBeUndefined()
    expect(host.learnerCheckpoint).toBeUndefined()
    expect(host.steps).toEqual([])
    close("ada")
    ada.destroy()
    const impostor = new LiveSession({...options, role: "learner", learner: {id: "ada", name: "Ada", color: "#123"}})
    endpoints.get("host")!.onOpen("ada", "wrong key")
    expect(() => endpoints.get("ada")!.onOpen("host", keys.publicKey)).toThrow("rejection")
    expect(impostor.learnerCheckpoint).toBeUndefined()
    close("ada")
    impostor.destroy()
    ada = join("ada")
    expect(ada.learnerCheckpoint).toBe("ciphertext")
    host.switchDocument({key: "b", baseHTML: "Second"})
    expect(ada.learnerCheckpoint).toBeUndefined()
    ada.backupLearner("b", "second")
    const step = ada.publish({kind: "click"})
    close("lin")
    close("ada")
    host.destroy()
    host = start()
    host.switchDocument({key: "b", baseHTML: "Second"})
    endpoints.get("host")!.onOpen("ada", "ada")
    endpoints.get("ada")!.onOpen("host", keys.publicKey)
    expect(host.steps).toEqual([step])
    close("ada")
    ada.destroy()
    ada = join("ada")
    expect(ada.learnerCheckpoint).toBe("second")
    host.stop()
    expect(ada.learnerCheckpoint).toBeUndefined()
  }
  finally { host.destroy(); ada.destroy(); lin.destroy() }
})

it("keeps a single peer room while switching documents, pausing and reconnecting", async () => {
  const keys = await createLiveHostIdentity()
  const options = {id: "multi", serverUrl: "wss://example.test", peer: {hostPublicKey: keys.publicKey, secret: keys.secret}}
  const host = new LiveSession({...options, role: "host", documentKey: "a", baseHTML: "First",
    peer: {...options.peer, hostPrivateKey: keys.privateKey}})
  const learner = new LiveSession({...options, role: "learner", learner: {id: "ada", name: "Ada", color: "#123"}})
  const connect = () => {
    endpoints.get("host")!.onOpen("ada", "ada")
    endpoints.get("ada")!.onOpen("host", keys.publicKey)
  }
  try {
    connect()
    expect(learner.documentKey).toBe("a")
    const a = learner.publish({kind: "document", html: "Ada's first answer"})
    expect(host.steps).toEqual([a])
    await Promise.resolve()
    const changed = vi.fn()
    host.onChange(changed)
    const validate = vi.fn(() => true)
    host.switchDocument({key: "b", baseHTML: "Second", validateDocument: validate})
    await Promise.resolve()
    expect(changed).toHaveBeenLastCalledWith(host, {documentChanged: true, stepDeltas: [{index: 0, deleteCount: 1, steps: []}]})
    expect(learner.baseHTML).toBe("Second")
    expect(host.states).toEqual([])
    expect(learner.restoredState).toBeUndefined()
    const b = learner.publish({kind: "document", html: "Second answer"})
    expect(validate).toHaveBeenCalledWith(undefined, "Second answer")
    expect(host.steps).toEqual([b])
    host.setPaused(true)
    expect(learner.paused).toBe(true)
    expect(() => learner.publish({kind: "click"})).toThrow("paused")
    expect(() => learner.setPaused(false)).toThrow()
    expect(() => learner.switchDocument({key: "c", baseHTML: "Untrusted"})).toThrow()
    host.setPaused(false)
    endpoints.get("ada")!.onClose("host")
    endpoints.get("host")!.onClose("ada")
    const offline = learner.publish({kind: "click"})
    host.switchDocument({key: "a", baseHTML: "First"})
    connect()
    expect(learner.restoredState?.html).toBe("Ada's first answer")
    expect(host.steps).toEqual([a])
    expect(host.learners).toMatchObject([{id: "ada", connected: true}])
    host.switchDocument({key: "b", baseHTML: "Second", validateDocument: validate})
    expect(host.steps).toEqual([b, offline])
    expect(learner.restoredState?.html).toBe("Second answer")
    const next = learner.publish({kind: "document", html: "Second answer edited"})
    expect(host.steps).toEqual([b, offline, next])
    expect(validate).toHaveBeenCalledWith("Second answer", "Second answer edited")
  }
  finally { host.destroy(); learner.destroy() }
})

it("delivers each offline submission once across peer reconnects and duplicate messages", async () => {
  const keys = await createLiveHostIdentity()
  const options = {
    id: "reconnect", serverUrl: "wss://example.test",
    peer: {hostPublicKey: keys.publicKey, secret: keys.secret},
  }
  const action = fc.record({
    id: fc.constantFrom("ada" as const, "lin" as const),
    network: fc.constantFrom("online", "offline", "retry"),
    answer: fc.string({unit: "binary", maxLength: 24}),
  })
  fc.assert(fc.property(fc.array(action, {minLength: 1, maxLength: 16}), actions => {
    const host = new LiveSession({...options, role: "host", peer: {...options.peer, hostPrivateKey: keys.privateKey}})
    const learner = (id: string) => new LiveSession({...options, role: "learner", learner: {id, name: id, color: "#123"}})
    const peers = {ada: learner("ada"), lin: learner("lin")}
    const online = new Set<string>()
    const submitted: LiveSessionStep[] = []
    const delivered = new Set<string>()
    const connect = (id: string) => {
      if(online.has(id)) return
      endpoints.get("host")!.onOpen(id, id)
      endpoints.get(id)!.onOpen("host", keys.publicKey)
      for(const step of submitted) if(step.learner === id) delivered.add(step.id)
      online.add(id)
    }
    const check = () => {
      expect(host.steps).toHaveLength(delivered.size)
      expect(host.steps).toEqual(expect.arrayContaining(submitted.filter(step => delivered.has(step.id))))
    }
    try {
      for(const {id, network, answer} of actions) {
        if(network === "offline") {
          if(online.delete(id)) {
            endpoints.get(id)!.onClose("host")
            endpoints.get("host")!.onClose(id)
          }
        }
        else connect(id)
        if(network === "retry") duplicate.add(id)
        const step = peers[id].publish({kind: "submission", answers: [["choice", answer]]})
        duplicate.delete(id)
        submitted.push({id: step.id, time: step.time, kind: "submission", learner: id, answers: [["choice", answer]]})
        if(online.has(id)) delivered.add(step.id)
        check()
      }
      connect("ada")
      connect("lin")
      check()
      expect(host.steps).toHaveLength(actions.length)
    }
    finally {
      duplicate.clear()
      host.destroy()
      peers.ada.destroy()
      peers.lin.destroy()
    }
  }), propertyOptions(40))
})

it("binds game intents to the authenticated peer and projects only the player's own inbox", async () => {
  const keys = await createLiveHostIdentity()
  const options = {id: "game", serverUrl: "wss://example.test", peer: {hostPublicKey: keys.publicKey, secret: keys.secret}}
  const host = new LiveSession({...options, role: "host", documentKey: "a", baseHTML: "First",
    peer: {...options.peer, hostPrivateKey: keys.privateKey}})
  const join = (id: string) => {
    const learner = new LiveSession({...options, role: "learner", learner: {id, name: id, color: "#123"}})
    endpoints.get("host")!.onOpen(id, id)
    endpoints.get(id)!.onStatus(true)
    endpoints.get(id)!.onOpen("host", keys.publicKey)
    return learner
  }
  const referee = vi.fn(({state, participantId, action}) => {
    if(!state) return {board: {turn: "ada"}, inboxes: {ada: "ace", lin: "jack"}, secret: "deck"}
    if(state.board.turn !== participantId || action !== "play") return
    return {...state, board: {turn: "lin"}}
  })
  const setup = () => host.configureGames([{widget: "cards", tag: "x-cards", players: 2}], referee)
  setup()
  let ada = join("ada")
  const lin = join("lin")
  try {
    await Promise.resolve()
    const first = ada.gameView("cards")!
    expect(first).toEqual({widget: "cards", game: expect.any(String), revision: 1,
      members: ["ada", "lin"], participantId: "ada", board: {turn: "ada"}, inbox: "ace"})
    expect(lin.gameView("cards")).toEqual({...first, participantId: "lin", inbox: "jack"})
    const forged = {type: "game-action", documentKey: "a", request: {...first, action: "play", board: "cheat"}}
    endpoints.get("host")!.onMessage("lin", forged)
    await Promise.resolve()
    expect(referee).toHaveBeenLastCalledWith(expect.objectContaining({participantId: "lin", state: expect.objectContaining({board: {turn: "ada"}})}))
    expect(ada.gameView("cards")).toEqual(first)
    endpoints.get("host")!.onMessage("lin", {type: "game-view", view: first})
    expect(ada.sendGameAction("cards", "play")).toBe(true)
    await Promise.resolve()
    expect(lin.gameView("cards")).toMatchObject({revision: 2, board: {turn: "lin"}})
    endpoints.get("host")!.onMessage("ada", forged)
    host.setPaused(true)
    endpoints.get("host")!.onMessage("lin", {...forged, request: {...lin.gameView("cards"), action: "play"}})
    expect(referee).toHaveBeenCalledTimes(3)
    host.setPaused(false)
    expect(host.steps).toEqual([])
    expect(host.states).toEqual([])
    endpoints.get("host")!.onClose("ada")
    ada.destroy()
    ada = join("ada")
    expect(ada.gameView("cards")).toMatchObject({inbox: "ace", revision: 2})
    host.switchDocument({key: "b", baseHTML: "Second"})
    expect(ada.gameView("cards")).toBeUndefined()
    endpoints.get("host")!.onMessage("ada", forged)
    host.switchDocument({key: "a", baseHTML: "First"})
    setup()
    expect(ada.gameView("cards")).toMatchObject({game: first.game, inbox: "ace", revision: 2})
    expect(referee).toHaveBeenCalledTimes(3)
  }
  finally { host.destroy(); ada.destroy(); lin.destroy() }
})
