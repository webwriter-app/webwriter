import {parentPort} from "node:worker_threads"
import {installHappyDomWindow} from "./happy-dom-env"
import type {HeadlessDocumentSession as HeadlessDocumentSessionType} from "./document-session"
import {isCacheablePackageUrl, type CachedHttpResponse} from "./package-cache"
import type {PackageDependencyPlan} from "../package-dependencies"
import type {WebWriterPackage} from "../packages"

type WorkerRequest = {
  kind?: undefined
  id: number
  cmd: "open" | "callTool" | "serialize" | "dispose"
  payload?: Record<string, unknown>
} | {
  kind: "cacheReply"
  reqId: number
  ok: boolean
  result?: unknown
  error?: string
}

let cacheSeq = 0
const pendingCache = new Map<number, {resolve: (val: unknown) => void, reject: (err: Error) => void}>()

const callMainCache = <T>(op: "peekCatalog" | "resolveDependencies" | "httpGet", payload?: Record<string, unknown>): Promise<T> => {
  if(!parentPort) return Promise.reject(new Error("Missing worker parentPort"))
  const reqId = ++cacheSeq
  return new Promise<T>((resolvePromise, rejectPromise) => {
    pendingCache.set(reqId, {resolve: resolvePromise as (v: unknown) => void, reject: rejectPromise})
    parentPort!.postMessage({kind: "cache", reqId, op, payload})
  })
}

const dom = installHappyDomWindow()
const nativeFetch = globalThis.fetch.bind(globalThis)
globalThis.fetch = (async(input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
  const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  if(method === "GET" && !headers.has("authorization") && !init?.signal?.aborted && isCacheablePackageUrl(rawUrl)) {
    try {
      const accept = headers.get("accept") ?? ""
      const cached = await callMainCache<CachedHttpResponse | null>("httpGet", {url: rawUrl, accept})
      if(cached) {
        return new Response(cached.body, {
          status: cached.status,
          headers: cached.contentType ? {"content-type": cached.contentType} : {},
        })
      }
    }
    catch {
      // Fall back to direct fetch if main cache RPC fails.
    }
  }
  return nativeFetch(input, init)
}) as typeof fetch

// Domeditor core captures module-level document/window references at import time,
// so the isolated happy-dom window must be installed before loading document-session.
const {HeadlessDocumentSession} = await import("./document-session")

let session: HeadlessDocumentSessionType | null = null

const reply = (id: number, body: {ok: true, result?: unknown} | {ok: false, error: string}) => {
  parentPort?.postMessage({id, ...body})
}

parentPort?.on("message", async (request: WorkerRequest) => {
  if(request.kind === "cacheReply") {
    const entry = pendingCache.get(request.reqId)
    if(!entry) return
    pendingCache.delete(request.reqId)
    if(request.ok) entry.resolve(request.result)
    else entry.reject(new Error(request.error ?? "Cache error"))
    return
  }
  try {
    if(request.cmd === "open") {
      if(session) session.dispose()
      const payload = request.payload ?? {}
      const cachedCatalog = await callMainCache<WebWriterPackage[] | null>("peekCatalog").catch(() => null)
      session = await HeadlessDocumentSession.open({
        html: typeof payload.html === "string" ? payload.html : undefined,
        title: typeof payload.title === "string" ? payload.title : undefined,
        language: typeof payload.language === "string" ? payload.language : undefined,
        layout: payload.layout as "document" | "board" | "canvas" | "slides" | undefined,
        allowPackageInstall: typeof payload.allowPackageInstall === "boolean" ? payload.allowPackageInstall : undefined,
        allowMediaSearch: typeof payload.allowMediaSearch === "boolean" ? payload.allowMediaSearch : undefined,
        ...(Array.isArray(cachedCatalog) && cachedCatalog.length ? {catalog: cachedCatalog} : {}),
        resolveDependencies: (pkgs, baseUrl) => callMainCache<PackageDependencyPlan>("resolveDependencies", {packages: pkgs, baseUrl}),
      })
      reply(request.id, {
        ok: true,
        result: {
          title: session.editor.features.head.title,
          layout: session.editor.getDocumentLayoutState().mode,
          packages: session.editor.features.dependency.installedPackages.map(pkg => ({name: pkg.name, version: pkg.version})),
        },
      })
      return
    }
    if(request.cmd === "callTool") {
      if(!session) throw new Error("No headless document session is open")
      const payload = request.payload ?? {}
      const name = typeof payload.name === "string" ? payload.name : ""
      const args = (payload.arguments && typeof payload.arguments === "object" && !Array.isArray(payload.arguments))
        ? payload.arguments as Record<string, unknown>
        : {}
      const result = await session.callTool(name, args)
      reply(request.id, {ok: true, result})
      return
    }
    if(request.cmd === "serialize") {
      if(!session) throw new Error("No headless document session is open")
      const doc = await session.serialize()
      reply(request.id, {ok: true, result: doc})
      return
    }
    if(request.cmd === "dispose") {
      session?.dispose()
      session = null
      await dom.close()
      reply(request.id, {ok: true})
      return
    }
    reply(request.id, {ok: false, error: `Unknown worker command: ${String(request.cmd)}`})
  }
  catch(error) {
    reply(request.id, {ok: false, error: error instanceof Error ? error.message : String(error)})
  }
})
