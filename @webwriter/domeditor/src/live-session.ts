import * as Y from "yjs"
import {LiveGameHost, gameJSON, type LiveGame, type Referee} from "./live-game"
import type {GameView} from "../../widget/index"
import {Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates} from "y-protocols/awareness"
import {WebsocketProvider} from "y-websocket"
import {acceptLearnerUpdate, encodeLiveSessionFeedback, liveDocumentRoots, liveSessionFeedbackMessage, readLiveSessionFeedback} from "./live-session-permissions.js"
import {isCssColor} from "./css-color"
import {LivePeerTransport, encodeLiveBytes, decodeLiveBytes, type LivePeerOptions} from "./live-peer"
import {learnerStateAfterStep} from "./live-session-incremental"
import {stripLiveSolutionHTML} from "./live-session-solutions"
import {advanceCheckpoint} from "./live-session-replay"
import type {IImportMap} from "@jspm/import-map"
import type {WebWriterPackage} from "./packages"
import type {WidgetDataSnapshot} from "./widget-aggregate"

export type LiveSessionRole = "host" | "learner"
export type LiveSessionStepKind = "document" | "cursor" | "pointer" | "click" | "scroll" | "widget" | "submission"
export type LiveSessionAnswers = [name: string, value: string][]

export type LiveSessionLearner = {
  id: string
  name: string
  color: string
  firstSeen: number
  lastSeen: number
  connected: boolean
}

export type LiveSessionFeedback = {
  id: string
  participant: string
  text: string
  time: number
}

export type LiveSessionPoint = {x: number, y: number}
export type LiveSessionClick = LiveSessionPoint & {button?: number}
export type LiveSessionScroll = {top: number, left?: number, height?: number, viewport?: number}
export type LiveSessionRegion = {
  id?: string
  path?: number[]
  x: number
  y: number
  width: number
  height: number
}

export type LiveSessionWidgetState = {
  id?: string
  path?: number[]
  html?: string
  state?: unknown
  data?: WidgetDataSnapshot
}

/** An explicitly emitted package event; ordinary widget changes carry no semantics. */
export type LiveSessionWidgetEvent = {
  profile: string
  verb: {id: string, display?: Record<string, string>}
  contextExtensions?: Record<string, unknown>
  resultExtensions?: Record<string, unknown>
  widget: {tag: string, path: number[]}
}

export type LiveSessionStep = {
  id: string
  time: number
  learner?: string
  kind: LiveSessionStepKind
  cursor?: LiveSessionPoint
  pointer?: LiveSessionPoint
  click?: LiveSessionClick
  scroll?: LiveSessionScroll
  regions?: LiveSessionRegion[]
  html?: string
  htmlCheckpoint?: string
  htmlUpdate?: string
  widgets?: LiveSessionWidgetState[]
  analytics?: LiveSessionWidgetEvent
  /** Earlier clients sent answers separately. Readers now record submission on widgets. */
  answers?: LiveSessionAnswers
}

export type LiveSessionStepInput = Omit<LiveSessionStep, "id" | "time" | "learner"> & {learner?: string}

export type LiveSessionLearnerState = {
  learner: string
  time: number
  html?: string
  cursor?: LiveSessionPoint
  pointer?: LiveSessionPoint
  click?: LiveSessionClick
  clickStep?: string
  scroll?: LiveSessionScroll
  regions?: LiveSessionRegion[]
  widgets?: LiveSessionWidgetState[]
}

export type LiveSessionStatus = "connecting" | "connected" | "stopped"
export type LiveSessionStepDelta = {
  index: number
  deleteCount: number
  steps: LiveSessionStep[]
}
export type LiveSessionChange = {stepDeltas: LiveSessionStepDelta[], documentChanged?: boolean}
export type LiveSessionChangeListener = (session: LiveSession, change: LiveSessionChange) => void

export type LiveSessionPreviewDependencies = {packages: WebWriterPackage[], importMap: IImportMap | null}

type LiveSessionOptions = {
  id: string
  role: LiveSessionRole
  baseHTML?: string
  documentKey?: string
  previewDependencies?: LiveSessionPreviewDependencies
  /** WebSocket endpoint for signaling, or for explicit legacy server sessions. */
  serverUrl?: string
  /** Capability shared only through the host's learner link. */
  token?: string
  /** Reuse the HTTP publisher's host capability even when storage is unavailable. */
  hostKey?: string
  learner?: Pick<LiveSessionLearner, "id" | "name" | "color">
  validateDocument?: (before: string | undefined, after: string) => boolean
  peer?: LivePeerOptions
}

type AwarenessState = {
  liveSession?: {
    role: LiveSessionRole
    learner?: Pick<LiveSessionLearner, "id" | "name" | "color">
  }
}

const META = "live-session-meta"
const LEARNERS = "live-session-learners"
const isDocumentKey = (key: unknown): key is string => typeof key === "string" && key.length > 0 && key.length <= 512
const transportSessions = new Map<string, Set<LiveSession>>()
const sessionIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/
const learnerIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

const isLearnerIdentity = (value: unknown): value is Pick<LiveSessionLearner, "id" | "name" | "color"> => {
  if(!value || typeof value !== "object") return false
  const learner = value as Partial<LiveSessionLearner>
  return typeof learner.id === "string" && learnerIdPattern.test(learner.id)
    && typeof learner.name === "string" && learner.name.length <= 200
    && isCssColor(learner.color)
}

const clone = <T>(value: T): T => {
  if(value === undefined || value === null) return value
  return JSON.parse(JSON.stringify(value)) as T
}

const identifier = (prefix: string) => globalThis.crypto?.randomUUID?.()
  ?? `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

/** Keep a learner's identity stable across reloads of the same session. */
export function liveSessionLearnerIdentity(sessionId: string, name = "", remember = true) {
  const storageKey = `webwriter_live_session_learner_${sessionId}`
  try {
    const saved = remember && JSON.parse(globalThis.sessionStorage?.getItem(storageKey) ?? "null") as unknown
    if(isLearnerIdentity(saved)) return {...saved, name: name || saved.name}
  }
  catch { /* Identity storage can be unavailable on document origins. */ }
  const id = identifier("learner")
  const colors = ["#e11d48", "#db2777", "#9333ea", "#4f46e5", "#2563eb", "#0284c7",
    "#0891b2", "#0d9488", "#059669", "#65a30d", "#ca8a04", "#ea580c"]
  const hash = Array.from(id).reduce((hash, character) => (Math.imul(hash, 31) + character.codePointAt(0)!) | 0, 0)
  const suffix = id.replaceAll(/[^a-zA-Z0-9]/g, "").slice(-4).toLocaleUpperCase()
  const learner = {id, name: name || `Learner ${suffix || "?"}`, color: colors[Math.abs(hash) % colors.length]}
  try { if(remember) globalThis.sessionStorage?.setItem(storageKey, JSON.stringify(learner)) }
  catch { /* The identity remains valid for this connection. */ }
  return learner
}

const connectionKey = (id: string, role: string, token: string, learner = "") => {
  const storageKey = `webwriter-live-connection:${id}:${role}:${token}:${learner}`
  let key: string | null = null
  try { key = globalThis.sessionStorage?.getItem(storageKey) ?? null }
  catch { /* Storage can be unavailable in opaque origins. */ }
  if(!key || !/^[A-Za-z0-9_-]{24,256}$/.test(key)) {
    key = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, "0")).join("")
    try { globalThis.sessionStorage?.setItem(storageKey, key) }
    catch { /* The key remains valid for this connection and its reconnects. */ }
  }
  return key
}

export const liveSessionHostKey = (id: string, token: string) => connectionKey(id, "host", token)

/**
 * Durable session timeline and learner registry. The Y.Doc owned here is a
 * session log, not a second representation of the authored editor DOM.
 * Peer sessions use the server only for signaling. Without `serverUrl`,
 * instances coordinate only in the same JavaScript realm.
 */
export class LiveSession {
  readonly id: string
  readonly role: LiveSessionRole
  readonly doc: Y.Doc
  readonly awareness: Awareness

  readonly #meta: Y.Map<unknown>
  readonly #learnerMap: Y.Map<LiveSessionLearner>
  #stepArray: Y.Array<LiveSessionStep>
  #stateMap: Y.Map<LiveSessionLearnerState>
  #documentKey?: string
  #paused = false
  #documentChanged = false
  #lastStepCount = 0
  // Separate client clocks let the learner resend only the active document
  // after a disconnect. The host journals all documents in its one room log.
  readonly #learnerDocuments = new Map<string, Y.Doc>()
  readonly #feedbackMessages = new Map<string, LiveSessionFeedback>()
  readonly #transportOrigin = {}
  readonly #listeners = new Set<LiveSessionChangeListener>()
  readonly #clientLearners = new Map<number, string>()
  readonly #provider?: WebsocketProvider
  readonly #peer?: LivePeerTransport
  readonly #peerLearners = new Map<string, string>()
  readonly #peerKeys = new Map<string, string>()
  readonly #learnerKeys = new Map<string, string>()
  // Only encrypted checkpoints travel over the authenticated peer channel.
  // They never enter the room's Yjs timeline, recovery journal or exports.
  readonly #checkpoints = new Map<string, Map<string, string>>()
  readonly #issuedDocuments = new Set<string>()
  #games?: LiveGameHost
  readonly #gameViews = new Map<string, GameView>()
  readonly #gameListeners = new Set<(view: GameView) => void>()
  #peerConnection?: string
  #peerBaseHTML?: string
  #peerDependencies?: LiveSessionPreviewDependencies
  readonly #learner?: Pick<LiveSessionLearner, "id" | "name" | "color">
  readonly #token?: string
  #validateDocument?: LiveSessionOptions["validateDocument"]
  readonly #pendingStepDeltas: LiveSessionStepDelta[] = []
  #status: LiveSessionStatus
  #destroyed = false
  #notifyQueued = false

  constructor(options: LiveSessionOptions) {
    if(!sessionIdPattern.test(options.id)) throw new TypeError("A live session needs a safe id")
    this.id = options.id
    this.role = options.role
    if(options.documentKey !== undefined && (!isDocumentKey(options.documentKey) || this.role !== "host" || options.serverUrl && !options.peer)) {
      throw new TypeError("Only a local or peer host can select a live document")
    }
    if(options.token !== undefined && !/^[A-Za-z0-9_-]{24,256}$/.test(options.token)) {
      throw new TypeError("A live session token is invalid")
    }
    if(options.serverUrl && !options.token && !options.peer) {
      throw new TypeError("A server-backed live session requires a bearer token")
    }
    if(options.hostKey !== undefined && !/^[A-Za-z0-9_-]{24,256}$/.test(options.hostKey)) {
      throw new TypeError("A live session host key is invalid")
    }
    if(options.peer && (!options.serverUrl || !/^[A-Za-z0-9_-]{87}$/.test(options.peer.hostPublicKey)
      || !/^[A-Za-z0-9_-]{32}$/.test(options.peer.secret) || this.role === "host" && !options.peer.hostPrivateKey)) {
      throw new TypeError("Invalid peer host identity")
    }
    const baseHTML = this.role === "host" && (!options.serverUrl || options.peer) && options.baseHTML !== undefined
      ? stripLiveSolutionHTML(options.baseHTML) : undefined
    this.#token = options.token
    this.#validateDocument = options.validateDocument
    this.#status = options.serverUrl ? "connecting" : "connected"
    this.doc = new Y.Doc()
    this.awareness = new Awareness(this.doc as any)
    this.#meta = this.doc.getMap(META)
    this.#learnerMap = this.doc.getMap(LEARNERS)
    if(options.documentKey) this.#meta.set("documentKey", options.documentKey)
    this.#bindDocument(options.documentKey)

    if(baseHTML !== undefined && this.#meta.get("baseHTML") === undefined) {
      this.#meta.set("baseHTML", baseHTML)
    }
    if((!options.serverUrl || options.peer) && this.role === "host" && options.previewDependencies !== undefined) {
      this.#meta.set("previewDependencies", clone(options.previewDependencies))
    }
    if(this.role === "host" && this.#meta.get("status") === undefined) {
      this.#meta.set("status", "connected")
    }

    if(this.role === "learner") {
      const learner = options.learner ?? {
        id: identifier("learner"),
        name: "Learner",
        color: "#2563eb",
      }
      if(!isLearnerIdentity(learner)) throw new TypeError("A learner identity is invalid")
      this.#learner = {id: learner.id, name: learner.name, color: learner.color}
      this.#upsertLearner(this.#learner, true)
      this.awareness.setLocalStateField("liveSession", {role: this.role, learner: this.#learner})
    }
    else this.awareness.setLocalStateField("liveSession", {role: this.role})

    this.doc.on("update", this.#handleUpdate)
    this.#learnerMap.observe(this.#handleCollectionChange)
    this.#meta.observe(this.#handleCollectionChange)
    this.awareness.on("change", this.#handleAwarenessChange)

    if(options.serverUrl && options.peer) {
      this.#peer = new LivePeerTransport({
        room: this.id, signaling: options.serverUrl, role: this.role, ...options.peer,
        learnerKeyId: this.#learner?.id,
        onStatus: connected => { if(!this.#destroyed && this.#status !== "stopped") { this.#status = connected ? "connected" : "connecting"; this.#notify() } },
        onOpen: (peer, key) => {
          this.#peerKeys.set(peer, key)
          if(this.role === "learner") this.#peerConnection = peer
          if(this.role === "learner") this.#peer?.send(peer, {type: "hello", learner: this.#learner, documentKey: this.documentKey,
            update: encodeLiveBytes(Y.encodeStateAsUpdate(this.#activeLog))})
        },
        onMessage: (peer, message) => this.#receivePeerMessage(peer, message),
        onClose: peer => {
          this.#peerKeys.delete(peer)
          if(this.#peerConnection === peer) this.#peerConnection = undefined
          const learner = this.#peerLearners.get(peer)
          this.#peerLearners.delete(peer)
          if(learner && ![...this.#peerLearners.values()].includes(learner)) {
            const current = this.#learnerMap.get(learner)
            if(current) this.#learnerMap.set(learner, {...current, connected: false, lastSeen: Date.now()})
          }
          if(this.role === "learner" && !this.#destroyed && this.#status !== "stopped") { this.#status = "connecting"; this.#notify() }
        },
      })
    }
    else if(options.serverUrl) {
      this.#provider = new WebsocketProvider(options.serverUrl, `live-session-${this.id}`, this.doc as any, {
        awareness: this.awareness,
        disableBc: true,
        connect: false,
        params: {
          token: this.#token!, role: this.role,
          ...(this.role === "host"
            ? {hostKey: options.hostKey ?? liveSessionHostKey(this.id, this.#token!)}
            : {learner: this.#learner!.id, learnerKey: connectionKey(this.id, this.role, this.#token!, this.#learner!.id)}),
        },
      })
      this.#provider.messageHandlers[liveSessionFeedbackMessage] = (_encoder, decoder) => {
        try { this.#receiveFeedback(readLiveSessionFeedback(decoder)) }
        catch { /* Ignore malformed feedback without interrupting document synchronization. */ }
      }
      this.#provider.on("status", ({status}: {status: string}) => {
        this.#status = status === "connected" ? "connected" : "connecting"
        if(status === "connected" && this.role === "host") {
          // Reconnects retry messages whose delivery may have been interrupted.
          for(const message of this.#feedbackMessages.values()) this.#provider!.ws?.send(encodeLiveSessionFeedback(message))
        }
        this.#notify()
      })
      this.#provider.connect()
    }
    else {
      const peers = transportSessions.get(this.id) ?? new Set<LiveSession>()
      const compatiblePeers = [...peers].filter(peer => peer.#token === this.#token)
      const host = compatiblePeers.find(peer => peer.role === "host")
      if(host) host.#sendSync(this)
      else if(this.role === "host") compatiblePeers.forEach(peer => { peer.#sendLearnerHistory(this); this.#sendSync(peer) })
      peers.add(this)
      transportSessions.set(this.id, peers)
      if(this.role === "learner") this.#broadcastUpdate(Y.encodeStateAsUpdate(this.#activeLog))
      else compatiblePeers.forEach(peer => peer.#broadcastAwareness())
      this.#broadcastAwareness([this.awareness.clientID])
    }
  }

  get baseHTML() {
    if(this.#peerBaseHTML !== undefined) return this.#peerBaseHTML
    const html = this.#meta.get("baseHTML")
    return typeof html === "string" ? html : undefined
  }

  get documentKey() { return this.#documentKey }
  get paused() { return this.#paused }

  get #activeLog() {
    return this.#documentKey && this.role === "learner" ? this.#learnerDocuments.get(this.#documentKey)! : this.doc
  }

  #bindDocument(key?: string) {
    this.#stepArray?.unobserve(this.#handleStepChange)
    this.#stateMap?.unobserve(this.#handleCollectionChange)
    if(key && this.role === "learner" && !this.#learnerDocuments.has(key)) {
      const log = new Y.Doc()
      log.on("update", this.#handleUpdate)
      this.#learnerDocuments.set(key, log)
    }
    this.#games?.suspend()
    this.#gameViews.clear()
    this.#documentKey = key
    const roots = liveDocumentRoots(key)
    this.#stepArray = this.#activeLog.getArray(roots.steps)
    this.#stateMap = this.#activeLog.getMap(roots.states)
    this.#stepArray.observe(this.#handleStepChange)
    this.#stateMap.observe(this.#handleCollectionChange)
  }

  /** Reconstruct the learner's own preview, including incremental HTML updates. */
  get restoredState(): LiveSessionLearnerState | undefined {
    if(!this.#learner) return
    const states = new Map<string, LiveSessionLearnerState>(), previews = new Map<string, Y.Doc>()
    try {
      for(const step of this.steps) advanceCheckpoint(states, previews, step, {continueOnDocumentError: true})
      return states.get(this.#learner.id)
    }
    finally { previews.forEach(doc => doc.destroy()) }
  }

  switchDocument({key, baseHTML, previewDependencies, validateDocument}: {
    key: string, baseHTML: string, previewDependencies?: LiveSessionPreviewDependencies, validateDocument?: LiveSessionOptions["validateDocument"]
  }) {
    if(this.role !== "host" || this.#provider || this.status === "stopped" || !isDocumentKey(key) || !baseHTML) {
      throw new Error("Cannot switch this live document")
    }
    if(key === this.documentKey) return
    const sharedHTML = stripLiveSolutionHTML(baseHTML)
    this.#validateDocument = validateDocument
    this.#bindDocument(key)
    this.#documentChanged = true
    this.doc.transact(() => {
      this.#meta.set("documentKey", key)
      this.#meta.set("baseHTML", sharedHTML)
      if(previewDependencies) this.#meta.set("previewDependencies", clone(previewDependencies))
      else this.#meta.delete("previewDependencies")
    })
    if(this.#peer) for(const peer of this.#peerKeys.keys()) this.#welcome(peer)
    else for(const peer of transportSessions.get(this.id) ?? []) {
      if(peer.role === "learner" && peer.#token === this.#token) this.#sendSync(peer)
    }
  }

  setPaused(paused: boolean) {
    if(this.role !== "host" || this.#provider || this.status === "stopped") throw new Error("Cannot pause this live session")
    if(this.paused === paused) return
    this.#paused = paused
    this.#queueNotify()
    if(this.#peer) for(const peer of this.#peerKeys.keys()) this.#peer.send(peer, {type: "pause", paused})
    else for(const peer of transportSessions.get(this.id) ?? []) {
      if(peer.role === "learner" && peer.#token === this.#token) peer.#receivePause(paused)
    }
  }

  #welcome(peer: string) {
    const learner = this.#peerLearners.get(peer)
    if(!learner) return
    if(this.documentKey) this.#issuedDocuments.add(this.documentKey)
    // Data channels are ordered. Deliver the private checkpoint before the
    // welcome so the learner can compare both copies before mounting.
    const checkpoint = this.documentKey && this.#checkpoints.get(learner)?.get(this.documentKey)
    if(checkpoint) this.#peer?.send(peer, {type: "checkpoint", documentKey: this.documentKey, checkpoint})
    this.#peer?.send(peer, {type: "welcome", documentKey: this.documentKey, paused: this.paused,
      html: this.baseHTML, dependencies: this.previewDependencies})
    this.#games?.join(learner)
  }

  configureGames(games: LiveGame[], referee: Referee) {
    if(this.role !== "host" || this.#provider || this.status === "stopped") return
    this.#games ??= new LiveGameHost(view => {
      if(this.#peer) {
        const peer = [...this.#peerLearners].find(([, id]) => id === view.participantId)?.[0]
        if(peer) this.#peer.send(peer, {type: "game-view", documentKey: this.documentKey, view})
      }
      else {
        for(const target of transportSessions.get(this.id) ?? []) {
          if(target.#token === this.#token && target.#learner?.id === view.participantId) target.#receiveGameView(view)
        }
      }
    })
    this.#games.configure(this.documentKey, games, referee)
    for(const learner of this.learners) if(learner.connected) this.#games.join(learner.id)
  }

  gameView(widget: string) { return structuredClone(this.#gameViews.get(widget)) }

  onGameView(listener: (view: GameView) => void) {
    this.#gameListeners.add(listener)
    for(const view of this.#gameViews.values()) listener(structuredClone(view))
    return () => this.#gameListeners.delete(listener)
  }

  #receiveGameView(view: GameView) {
    if(!this.#learner || view?.participantId !== this.#learner.id || this.status === "stopped") return
    this.#gameViews.set(view.widget, view)
    for(const listener of this.#gameListeners) listener(structuredClone(view))
  }

  sendGameAction(widget: string, value: unknown) {
    const view = this.#gameViews.get(widget)
    if(!view || !this.#learner || this.paused || this.status !== "connected") return false
    const action = gameJSON(value)
    if(action === undefined) return false
    const request = {widget, game: view.game, revision: view.revision, action}
    if(this.#peer) return !!this.#peerConnection && this.#peer.send(this.#peerConnection,
      {type: "game-action", documentKey: this.documentKey, request})
    const host = [...(transportSessions.get(this.id) ?? [])].find(peer => peer.role === "host" && peer.#token === this.#token)
    if(!host || host.paused || host.documentKey !== this.documentKey || !host.#games) return false
    host.#games.act(this.#learner.id, request)
    return true
  }

  get learnerCheckpoint() {
    return this.#learner && this.documentKey ? this.#checkpoints.get(this.#learner.id)?.get(this.documentKey) : undefined
  }

  #cacheCheckpoint(learner: string, key: string, checkpoint: unknown) {
    if(typeof checkpoint !== "string" || !checkpoint || checkpoint.length > 2 * 1024 * 1024) return
    const records = this.#checkpoints.get(learner) ?? new Map<string, string>()
    records.delete(key)
    records.set(key, checkpoint)
    let size = 0
    for(const value of records.values()) size += value.length
    for(const [oldKey, value] of records) {
      if(size <= 8 * 1024 * 1024) break
      records.delete(oldKey)
      size -= value.length
    }
    this.#checkpoints.set(learner, records)
  }

  backupLearner(key: string, checkpoint: string) {
    if(!this.#learner || this.status === "stopped" || !isDocumentKey(key) || checkpoint.length > 2 * 1024 * 1024) return
    this.#cacheCheckpoint(this.#learner.id, key, checkpoint)
    if(this.#peerConnection) this.#peer?.send(this.#peerConnection, {type: "checkpoint", documentKey: key, checkpoint})
  }

  #receivePause(paused: boolean) {
    this.#paused = paused
    if(!paused && this.#stepArray.length) this.#broadcastUpdate(Y.encodeStateAsUpdate(this.#activeLog))
    this.#queueNotify()
  }

  #receiveDocument(key: string | undefined, html: string | undefined, dependencies: LiveSessionPreviewDependencies | undefined, paused: boolean) {
    if(key !== this.documentKey) {
      this.#bindDocument(key)
      this.#documentChanged = true
    }
    this.#peerBaseHTML = html
    this.#peerDependencies = dependencies
    this.#receivePause(paused)
  }

  get previewDependencies() {
    if(this.#peerDependencies !== undefined) return clone(this.#peerDependencies)
    return clone(this.#meta.get("previewDependencies") as LiveSessionPreviewDependencies | undefined)
  }

  get learners() {
    return [...this.#learnerMap.values()]
      .filter(learner => isLearnerIdentity(learner)
        && typeof learner.firstSeen === "number" && Number.isFinite(learner.firstSeen)
        && typeof learner.lastSeen === "number" && Number.isFinite(learner.lastSeen)
        && typeof learner.connected === "boolean")
      .map(learner => clone(learner))
      .sort((a, b) => a.firstSeen - b.firstSeen || a.id.localeCompare(b.id))
  }

  get steps() {
    return this.#stepArray.toArray().map(step => clone(step))
  }

  get states() {
    return [...this.#stateMap.values()]
      .filter(state => state && typeof state.learner === "string")
      .map(state => clone(state)).sort((a, b) => a.learner.localeCompare(b.learner))
  }

  get feedback() {
    return [...this.#feedbackMessages.values()].map(message => clone(message))
  }

  sendFeedback(participant: string, text: string): LiveSessionFeedback | null {
    if(this.#destroyed || this.role !== "host" || this.status !== "connected"
      || !this.learners.some(learner => learner.id === participant && learner.connected)
      || typeof text !== "string" || !text.trim() || text.length > 4000) return null
    const message = {id: identifier("feedback"), participant, text: text.trim(), time: Date.now()}
    if(this.#peer) {
      const peer = [...this.#peerLearners].find(([, learner]) => learner === participant)?.[0]
      if(!peer || !this.#peer.send(peer, {type: "feedback", message})) return null
    }
    else if(this.#provider) {
      if(!this.#provider.wsconnected || !this.#provider.ws) return null
      try { this.#provider.ws.send(encodeLiveSessionFeedback(message)) }
      catch { return null }
    }
    else {
      for(const peer of transportSessions.get(this.id) ?? []) {
        if(peer.#token === this.#token && (peer.role === "host" || peer.#learner?.id === participant)) peer.#receiveFeedback(message)
      }
    }
    this.#receiveFeedback(message)
    return clone(message)
  }

  #receiveFeedback(message: LiveSessionFeedback) {
    if(this.#destroyed || this.#feedbackMessages.has(message.id)
      || this.role !== "host" && message.participant !== this.#learner?.id) return
    this.#feedbackMessages.set(message.id, clone(message))
    this.#queueNotify()
  }

  #receivePeerMessage(peer: string, value: unknown) {
    if(this.#destroyed || this.#status === "stopped" || !value || typeof value !== "object") return
    const message = value as any
    if(this.role === "learner") {
      if(message.type === "welcome" && typeof message.html === "string"
        && (message.documentKey === undefined || isDocumentKey(message.documentKey))) {
        this.#receiveDocument(message.documentKey, message.html, message.dependencies, message.paused === true)
        if(this.documentKey && this.learnerCheckpoint) this.backupLearner(this.documentKey, this.learnerCheckpoint)
      }
      else if(message.type === "checkpoint" && this.#learner && isDocumentKey(message.documentKey)
        && !this.#checkpoints.get(this.#learner.id)?.has(message.documentKey)) {
        this.#cacheCheckpoint(this.#learner.id, message.documentKey, message.checkpoint)
      }
      else if(message.type === "game-view" && peer === this.#peerConnection && message.documentKey === this.documentKey) {
        this.#receiveGameView(message.view)
      }
      else if(message.type === "pause" && typeof message.paused === "boolean") this.#receivePause(message.paused)
      else if(message.type === "feedback" && message.message?.participant === this.#learner?.id
        && typeof message.message.id === "string" && typeof message.message.text === "string" && Number.isFinite(message.message.time)) this.#receiveFeedback(message.message)
      else if(message.type === "stop") this.stop()
      return
    }
    if(message.type === "hello" && isLearnerIdentity(message.learner)) {
      const key = this.#peerKeys.get(peer)
      const previousKey = this.#learnerKeys.get(message.learner.id)
      if(this.#peerLearners.has(peer) || !key || previousKey && key !== previousKey || [...this.#peerLearners.values()].includes(message.learner.id)) {
        this.#peer?.disconnect(peer)
        return
      }
      this.#learnerKeys.set(message.learner.id, key)
      this.#peerLearners.set(peer, message.learner.id)
      this.#upsertLearner(message.learner, true)
      this.#welcome(peer)
      for(const feedback of this.#feedbackMessages.values()) {
        if(feedback.participant === message.learner.id) this.#peer?.send(peer, {type: "feedback", message: feedback})
      }
    }
    const learner = this.#peerLearners.get(peer)
    if(learner && message.type === "game-action" && !this.paused && message.documentKey === this.documentKey) {
      this.#games?.act(learner, message.request)
      return
    }
    if(learner && message.type === "checkpoint" && this.#issuedDocuments.has(message.documentKey)) {
      this.#cacheCheckpoint(learner, message.documentKey, message.checkpoint)
      return
    }
    if(!learner || this.paused || message.documentKey !== this.documentKey || !["hello", "update"].includes(message.type)
      || typeof message.update !== "string" || message.update.length > 12 * 1024 * 1024) return
    try {
      const update = decodeLiveBytes(message.update)
      if(acceptLearnerUpdate(this.doc, update, learner, this.#validateDocument, true, this.documentKey)) this.#applyUpdate(update)
    }
    catch { /* Ignore malformed or unauthorized learner updates. */ }
  }

  get status() {
    return this.#meta.get("status") === "stopped" ? "stopped" : this.#status
  }

  onChange(listener: LiveSessionChangeListener) {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  publish(input: LiveSessionStepInput) {
    if(this.#destroyed || this.status === "stopped") throw new Error("The live session is stopped")
    if(this.paused) throw new Error("The live session is paused")
    const learner = this.role === "learner" ? this.#learner?.id : input.learner
    const step: LiveSessionStep = {
      ...clone(input),
      id: identifier("step"),
      time: Date.now(),
      ...(learner ? {learner} : {}),
    }
    this.#activeLog.transact(() => {
      this.#stepArray.push([step])
      if(learner) {
        const state = clone(learnerStateAfterStep(this.#stateMap.get(learner), step, learner))
        if(step.htmlCheckpoint !== undefined) delete state.html
        this.#stateMap.set(learner, state)
      }
    })
    return clone(step)
  }

  stop() {
    if(this.#status === "stopped") return
    this.doc.transact(() => {
      if(this.role === "host" && this.#meta.get("status") !== "stopped") this.#meta.set("status", "stopped")
      if(this.role === "host") {
        this.#learnerMap.forEach((learner, id) => {
          if(learner.connected) this.#learnerMap.set(id, {...learner, connected: false, lastSeen: Date.now()})
        })
      }
      else if(this.#learner) {
        const learner = this.#learnerMap.get(this.#learner.id)
        if(learner) this.#learnerMap.set(this.#learner.id, {...learner, connected: false, lastSeen: Date.now()})
      }
    })
    removeAwarenessStates(this.awareness, [this.awareness.clientID], "live-session-stop")
    this.#status = "stopped"
    this.#games?.clear()
    this.#gameViews.clear()
    this.#gameListeners.clear()
    this.#checkpoints.clear()
    this.#issuedDocuments.clear()
    if(!this.#provider && !this.#peer && this.role === "host") {
      for(const peer of transportSessions.get(this.id) ?? []) {
        if(peer !== this && peer.#token === this.#token && peer.role === "learner") peer.stop()
      }
    }
    if(this.#peer && this.role === "host") for(const peer of this.#peerLearners.keys()) this.#peer.send(peer, {type: "stop"})
    this.#peer?.destroy(this.role === "host")
    this.#provider?.destroy()
    const peers = transportSessions.get(this.id)
    peers?.delete(this)
    if(peers?.size === 0) transportSessions.delete(this.id)
    this.#notify()
  }

  destroy() {
    if(this.#destroyed) return
    this.stop()
    this.doc.off("update", this.#handleUpdate)
    this.#stepArray.unobserve(this.#handleStepChange)
    this.#learnerMap.unobserve(this.#handleCollectionChange)
    this.#stateMap.unobserve(this.#handleCollectionChange)
    this.#meta.unobserve(this.#handleCollectionChange)
    this.awareness.off("change", this.#handleAwarenessChange)
    this.awareness.destroy()
    for(const log of this.#learnerDocuments.values()) {
      log.off("update", this.#handleUpdate)
      log.destroy()
    }
    this.#learnerDocuments.clear()
    this.doc.destroy()
    this.#listeners.clear()
    this.#destroyed = true
  }

  #upsertLearner(learner: Pick<LiveSessionLearner, "id" | "name" | "color">, connected: boolean) {
    const current = this.#learnerMap.get(learner.id)
    this.#learnerMap.set(learner.id, {
      id: learner.id,
      name: learner.name,
      color: learner.color,
      firstSeen: current?.firstSeen ?? Date.now(),
      lastSeen: Date.now(),
      connected,
    })
  }

  #handleCollectionChange = () => this.#queueNotify()

  #handleStepChange = (event: Y.YArrayEvent<LiveSessionStep>) => {
    let index = 0
    for(const part of event.changes.delta) {
      if(part.retain) index += part.retain
      if(part.delete) {
        this.#pendingStepDeltas.push({index, deleteCount: part.delete, steps: []})
      }
      if(part.insert) {
        const steps = clone(part.insert as LiveSessionStep[])
        this.#pendingStepDeltas.push({index, deleteCount: 0, steps})
        index += steps.length
      }
    }
    this.#queueNotify()
  }

  #handleAwarenessChange = (
    {added, updated, removed}: {added: number[], updated: number[], removed: number[]},
    origin?: unknown,
  ) => {
    if(this.role === "host") {
      for(const clientId of [...added, ...updated]) {
        const state = this.awareness.getStates().get(clientId) as AwarenessState | undefined
        const learner = state?.liveSession?.learner
        if(!isLearnerIdentity(learner)) continue
        this.#clientLearners.set(clientId, learner.id)
        this.#upsertLearner(learner, true)
      }
      for(const clientId of removed) {
        const learnerId = this.#clientLearners.get(clientId)
        if(!learnerId) continue
        this.#clientLearners.delete(clientId)
        const learner = this.#learnerMap.get(learnerId)
        const connected = [...this.#clientLearners.values()].some(id => id === learnerId)
        if(learner) this.#learnerMap.set(learnerId, {...learner, connected, lastSeen: Date.now()})
      }
    }
    if(origin !== this.#transportOrigin) this.#broadcastAwareness([...new Set([...added, ...updated, ...removed])])
    this.#queueNotify()
  }

  #handleUpdate = (update: Uint8Array, origin: unknown, doc: Y.Doc) => {
    if(origin === this.#transportOrigin || doc !== this.#activeLog) return
    this.#broadcastUpdate(update)
  }

  #broadcastUpdate(update: Uint8Array) {
    if(this.#peer) {
      if(this.role === "learner" && this.#peerConnection) this.#peer.send(this.#peerConnection,
        {type: "update", documentKey: this.documentKey, update: encodeLiveBytes(update)})
      return
    }
    const peers = [...(transportSessions.get(this.id) ?? [])].filter(peer => peer.#token === this.#token)
    const host = peers.find(peer => peer.role === "host")
    // Learners cannot authorize one another. Keep their local changes so they
    // can be validated when a host reconnects, but never relay them hostless.
    if(this.role === "learner" && (!host || host.paused || host.documentKey !== this.documentKey ||
      !acceptLearnerUpdate(host.doc, update, this.#learner!.id, host.#validateDocument, true, this.documentKey))) return
    if(this.role === "learner" && host && host !== this) host.#applyUpdate(update)
  }

  #sendSync(target: LiveSession) {
    target.#receiveDocument(this.documentKey, this.baseHTML, this.previewDependencies, this.paused)
    if(target.#learner) this.#games?.join(target.#learner.id)
    for(const message of this.#feedbackMessages.values()) {
      if(target.role === "host" || message.participant === target.#learner?.id) target.#receiveFeedback(message)
    }
    target.#queueNotify()
  }

  #sendLearnerHistory(target: LiveSession) {
    if(this.role !== "learner" || !this.#learner || this.documentKey !== target.documentKey || target.paused) return
    try {
      // Reuse the learner's original Yjs structs. Re-creating equivalent
      // map/array values under a fresh client ID would break later deltas,
      // whose causal clocks refer to these structs.
      const update = Y.encodeStateAsUpdate(this.#activeLog, Y.encodeStateVector(target.doc))
      if(acceptLearnerUpdate(target.doc, update, this.#learner.id, target.#validateDocument, true, this.documentKey)) {
        target.#applyUpdate(update)
        for(const message of this.#feedbackMessages.values()) target.#receiveFeedback(message)
      }
    }
    catch {
      // A malformed local peer must not prevent a host from reconnecting.
    }
  }

  #applyUpdate(update: Uint8Array) {
    if(!(update instanceof Uint8Array) || update.byteLength > 8 * 1024 * 1024) return
    try { Y.applyUpdate(this.doc, update, this.#transportOrigin) }
    catch { /* Ignore malformed or oversized peer updates. */ }
  }

  #applyAwareness(update: Uint8Array) {
    if(!(update instanceof Uint8Array) || update.byteLength > 512 * 1024) return
    try { applyAwarenessUpdate(this.awareness, update, this.#transportOrigin) }
    catch { /* Ignore malformed peer awareness updates. */ }
  }

  #broadcastAwareness(clientIds = [...this.awareness.getStates().keys()]) {
    if(this.#peer) return
    const update = encodeAwarenessUpdate(this.awareness, clientIds)
    transportSessions.get(this.id)?.forEach(peer => {
      if(peer !== this && peer.#token === this.#token && this.role === "learner" && peer.role === "host") peer.#applyAwareness(update)
    })
  }

  #notify(change: LiveSessionChange = {stepDeltas: []}) {
    this.#listeners.forEach(listener => listener(this, change))
  }

  #queueNotify() {
    if(this.#notifyQueued) return
    this.#notifyQueued = true
    queueMicrotask(() => {
      this.#notifyQueued = false
      const stepDeltas = this.#pendingStepDeltas.splice(0)
      if(this.#destroyed) return
      const documentChanged = this.#documentChanged
      if(documentChanged) {
        this.#documentChanged = false
        stepDeltas.splice(0, stepDeltas.length, {index: 0, deleteCount: this.#lastStepCount, steps: this.steps})
      }
      this.#lastStepCount = this.#stepArray.length
      this.#notify(documentChanged ? {stepDeltas, documentChanged} : {stepDeltas})
    })
  }
}
