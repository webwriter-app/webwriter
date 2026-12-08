import {createServer, type IncomingMessage, type ServerResponse} from "node:http"
import {randomUUID, timingSafeEqual} from "node:crypto"
import {existsSync} from "node:fs"
import {dirname, join, resolve} from "node:path"
import {fileURLToPath, pathToFileURL} from "node:url"
import {Worker} from "node:worker_threads"
import type {WebWriterPackage} from "../packages"
import {aiTools} from "../ai-tools"
import {HeadlessPackageCache} from "./package-cache"

// A headless document has no interactive selection or review card. Both write
// names apply immediately and accept the same batch as the browser queue.
const headlessTools = aiTools.filter(tool => tool.function.name !== "read_current_selection").flatMap(tool =>
  tool.function.name === "queue_document_change" ? ["apply_document_change", "queue_document_change"].map(name => ({
    ...tool, function: {...tool.function, name, description: "Validate and immediately apply one atomic operation batch to this headless session. Use check_document_change to inspect the batch first."},
  })) : [tool])

export type HeadlessServerOptions = {
  host?: string
  port?: number
  token?: string
  maxSessions?: number
  sessionTtlMs?: number
  workerUrl?: URL
  cacheDir?: string
  preloadPackages?: string[]
  packageCache?: HeadlessPackageCache
}

type WorkerResponse = {
  kind?: undefined
  id: number
  ok: boolean
  result?: unknown
  error?: string
} | {
  kind: "cache"
  reqId: number
  op: "peekCatalog" | "resolveDependencies" | "httpGet"
  payload?: Record<string, unknown>
}

type ActiveSession = {
  id: string
  worker: Worker
  lastUsedAt: number
  pending: Map<number, {resolve: (value: unknown) => void, reject: (error: Error) => void}>
  nextSeq: number
  closed: boolean
}

const maximumBodyBytes = 8 * 1024 * 1024
const sessionIdPattern = /^[a-zA-Z0-9_-]{8,64}$/
const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value)

const json = (response: ServerResponse, status: number, body: unknown) => {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
  })
  response.end(payload)
}

const readJSON = async (request: IncomingMessage): Promise<Record<string, unknown>> => {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if(size > maximumBodyBytes) {
      throw Object.assign(new Error("Request body exceeds 8 MiB limit"), {status: 413})
    }
    chunks.push(chunk as Buffer)
  }
  if(size === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks, size).toString("utf8")) as unknown
    if(!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Body must be a JSON object")
    }
    return parsed as Record<string, unknown>
  }
  catch {
    throw Object.assign(new Error("Request body must be valid JSON object"), {status: 400})
  }
}

const authorized = (request: IncomingMessage, token: string): boolean => {
  if(!token) return true
  const header = request.headers.authorization ?? ""
  if(!header.startsWith("Bearer ")) return false
  const supplied = Buffer.from(header.slice("Bearer ".length).trim(), "utf8")
  const expected = Buffer.from(token, "utf8")
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
}

const defaultWorkerUrl = (): URL => {
  if(import.meta.url.startsWith("file:")) {
    const current = fileURLToPath(import.meta.url)
    const dir = dirname(current)
    const mjs = join(dir, "session-worker.mjs")
    if(existsSync(mjs)) return pathToFileURL(mjs)
    return new URL("./session-worker.ts", import.meta.url)
  }
  return pathToFileURL(resolve(process.cwd(), "dist-headless/session-worker.mjs"))
}

/** Creates an HTTP JSON RPC server isolating each WebWriter session in a Worker thread. */
export function createHeadlessServer(options: HeadlessServerOptions = {}) {
  const host = options.host ?? "127.0.0.1"
  const requestedPort = options.port ?? 1235
  const token = (options.token ?? "").trim()
  const maxSessions = options.maxSessions ?? 16
  const sessionTtlMs = options.sessionTtlMs ?? 10 * 60 * 1000
  const workerUrl = options.workerUrl ?? defaultWorkerUrl()
  const packageCache = options.packageCache ?? new HeadlessPackageCache({cacheDir: options.cacheDir})
  const sessions = new Map<string, ActiveSession>()

  const callWorker = (session: ActiveSession, cmd: "open" | "callTool" | "serialize" | "dispose", payload?: Record<string, unknown>) => {
    if(session.closed) return Promise.reject(new Error("Session is closed"))
    session.lastUsedAt = Date.now()
    const id = ++session.nextSeq
    return new Promise<unknown>((resolvePromise, rejectPromise) => {
      session.pending.set(id, {resolve: resolvePromise, reject: rejectPromise})
      session.worker.postMessage({id, cmd, payload})
    })
  }

  const destroySession = async (sessionId: string) => {
    const session = sessions.get(sessionId)
    if(!session) return
    sessions.delete(sessionId)
    if(!session.closed) {
      await callWorker(session, "dispose").catch(() => {})
      session.closed = true
    }
    for(const entry of session.pending.values()) entry.reject(new Error("Session terminated"))
    session.pending.clear()
    await session.worker.terminate().catch(() => {})
  }

  const spawnSession = (): ActiveSession => {
    const id = randomUUID()
    const worker = new Worker(workerUrl)
    const session: ActiveSession = {
      id,
      worker,
      lastUsedAt: Date.now(),
      pending: new Map(),
      nextSeq: 0,
      closed: false,
    }
    worker.on("message", (msg: WorkerResponse) => {
      if(msg.kind === "cache") {
        void (async() => {
          try {
            const p = msg.payload ?? {}
            let result: unknown = null
            if(msg.op === "peekCatalog") {
              result = packageCache.peekCatalog() ?? null
            }
            else if(msg.op === "resolveDependencies") {
              const pkgs = Array.isArray(p.packages) ? p.packages as WebWriterPackage[] : []
              const baseUrl = typeof p.baseUrl === "string" ? p.baseUrl : undefined
              result = await packageCache.resolveDependencies(pkgs, baseUrl)
            }
            else if(msg.op === "httpGet") {
              const rawUrl = typeof p.url === "string" ? p.url : ""
              const accept = typeof p.accept === "string" ? p.accept : ""
              result = rawUrl ? await packageCache.httpGet(rawUrl, accept) : null
            }
            if(!session.closed) worker.postMessage({kind: "cacheReply", reqId: msg.reqId, ok: true, result})
          }
          catch(error) {
            if(!session.closed) {
              worker.postMessage({
                kind: "cacheReply",
                reqId: msg.reqId,
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              })
            }
          }
        })()
        return
      }
      const pending = session.pending.get(msg.id)
      if(!pending) return
      session.pending.delete(msg.id)
      if(msg.ok) pending.resolve(msg.result)
      else pending.reject(new Error(msg.error ?? "Worker error"))
    })
    worker.on("error", error => {
      session.closed = true
      sessions.delete(id)
      for(const entry of session.pending.values()) entry.reject(error instanceof Error ? error : new Error(String(error)))
      session.pending.clear()
    })
    worker.on("exit", code => {
      session.closed = true
      sessions.delete(id)
      for(const entry of session.pending.values()) entry.reject(new Error(`Session worker exited (${code})`))
      session.pending.clear()
    })
    sessions.set(id, session)
    return session
  }

  const reaper = setInterval(() => {
    const cutoff = Date.now() - sessionTtlMs
    for(const session of sessions.values()) {
      if(session.lastUsedAt < cutoff) void destroySession(session.id)
    }
  }, Math.min(60_000, Math.max(1000, Math.floor(sessionTtlMs / 4))))
  reaper.unref?.()

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1")
    const path = url.pathname

    if(request.method === "GET" && path === "/health") {
      const cacheStats = packageCache.stats()
      json(response, 200, {
        ok: true,
        sessions: sessions.size,
        max_sessions: maxSessions,
        cache_warm: cacheStats.warm,
        cached_plans: cacheStats.cachedPlans,
        cached_http: cacheStats.cachedHttp,
        warmed_packages: cacheStats.warmedPackages,
      })
      return
    }

    if(!authorized(request, token)) {
      json(response, 401, {error: "Unauthorized"})
      return
    }

    try {
      if(request.method === "POST" && path === "/sessions") {
        if(sessions.size >= maxSessions) {
          json(response, 429, {error: "Too many active headless sessions"})
          return
        }
        const body = await readJSON(request)
        const session = spawnSession()
        try {
          const info = await callWorker(session, "open", body) as Record<string, unknown>
          json(response, 201, {session_id: session.id, ...info})
        }
        catch(error) {
          await destroySession(session.id)
          json(response, 400, {error: error instanceof Error ? error.message : String(error)})
        }
        return
      }

      const toolsMatch = /^\/sessions\/([^/]+)\/tools$/.exec(path)
      if(request.method === "GET" && toolsMatch) {
        const sessionId = decodeURIComponent(toolsMatch[1])
        if(!sessionIdPattern.test(sessionId) || !sessions.has(sessionId)) {
          json(response, 404, {error: "Session not found"})
          return
        }
        json(response, 200, {ok: true, tools: headlessTools})
        return
      }

      const toolMatch = /^\/sessions\/([^/]+)\/tools\/([^/]+)$/.exec(path)
      if(request.method === "POST" && toolMatch) {
        const sessionId = decodeURIComponent(toolMatch[1])
        const toolName = decodeURIComponent(toolMatch[2])
        if(!sessionIdPattern.test(sessionId)) {
          json(response, 404, {error: "Session not found"})
          return
        }
        const session = sessions.get(sessionId)
        if(!session) {
          json(response, 404, {error: "Session not found"})
          return
        }
        const args = await readJSON(request)
        try {
          const result = await callWorker(session, "callTool", {name: toolName, arguments: args})
          json(response, 200, {ok: true, result})
        }
        catch(error) {
          json(response, 200, {ok: false, error: error instanceof Error ? error.message : String(error)})
        }
        return
      }

      const docMatch = /^\/sessions\/([^/]+)\/document$/.exec(path)
      if(request.method === "GET" && docMatch) {
        const sessionId = decodeURIComponent(docMatch[1])
        const session = sessionIdPattern.test(sessionId) ? sessions.get(sessionId) : undefined
        if(!session) {
          json(response, 404, {error: "Session not found"})
          return
        }
        const doc = await callWorker(session, "serialize")
        json(response, 200, doc)
        return
      }

      const sessionMatch = /^\/sessions\/([^/]+)$/.exec(path)
      if(request.method === "DELETE" && sessionMatch) {
        const sessionId = decodeURIComponent(sessionMatch[1])
        if(!sessionIdPattern.test(sessionId) || !sessions.has(sessionId)) {
          json(response, 404, {error: "Session not found"})
          return
        }
        await destroySession(sessionId)
        json(response, 200, {ok: true})
        return
      }

      json(response, 404, {error: "Not found"})
    }
    catch(error) {
      const status = isRecord(error) && typeof error.status === "number" ? error.status : 500
      json(response, status, {error: error instanceof Error ? error.message : String(error)})
    }
  })

  return {
    server,
    sessions,
    packageCache,
    async listen() {
      await new Promise<void>((resolveListen, rejectListen) => {
        const onError = (error: Error) => {
          server.off("listening", onListening)
          rejectListen(error)
        }
        const onListening = () => {
          server.off("error", onError)
          resolveListen()
        }
        server.once("error", onError)
        server.once("listening", onListening)
        server.listen(requestedPort, host)
      })
      const address = server.address()
      const port = typeof address === "object" && address ? address.port : requestedPort
      return {host, port, url: `http://${host}:${port}`}
    },
    async close() {
      clearInterval(reaper)
      await Promise.all([...sessions.keys()].map(id => destroySession(id)))
      await new Promise<void>((resolveClose, rejectClose) => {
        server.close(error => error ? rejectClose(error) : resolveClose())
      })
    },
  }
}

const parsePreloadPackages = (raw: string | undefined): string[] => {
  if(raw === undefined) return ["@webwriter/tasks"]
  const trimmed = raw.trim()
  if(!trimmed || trimmed.toLowerCase() === "none") return []
  return trimmed.split(",").map(item => item.trim()).filter(Boolean)
}

const isDirectRun = Boolean(process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
if(isDirectRun) {
  const host = process.env.WEBWRITER_HEADLESS_HOST || "127.0.0.1"
  const port = Number(process.env.WEBWRITER_HEADLESS_PORT || "1235")
  const maxSessions = Number(process.env.WEBWRITER_HEADLESS_MAX_SESSIONS || "16")
  const cacheDir = process.env.WEBWRITER_HEADLESS_CACHE_DIR || ""
  const preloadPackages = parsePreloadPackages(process.env.WEBWRITER_HEADLESS_PRELOAD_PACKAGES)
  const warmOnly = process.env.WEBWRITER_HEADLESS_WARM_ONLY === "1"

  if(warmOnly) {
    const cache = new HeadlessPackageCache({cacheDir})
    const warmed = await cache.warmPackages(preloadPackages)
    console.log(`WebWriter headless cache warmed: ${JSON.stringify(warmed)}`)
    process.exit(0)
  }

  const instance = createHeadlessServer({
    host,
    port: Number.isFinite(port) ? port : 1235,
    token: process.env.WEBWRITER_HEADLESS_TOKEN || "",
    maxSessions: Number.isFinite(maxSessions) && maxSessions > 0 ? maxSessions : 16,
    cacheDir,
    preloadPackages,
  })
  const address = await instance.listen()
  console.log(`WebWriter headless server listening on ${address.url} (token=${Boolean(process.env.WEBWRITER_HEADLESS_TOKEN)}, max_sessions=${maxSessions})`)
  if(preloadPackages.length) {
    void instance.packageCache.warmPackages(preloadPackages).then(res => {
      console.log(`WebWriter headless cache preloaded: ${JSON.stringify(res)}`)
    }).catch(() => {})
  }
  let stopping = false
  const shutdown = async () => {
    if(stopping) return
    stopping = true
    await instance.close()
    process.exit(0)
  }
  process.once("SIGINT", shutdown)
  process.once("SIGTERM", shutdown)
}
