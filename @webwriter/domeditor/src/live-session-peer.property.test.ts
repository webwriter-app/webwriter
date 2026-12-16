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
