import {cloudOIDC, cloudServiceURL, cloudServiceExpired, tokenExpiresAt, type CloudOIDC, type CloudService} from "./cloud-services"
import {isWithinBaseURL} from "./url-input.js"
import {readDocumentSet, readSetEdit, type RoomReport, type RoomStart} from "./document-sets"
import {readTurnCredentials, type TurnCredentials} from "./live-peer"

export type BackendSession = {
  kind: "webwriter-dev-server" | "webwriter-cloud-service"
  version: 1
  authentication: "none" | "bearer"
  signInUrl?: string
  /** Sign-in on an identity provider instead of `signInUrl` (cloud-sign-in.ts). */
  oidc?: CloudOIDC
  user: {id: string, name: string}
  apiBaseUrl: string
  collaborationUrl: string
  adminUrl: string
  capabilities: string[]
}

export type BackendDocumentSummary = {
  id: string
  title: string
  format: "html" | "offline"
  createdAt: string
  updatedAt: string
}

export type BackendDocument = BackendDocumentSummary & {
  content: string
  writable?: boolean
  version?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value)

const errorText = (value: unknown, fallback: string) => {
  if(!isRecord(value)) return fallback
  if(typeof value.message === "string") return value.message
  if(isRecord(value.error) && typeof value.error.message === "string") return value.error.message
  return fallback
}

const isAbortError = (value: unknown) =>
  Boolean(value) && typeof value === "object" && (value as {name?: unknown}).name === "AbortError"

const loopbackHosts = new Set(["127.0.0.1", "[::1]", "localhost"])

const validatedUrl = (value: string, protocols: string[]) => {
  const url = new URL(value)
  if(!protocols.includes(url.protocol) || url.username || url.password || !loopbackHosts.has(url.hostname)) {
    throw new TypeError("The development backend returned an unsafe URL")
  }
  return url
}

const normalizedBaseUrl = (value: string) => validatedUrl(value, ["http:", "https:"]).toString().replace(/\/$/, "")

export class BackendClient {
  readonly apiBaseUrl: string

  constructor(readonly session: BackendSession, private readonly fetchImplementation = globalThis.fetch,
    private accessToken?: string, private readonly onUnauthorized?: () => void) {
    this.apiBaseUrl = session.kind === "webwriter-dev-server" ? normalizedBaseUrl(session.apiBaseUrl) : cloudServiceURL(session.apiBaseUrl)
    validateSessionURLs(session)
  }

  /** A renewed token for the same signed-in user (cloud-sign-in.ts); the connection stays. */
  setAccessToken(accessToken: string) {
    this.accessToken = accessToken
  }

  /**
   * Fetch for requests this service proxies, such as the AI requests of the providers it offers
   * (AIProviderStore.fetchFor). Only requests below `apiBaseUrl` carry the bearer token, so it
   * never reaches an upstream provider; a 401 there ends the session like any other request.
   */
  readonly authorizedFetch: typeof globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input)
    const own = isWithinBaseURL(url, this.apiBaseUrl)
    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined))
    if(own && this.accessToken) headers.set("Authorization", `Bearer ${this.accessToken}`)
    const response = await this.fetchImplementation.call(globalThis, input, {...init, headers})
    if(own && this.accessToken && response.status === 401) this.onUnauthorized?.()
    return response
  }

  private async request<T>(path: string, init: RequestInit = {}) {
    if(typeof this.fetchImplementation !== "function") throw new Error("Backend requests are unavailable in this browser")
    let response: Response
    try {
      response = await this.fetchImplementation.call(globalThis, `${this.apiBaseUrl}/${path.replace(/^\//, "")}`, {
        ...init,
        headers: {
          Accept: "application/json",
          ...(init.body ? {"Content-Type": "application/json"} : {}),
          ...(init.headers ?? {}),
          ...(this.accessToken ? {Authorization: `Bearer ${this.accessToken}`} : {}),
        },
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
      })
    }
    catch(error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`Could not reach the ${this.session.kind === "webwriter-dev-server" ? "development server" : "cloud service"}. ${message}`)
    }
    if(response.status === 401) {
      this.onUnauthorized?.()
      throw new Error("Your cloud session expired. Sign in again in Settings.")
    }
    if(response.status === 204) return undefined as T
    let value: unknown
    try {
      value = await response.json()
    }
    catch {
      throw new Error(`The ${this.session.kind === "webwriter-dev-server" ? "development server" : "cloud service"} returned invalid JSON (${response.status})`)
    }
    if(!response.ok) throw new Error(errorText(value, `${this.session.kind === "webwriter-dev-server" ? "Development server" : "Cloud service"} request failed (${response.status})`))
    return value as T
  }

  async listDocuments() {
    return (await this.request<{documents: BackendDocumentSummary[]}>("documents")).documents
  }

  async getDocumentSet(id: string) {
    if(!this.session.capabilities.includes("document-sets")) throw new Error("This service does not support document sets.")
    return readDocumentSet(await this.request<unknown>(`document-sets/${encodeURIComponent(id)}`), this.apiBaseUrl)
  }

  async getTurnCredentials(): Promise<TurnCredentials | undefined> {
    if(!this.session.capabilities.includes("turn-credentials")) return
    const data = await this.request<unknown>("turn-credentials", {signal: AbortSignal.timeout(3000)})
    return readTurnCredentials(data)
  }

  async saveSetItem(id: string, key: string, file: BackendDocument, changes: Pick<BackendDocument, "content" | "format">) {
    if(!this.session.capabilities.includes("document-set-edits") || !file.version) {
      throw new Error("This document cannot be edited in a session.")
    }
    const data = await this.request<unknown>(`document-sets/${encodeURIComponent(id)}/items/${encodeURIComponent(key)}`, {
      method: "PUT",
      body: JSON.stringify({documentId: file.id, baseVersion: file.version, content: changes.content, format: changes.format}),
    })
    return readSetEdit(data, this.apiBaseUrl, key)
  }

  async reportRoomStart(id: string, start: RoomStart) {
    if(!this.session.capabilities.includes("session-reports")) return
    const {webwriterSessionId, startedAt, joinCode} = start
    await this.request(`document-sets/${encodeURIComponent(id)}/sessions`, {
      method: "POST", body: JSON.stringify({webwriterSessionId, startedAt, joinCode}),
    })
  }

  async reportRoom(id: string, room: string, report: RoomReport) {
    if(!this.session.capabilities.includes("session-reports")) return
    await this.request(`document-sets/${encodeURIComponent(id)}/sessions/${encodeURIComponent(room)}`, {
      method: "PATCH", body: JSON.stringify(report), keepalive: report.status === "ended",
    })
  }

  async getDocument(id: string) {
    return (await this.request<{document: BackendDocument}>(`documents/${encodeURIComponent(id)}`)).document
  }

  async createDocument(input: Pick<BackendDocument, "title" | "content" | "format">) {
    return (await this.request<{document: BackendDocument}>("documents", {
      method: "POST",
      body: JSON.stringify(input),
    })).document
  }

  async updateDocument(id: string, input: Partial<Pick<BackendDocument, "title" | "content" | "format">>) {
    return (await this.request<{document: BackendDocument}>(`documents/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    })).document
  }

  async deleteDocument(id: string) {
    await this.request<void>(`documents/${encodeURIComponent(id)}`, {method: "DELETE"})
  }

  async getDocumentSharing(id: string) {
    return (await this.request<{sharing: {enabled: boolean, token?: string}}>(`documents/${encodeURIComponent(id)}/sharing`)).sharing
  }

  async setDocumentSharing(id: string, enabled: boolean) {
    return (await this.request<{sharing: {enabled: boolean, token?: string}}>(`documents/${encodeURIComponent(id)}/sharing`, {
      method: "PUT", body: JSON.stringify({enabled}),
    })).sharing
  }

  async getSharedDocument(token: string) {
    return (await this.request<{document: BackendDocument}>(`shared-documents/${encodeURIComponent(token)}`)).document
  }

  async publishLiveSession(id: string, token: string, hostKey: string, html: string) {
    return await this.request<{url: string}>(`live-sessions/${encodeURIComponent(id)}`, {
      method: "PUT", body: JSON.stringify({token, hostKey, html}),
    })
  }

  /** The AI providers this service offers (capability `providers`), read-only; AIProviderStore
   * checks each one before listing it. */
  async listAIProviders() {
    const value = await this.request<unknown>("providers")
    const collection = isRecord(value) ? value : {}
    return {
      providers: Array.isArray(collection.providers) ? collection.providers as unknown[] : [],
      activeProviderId: typeof collection.activeProviderId === "string" ? collection.activeProviderId : null,
    }
  }
}

const sessionFrom = (value: unknown): BackendSession | null => {
  if(!isRecord(value)
    || !["webwriter-dev-server", "webwriter-cloud-service"].includes(String(value.kind))
    || value.version !== 1
    || !["none", "bearer"].includes(String(value.authentication))
    || !isRecord(value.user)
    || typeof value.user.id !== "string"
    || typeof value.user.name !== "string"
    || typeof value.apiBaseUrl !== "string"
    || typeof value.collaborationUrl !== "string"
    || typeof value.adminUrl !== "string"
    || !Array.isArray(value.capabilities)) return null
  try {
    validateSessionURLs(value as BackendSession)
  }
  catch {
    return null
  }
  const oidc = cloudOIDC(value.oidc)
  if(value.oidc !== undefined && !oidc) return null
  return {...value, ...(oidc ? {oidc} : {})} as BackendSession
}

const backendCandidates = () => {
  const urls = [new URL("/api/session", location.href)]
  if(loopbackHosts.has(location.hostname)) urls.push(new URL(`http://${location.hostname}:1234/api/session`))
  return [...new Map(urls.map(url => [url.href, url])).values()]
}

/** Fetches the shared session JSON envelope; callers apply their own service
 * and origin policy after parsing it. */
async function fetchSessionJSON(url: URL, signal: AbortSignal | undefined, fetchImplementation: typeof fetch,
  options: {redirect?: RequestRedirect} = {}) {
  const response = await fetchImplementation.call(globalThis, url, {
    signal,
    ...(options.redirect ? {redirect: options.redirect} : {}),
    headers: {Accept: "application/json"},
    cache: "no-store",
    credentials: "omit",
  })
  if(!response.ok || !response.headers.get("content-type")?.includes("application/json")) return null
  return await response.json() as unknown
}

export async function probeDevelopmentBackend(
  signal?: AbortSignal,
  fetchImplementation = globalThis.fetch,
  apiBaseUrl?: string,
) {
  if(typeof fetchImplementation !== "function") return null
  const base = apiBaseUrl === undefined ? undefined : normalizedBaseUrl(apiBaseUrl)
  const candidates = base === undefined ? backendCandidates() : [new URL(`${base}/session`)]
  for(const url of candidates) {
    try {
      const session = sessionFrom(await fetchSessionJSON(url, signal, fetchImplementation))
      if(session?.kind === "webwriter-dev-server" && session.authentication === "none"
        && (base === undefined || normalizedBaseUrl(session.apiBaseUrl) === base)) return session
    }
    catch(error) {
      if(isAbortError(error)) throw error
    }
  }
  return null
}

function validateSessionURLs(session: BackendSession) {
  if(session.kind === "webwriter-dev-server") {
    if(session.authentication !== "none") throw new TypeError("Invalid development session")
    validatedUrl(session.apiBaseUrl, ["http:", "https:"])
    validatedUrl(session.collaborationUrl, ["ws:", "wss:"])
    validatedUrl(session.adminUrl, ["http:", "https:"])
    return
  }
  const base = new URL(cloudServiceURL(session.apiBaseUrl))
  for(const value of [session.adminUrl, session.signInUrl].filter((value): value is string => !!value)) {
    if(new URL(cloudServiceURL(value)).origin !== base.origin) throw new TypeError("Cloud service URLs must use the provider origin")
  }
  const socket = new URL(session.collaborationUrl)
  if(!["ws:", "wss:"].includes(socket.protocol) || socket.username || socket.password
    || socket.host !== base.host || base.protocol === "https:" && socket.protocol !== "wss:") {
    throw new TypeError("Cloud collaboration must use the provider origin")
  }
}

export async function connectCloudService(service: CloudService, options: {
  password?: string, signal?: AbortSignal, fetchImplementation?: typeof fetch,
} = {}) {
  const base = cloudServiceURL(service.url)
  const api = base.endsWith("/api") ? base : `${base}/api`
  const fetch = options.fetchImplementation ?? globalThis.fetch
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000)
  const request = async (url: string, init: RequestInit = {}) => {
    const response = await fetch.call(globalThis, url, {...init, signal, credentials: "omit", redirect: "error",
      cache: "no-store", headers: {Accept: "application/json", ...(init.body ? {"Content-Type": "application/json"} : {}),
        ...(service.accessToken && options.password === undefined ? {Authorization: `Bearer ${service.accessToken}`} : {})}})
    if(response.status === 401 && options.password === undefined) throw new CloudAuthenticationError("Sign in again in Settings.")
    const context = `Service request to ${url} failed (HTTP ${response.status})`
    const body = await response.text()
    if(!body.trim()) throw new Error(`${context}: empty response; expected JSON.`)
    let value: unknown
    try {
      value = JSON.parse(body)
    }
    catch {
      throw new Error(`${context}: invalid JSON response.`)
    }
    if(!response.ok) throw new Error(`${context}: ${errorText(value, "Request failed")}`)
    return value
  }
  if(options.password === undefined && cloudServiceExpired(service)) throw new CloudAuthenticationError("Sign in again in Settings.")
  let value = await request(`${api}/session`)
  if(options.password !== undefined && sessionFrom(value)?.authentication !== "none") {
    const advertised = isRecord(value) && value.kind === "webwriter-cloud-service" ? cloudOIDC(value.oidc) : undefined
    if(advertised) throw new CloudProviderSignIn(advertised)
    if(!isRecord(value) || value.kind !== "webwriter-cloud-service" || value.version !== 1 || value.authentication !== "bearer") {
      throw new Error("This URL does not provide a supported WebWriter cloud service.")
    }
    const signInUrl = isRecord(value) && typeof value.signInUrl === "string" ? cloudServiceURL(value.signInUrl) : null
    if(!signInUrl || new URL(signInUrl).origin !== new URL(base).origin) throw new Error("This service does not advertise a supported sign-in endpoint.")
    value = await request(signInUrl, {method: "POST", body: JSON.stringify({username: service.username, password: options.password})})
  }
  const session = sessionFrom(isRecord(value) && value.session ? value.session : value)
  if(!session) throw new Error("This URL does not provide a supported WebWriter cloud service.")
  const requestedAPI = new URL(api)
  const sessionAPI = new URL(session.apiBaseUrl.replace(/\/$/, ""))
  // Local aliases may advertise the canonical application host. Follow it
  // without accepting a different service port, protocol, or API path.
  if(session.kind === "webwriter-dev-server" && loopbackHosts.has(requestedAPI.hostname)) requestedAPI.hostname = sessionAPI.hostname
  if(requestedAPI.href !== sessionAPI.href) throw new Error("This URL does not provide a supported WebWriter cloud service.")
  const accessToken = session.authentication === "none" ? undefined
    : isRecord(value) && typeof value.accessToken === "string" ? value.accessToken
    : options.password === undefined ? service.accessToken : undefined
  if(session.authentication === "bearer" && !accessToken) throw new CloudAuthenticationError("Sign in in Settings.")
  const expiresAt = session.authentication === "none" ? undefined
    : isRecord(value) && typeof value.expiresAt === "number" && Number.isFinite(value.expiresAt) ? value.expiresAt
    : isRecord(value) && typeof value.expiresIn === "number" && Number.isFinite(value.expiresIn) ? Date.now() + value.expiresIn * 1000
      : accessToken ? tokenExpiresAt(accessToken) ?? (options.password === undefined ? service.expiresAt : undefined) : undefined
  return {session, service: {...service, url: session.kind === "webwriter-dev-server" ? sessionAPI.href : service.url,
    authentication: session.authentication === "none" ? "none" as const : undefined,
    ...(session.oidc ? {oidc: session.oidc} : {}),
    accessToken, expiresAt}}
}

export class CloudAuthenticationError extends Error {}

/** The service signs in on an identity provider (cloud-sign-in.ts), not with a password. */
export class CloudProviderSignIn extends Error {
  constructor(readonly oidc: CloudOIDC) {
    super("Sign in on the identity provider.")
  }
}

/** Discover only the current host; localhost port fallback belongs to dev setups. */
export async function discoverHostBackend(signal?: AbortSignal, fetchImplementation = globalThis.fetch) {
  try {
    const value = await fetchSessionJSON(new URL("/api/session", location.href), signal, fetchImplementation, {redirect: "error"})
    if(!isRecord(value)) return null
    const session = sessionFrom(value.kind === "webwriter-cloud-service" ? {...value, user: value.user ?? {id: "", name: ""}} : value)
    if(!session || session.kind === "webwriter-cloud-service" && new URL(session.apiBaseUrl).origin !== location.origin) return null
    return session
  }
  catch(error) {if(isAbortError(error)) throw error; return null}
}

/** Connect a link recipient without requiring an account or persisting credentials. */
export async function connectSharingBackend(apiBaseUrl: string, fetchImplementation = globalThis.fetch) {
  const base = cloudServiceURL(apiBaseUrl)
  const value = await fetchSessionJSON(new URL(`${base}/session`), AbortSignal.timeout(10000), fetchImplementation, {redirect: "error"})
  const session = sessionFrom(isRecord(value) ? {...value, user: value.user ?? {id: "", name: ""}} : value)
  if(!session || session.apiBaseUrl.replace(/\/$/, "") !== base) throw new Error("This server does not support document sharing.")
  return new BackendClient(session, fetchImplementation)
}
