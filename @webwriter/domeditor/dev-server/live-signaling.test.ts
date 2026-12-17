// @vitest-environment node
import {once} from "node:events"
import {afterEach, expect, it, vi} from "vitest"
import WebSocket, {WebSocketServer} from "ws"
import {installLiveSignaling} from "./live-signaling.mjs"
import {createLiveHostIdentity, LivePeerTransport, readTurnCredentials, type LivePeerOptions} from "../src/live-peer"
import {lookupInvitation, newJoinCode, openInvitation, sealInvitation} from "../src/live-invitation"

const server = {urls: ["turn:relay.test:3478?transport=udp", "turns:relay.test:5349?transport=tcp"],
  username: "temporary-classroom-user", credential: "short-lived-secret"}
const credentials = () => ({expiresAt: Date.now() + 3600000, iceServers: [server]})

it("only accepts unexpired TURN configurations and strips unrelated service fields", () => {
  const valid = credentials()
  expect(readTurnCredentials({...valid, accessToken: "private", iceServers: [{...server, token: "private"}]})).toEqual(valid)
  expect(readTurnCredentials({...valid, expiresAt: Date.now()})).toBeUndefined()
  expect(readTurnCredentials({...valid, iceServers: []})).toBeUndefined()
  for(const urls of [["https://example.test"], ["turn:user@relay.test"], ["turn:relay.test:65536"], ["turn:[xyz]"], []]) {
    expect(readTurnCredentials({...valid, iceServers: [{...server, urls}]})).toBeUndefined()
  }
  expect(readTurnCredentials({...valid, iceServers: [{...server, credential: ""}]})).toBeUndefined()
  expect(readTurnCredentials({...valid, iceServers: [{...server, credential: "x".repeat(48000)}]})).toBeUndefined()
})

let relay: WebSocketServer | undefined
const transports: LivePeerTransport[] = []
afterEach(async () => {
  transports.splice(0).reverse().forEach(transport => transport.destroy())
  vi.useRealTimers()
  vi.unstubAllGlobals()
  if(relay) {
    for(const socket of relay.clients) socket.terminate()
    await new Promise<void>(resolve => relay!.close(() => resolve()))
    relay = undefined
  }
})

// Use the real relay and encrypted signaling. Only the browser's RTC layer
// is replaced so both peers' configurations can be inspected before SDP.
async function room(getTurnCredentials?: LivePeerOptions["getTurnCredentials"], legacy = false) {
  const offers: RTCConfiguration[] = [], answers: RTCConfiguration[] = []
  const closed = vi.fn()
  vi.stubGlobal("RTCPeerConnection", class {
    localDescription?: RTCSessionDescriptionInit
    constructor(public configuration: RTCConfiguration) {}
    setConfiguration(value: RTCConfiguration) { this.configuration = value }
    createDataChannel() { return {close() {}} }
    createOffer() { offers.push(this.configuration); return {type: "offer"} }
    createAnswer() { answers.push(this.configuration); return {type: "answer"} }
    setLocalDescription(value: RTCSessionDescriptionInit) { this.localDescription = value }
    setRemoteDescription() {}
    close() { closed() }
  })
  const frames: string[] = [], learners: WebSocket[] = []
  let dropped = false
  vi.stubGlobal("WebSocket", class extends WebSocket {
    send(data: string) {
      if(legacy && !dropped && JSON.parse(data).type === "signal") { dropped = true; return }
      super.send(data)
    }
  })
  relay = new WebSocketServer({host: "127.0.0.1", port: 0})
  relay.on("connection", (socket, request) => {
    frames.push(request.url!)
    socket.on("message", data => {
      frames.push(data.toString())
      if(JSON.parse(data.toString()).type === "join") learners.push(socket)
    })
  })
  installLiveSignaling(relay)
  await once(relay, "listening")
  const address = relay.address()
  if(!address || typeof address === "string") throw Error("No signaling address")
  const signaling = "ws://127.0.0.1:" + address.port + "/live-signaling"
  const {publicKey: hostPublicKey, privateKey: hostPrivateKey, secret} = await createLiveHostIdentity()
  const link = {id: "test-classroom-session", hostPublicKey, secret}
  const code = newJoinCode()
  const invitation = await sealInvitation(code, link)
  const onStatus = vi.fn()
  const options = {room: link.id, signaling, onOpen: vi.fn(), onClose: vi.fn(), onMessage: vi.fn()}
  transports.push(new LivePeerTransport({...options, hostPublicKey, secret, role: "host", hostPrivateKey,
    invitation, getTurnCredentials, onStatus}))
  await vi.waitFor(() => expect(onStatus).toHaveBeenCalledWith(true))
  const join = (input = link) => transports.push(new LivePeerTransport({...options, role: "learner",
    hostPublicKey: input.hostPublicKey, secret: input.secret, onStatus: vi.fn()}))
  const lookup = () => openInvitation(code, id => lookupInvitation(new URL(signaling), id))
  return {join, lookup, link, frames, offers, answers, learners, closed, dropped: () => dropped}
}

it("configures both peers before SDP for code and link joins and refreshes on reconnect", async () => {
  const fresh = {...server, credential: "renewed-secret"}
  const get = vi.fn().mockResolvedValueOnce(credentials()).mockImplementation(async () => ({...credentials(), iceServers: [fresh]}))
  vi.useFakeTimers()
  const {join, lookup, link, offers, answers, frames, learners, closed} = await room(get)
  const fromCode = await lookup()
  expect(fromCode).toEqual(link)
  join()
  join(fromCode)
  await vi.waitFor(() => expect(answers).toHaveLength(2))
  expect(get).toHaveBeenCalledTimes(1)
  expect(offers).toEqual([{iceServers: [server]}, {iceServers: [server]}])
  expect(answers).toEqual(offers)
  vi.setSystemTime(Date.now() + 3600000)
  learners[0].close()
  await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(2))
  await vi.advanceTimersByTimeAsync(1500)
  await vi.waitFor(() => expect(answers).toHaveLength(3))
  expect(get).toHaveBeenCalledTimes(2)
  expect(offers[2]).toEqual({iceServers: [fresh]})
  expect(answers[2]).toEqual(offers[2])
  for(const secret of [server.credential, server.username, fresh.credential, link.secret, "relay.test"]) {
    expect(frames.join(" ")).not.toContain(secret)
  }
  for(const frame of frames.filter(value => value.startsWith("{")).map(value => JSON.parse(value))) {
    if(frame.type === "signal") expect(Object.keys(frame).sort()).toEqual(["data", "peer", "type"])
  }
})

it("does not fetch credentials for peers without the invitation secret", async () => {
  const get = vi.fn(credentials)
  const {join, link, closed} = await room(get)
  join({...link, secret: (await createLiveHostIdentity()).secret})
  await vi.waitFor(() => expect(closed).toHaveBeenCalled())
  expect(get).not.toHaveBeenCalled()
})

it("keeps direct ICE available on temporary service failure and retries for the next learner", async () => {
  const get = vi.fn().mockRejectedValueOnce(Error("offline")).mockResolvedValue(credentials())
  const {join, offers, answers} = await room(get)
  join()
  await vi.waitFor(() => expect(answers).toEqual([{iceServers: []}]))
  join()
  await vi.waitFor(() => expect(answers[1]).toEqual({iceServers: [server]}))
  expect(offers).toEqual(answers)
})

it("offers directly to legacy hosts that ignore the encrypted ICE request", async () => {
  const {join, offers, answers, dropped} = await room(undefined, true)
  vi.useFakeTimers()
  join()
  await vi.waitFor(() => expect(dropped()).toBe(true))
  expect(offers).toEqual([])
  await vi.advanceTimersByTimeAsync(4000)
  await vi.waitFor(() => expect(answers).toEqual([{iceServers: []}]))
  expect(offers).toEqual(answers)
})
