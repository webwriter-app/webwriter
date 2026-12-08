import {mkdir, readFile, rename, writeFile} from "node:fs/promises"
import {dirname, join} from "node:path"
import {resolvePackageDependencies, type PackageDependencyPlan} from "../package-dependencies"
import {WebWriterPackageRegistry, type WebWriterPackage} from "../packages"

export type CachedHttpResponse = {
  status: number
  ok: boolean
  contentType: string
  body: string
  cachedAt: number
}

export type HeadlessPackageCacheStats = {
  warm: boolean
  warmedPackages: string[]
  cachedPlans: number
  cachedHttp: number
  catalogCount: number
}

export type HeadlessPackageCacheOptions = {
  cacheDir?: string
  catalogTtlMs?: number
  httpTtlMs?: number
  planTtlMs?: number
  maxHttpEntries?: number
  fetcher?: typeof fetch
  resolveDependenciesFn?: typeof resolvePackageDependencies
}

type PersistedState = {
  catalog?: {fetchedAt: number, items: WebWriterPackage[]}
  plans?: Record<string, {resolvedAt: number, plan: PackageDependencyPlan}>
  http?: Record<string, CachedHttpResponse>
  warmedPackages?: string[]
}

const DEFAULT_CATALOG_TTL_MS = 60 * 60 * 1000
const DEFAULT_HTTP_TTL_MS = 24 * 60 * 60 * 1000
const DEFAULT_PLAN_TTL_MS = 24 * 60 * 60 * 1000
const DEFAULT_MAX_HTTP_ENTRIES = 500
const DEFAULT_HEADLESS_BASE_URL = "https://webwriter.local/"
const MAX_HTTP_BODY_BYTES = 2 * 1024 * 1024
const CACHEABLE_HOSTS = new Set([
  "cdn.jsdelivr.net",
  "data.jsdelivr.com",
  "registry.npmjs.org",
])

/** Normalizes public package CDN/registry URLs eligible for shared caching. */
export function isCacheablePackageUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === "https:" && CACHEABLE_HOSTS.has(parsed.hostname)
  }
  catch {
    return false
  }
}

export function dependencyPlanKey(packages: Pick<WebWriterPackage, "name" | "version">[], baseUrl: string): string {
  const normalized = [...packages]
    .map(pkg => `${pkg.name}@${pkg.version}`)
    .sort()
    .join(",")
  return `${baseUrl}|${normalized}`
}

/** Shared in-memory + disk-persisted cache for catalog, dependency plans, and public npm/jsDelivr GETs. */
export class HeadlessPackageCache {
  private readonly cacheDir?: string
  private readonly catalogTtlMs: number
  private readonly httpTtlMs: number
  private readonly planTtlMs: number
  private readonly maxHttpEntries: number
  private readonly rawFetch: typeof fetch
  private readonly resolveDependenciesFn: typeof resolvePackageDependencies

  private catalogItems: WebWriterPackage[] | null = null
  private catalogFetchedAt = 0
  private catalogInFlight: Promise<WebWriterPackage[]> | null = null

  private readonly planCache = new Map<string, {resolvedAt: number, plan: PackageDependencyPlan}>()
  private readonly planInFlight = new Map<string, Promise<PackageDependencyPlan>>()

  private readonly httpCache = new Map<string, CachedHttpResponse>()
  private readonly httpInFlight = new Map<string, Promise<CachedHttpResponse | null>>()

  private readonly warmedSet = new Set<string>()
  private loadedFromDisk = false
  private loadPromise: Promise<void> | null = null
  private persistChain: Promise<void> = Promise.resolve()
  private fetchSwapDepth = 0
  private savedGlobalFetch: typeof fetch | null = null

  constructor(options: HeadlessPackageCacheOptions = {}) {
    this.cacheDir = options.cacheDir?.trim() || undefined
    this.catalogTtlMs = options.catalogTtlMs ?? DEFAULT_CATALOG_TTL_MS
    this.httpTtlMs = options.httpTtlMs ?? DEFAULT_HTTP_TTL_MS
    this.planTtlMs = options.planTtlMs ?? DEFAULT_PLAN_TTL_MS
    this.maxHttpEntries = options.maxHttpEntries ?? DEFAULT_MAX_HTTP_ENTRIES
    this.rawFetch = options.fetcher ?? globalThis.fetch.bind(globalThis)
    this.resolveDependenciesFn = options.resolveDependenciesFn ?? resolvePackageDependencies
  }

  private stateFilePath(): string | undefined {
    return this.cacheDir ? join(this.cacheDir, "headless-cache.json") : undefined
  }

  private async ensureLoaded(): Promise<void> {
    if(this.loadedFromDisk) return
    if(!this.loadPromise) {
      this.loadPromise = this.loadFromDisk().finally(() => {
        this.loadedFromDisk = true
      })
    }
    await this.loadPromise
  }

  private async loadFromDisk(): Promise<void> {
    const file = this.stateFilePath()
    if(!file) return
    try {
      const raw = await readFile(file, "utf8")
      const parsed = JSON.parse(raw) as PersistedState
      const now = Date.now()
      if(parsed.catalog && Array.isArray(parsed.catalog.items) && now - parsed.catalog.fetchedAt < this.catalogTtlMs) {
        this.catalogItems = parsed.catalog.items
        this.catalogFetchedAt = parsed.catalog.fetchedAt
      }
      if(parsed.plans && typeof parsed.plans === "object") {
        for(const [key, entry] of Object.entries(parsed.plans)) {
          if(entry && typeof entry.resolvedAt === "number" && now - entry.resolvedAt < this.planTtlMs && entry.plan) {
            this.planCache.set(key, entry)
          }
        }
      }
      if(parsed.http && typeof parsed.http === "object") {
        for(const [key, entry] of Object.entries(parsed.http)) {
          if(entry && typeof entry.cachedAt === "number" && now - entry.cachedAt < this.httpTtlMs) {
            this.httpCache.set(key, entry)
          }
        }
      }
      for(const pkg of parsed.warmedPackages ?? []) this.warmedSet.add(pkg)
    }
    catch {
      // Cache file does not exist yet or is corrupt; start cleanly.
    }
  }

  private schedulePersist(): void {
    const file = this.stateFilePath()
    if(!file) return
    this.persistChain = this.persistChain.then(async() => {
      await mkdir(dirname(file), {recursive: true})
      const payload: PersistedState = {
        ...(this.catalogItems ? {catalog: {fetchedAt: this.catalogFetchedAt, items: this.catalogItems}} : {}),
        plans: Object.fromEntries(this.planCache),
        http: Object.fromEntries(this.httpCache),
        warmedPackages: [...this.warmedSet],
      }
      const tmp = `${file}.tmp.${process.pid}.${Date.now()}`
      await writeFile(tmp, JSON.stringify(payload), "utf8")
      await rename(tmp, file)
    }).catch(() => {})
  }

  async flush(): Promise<void> {
    await this.persistChain
  }

  /** Fetch wrapper backed by this shared HTTP cache for public npm/jsDelivr GETs. */
  readonly cachedFetch: typeof fetch = async(input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    if(method === "GET" && !headers.has("authorization") && isCacheablePackageUrl(rawUrl)) {
      const accept = headers.get("accept") ?? ""
      const cached = await this.httpGet(rawUrl, accept)
      if(cached) {
        return new Response(cached.body, {
          status: cached.status,
          headers: cached.contentType ? {"content-type": cached.contentType} : {},
        })
      }
    }
    return this.rawFetch(input, init)
  }

  peekCatalog(): WebWriterPackage[] | undefined {
    if(this.catalogItems && Date.now() - this.catalogFetchedAt < this.catalogTtlMs) {
      return this.catalogItems
    }
    return undefined
  }

  async getCatalog(): Promise<WebWriterPackage[]> {
    await this.ensureLoaded()
    const now = Date.now()
    if(this.catalogItems && now - this.catalogFetchedAt < this.catalogTtlMs) {
      return this.catalogItems
    }
    if(!this.catalogInFlight) {
      const registry = new WebWriterPackageRegistry(this.cachedFetch, "en")
      this.catalogInFlight = registry.search().then(items => {
        this.catalogItems = items
        this.catalogFetchedAt = Date.now()
        this.schedulePersist()
        return items
      }).finally(() => {
        this.catalogInFlight = null
      })
    }
    return this.catalogInFlight
  }

  async resolveDependencies(packages: WebWriterPackage[], baseUrl = DEFAULT_HEADLESS_BASE_URL): Promise<PackageDependencyPlan> {
    await this.ensureLoaded()
    if(!packages.length) return {entries: [], map: null}
    const key = dependencyPlanKey(packages, baseUrl)
    const cached = this.planCache.get(key)
    if(cached && Date.now() - cached.resolvedAt < this.planTtlMs) {
      return cached.plan
    }
    let pending = this.planInFlight.get(key)
    if(!pending) {
      pending = (async() => {
        // Intercept global fetch only while @jspm/generator runs in the main thread so its sub-fetches share httpCache.
        if(this.fetchSwapDepth === 0) {
          this.savedGlobalFetch = globalThis.fetch
          globalThis.fetch = this.cachedFetch
        }
        this.fetchSwapDepth++
        try {
          const plan = await this.resolveDependenciesFn(packages, baseUrl)
          if(plan.map !== null) {
            this.planCache.set(key, {resolvedAt: Date.now(), plan})
            this.schedulePersist()
          }
          return plan
        }
        finally {
          this.fetchSwapDepth--
          if(this.fetchSwapDepth === 0 && this.savedGlobalFetch) {
            globalThis.fetch = this.savedGlobalFetch
            this.savedGlobalFetch = null
          }
        }
      })().finally(() => {
        this.planInFlight.delete(key)
      })
      this.planInFlight.set(key, pending)
    }
    return pending
  }

  async httpGet(url: string, accept = ""): Promise<CachedHttpResponse | null> {
    if(!isCacheablePackageUrl(url)) return null
    await this.ensureLoaded()
    const cacheKey = accept ? `${accept}|${url}` : url
    const existing = this.httpCache.get(cacheKey)
    if(existing && Date.now() - existing.cachedAt < this.httpTtlMs) {
      return existing
    }
    let pending = this.httpInFlight.get(cacheKey)
    if(!pending) {
      pending = (async() => {
        try {
          const response = await this.rawFetch(url, accept ? {headers: {accept}} : undefined)
          if(!response.ok && response.status !== 404) return null
          const body = await response.text()
          if(Buffer.byteLength(body, "utf8") > MAX_HTTP_BODY_BYTES) return null
          const entry: CachedHttpResponse = {
            status: response.status,
            ok: response.ok,
            contentType: response.headers.get("content-type") ?? "",
            body,
            cachedAt: Date.now(),
          }
          if(this.httpCache.size >= this.maxHttpEntries) {
            const oldestKey = this.httpCache.keys().next().value
            if(oldestKey !== undefined) this.httpCache.delete(oldestKey)
          }
          this.httpCache.set(cacheKey, entry)
          this.schedulePersist()
          return entry
        }
        catch {
          return null
        }
      })().finally(() => {
        this.httpInFlight.delete(cacheKey)
      })
      this.httpInFlight.set(cacheKey, pending)
    }
    return pending
  }

  async warmPackages(packageNames: string[], languages: string[] = ["de", "en"]): Promise<{warmed: string[], failed: string[]}> {
    await this.ensureLoaded()
    const targets = packageNames.map(name => name.trim()).filter(Boolean)
    if(!targets.length) return {warmed: [], failed: []}

    const catalog = await this.getCatalog().catch(() => [] as WebWriterPackage[])
    const registry = new WebWriterPackageRegistry(this.cachedFetch, languages[0] ?? "de")
    const warmed: string[] = []
    const failed: string[] = []

    for(const name of targets) {
      try {
        const match = catalog.find(pkg => pkg.name === name)
        const pkg = match
          ? (match.members.length ? match : await registry.getPackage(match))
          : await registry.getLatestPackage(name)
        if(!pkg) {
          failed.push(name)
          continue
        }
        await this.resolveDependencies([pkg], DEFAULT_HEADLESS_BASE_URL).catch(err => {
          console.warn(`Warm resolveDependencies failed for ${name}:`, err)
          return null
        })
        await registry.readCustomElementsManifest(pkg).catch(() => undefined)
        await registry.readPackageReadme(pkg, {startLine: 1, lineCount: 200}).catch(() => undefined)
        await Promise.allSettled(
          pkg.members
            .filter(member => member.kind === "snippet" && member.htmlUrl)
            .map(member => this.cachedFetch(member.htmlUrl!)),
        )
        this.warmedSet.add(pkg.name)
        warmed.push(pkg.name)
      }
      catch (err) {
        console.warn(`Warm package failed for ${name}:`, err)
        failed.push(name)
      }
    }
    this.schedulePersist()
    await this.flush()
    return {warmed, failed}
  }

  stats(): HeadlessPackageCacheStats {
    return {
      warm: this.catalogItems !== null && this.warmedSet.size > 0,
      warmedPackages: [...this.warmedSet].sort(),
      cachedPlans: this.planCache.size,
      cachedHttp: this.httpCache.size,
      catalogCount: this.catalogItems?.length ?? 0,
    }
  }
}
