import {isWithinBaseURL} from "./url-input.js"

export {isWithinBaseURL} from "./url-input.js"

/** `device` keeps the key in this browser's application-origin storage;
 * `memory` forgets it with the tab; `encrypted` needs a passphrase after reload. */
export type AIKeyMode = "device" | "memory" | "encrypted"
export type AIProviderAuth = "bearer" | "api-key" | "x-api-key" | "none"
export type AIEffort = "low" | "medium" | "high"
export const DEFAULT_AI_EFFORT: AIEffort = "medium"
const isAIEffort = (value: unknown): value is AIEffort => value === "low" || value === "medium" || value === "high"
export type AIProviderPreset = "openai" | "claude" | "gemini" | "mistral" | "deepseek" | "xai" | "openrouter" | "ollama" | "lm-studio" | "custom"

export type AIProviderConfig = {
  id: string
  name: string
  preset: AIProviderPreset
  baseUrl: string
  auth: AIProviderAuth
  keyMode: AIKeyMode
  models: string[]
  defaultModel: string
  customInstructions?: string
  /** Effort the AI bar starts with for a model; absent models use DEFAULT_AI_EFFORT. */
  modelEfforts?: Record<string, AIEffort>
  /** Offered by the signed-in cloud service (AIProviderStore.connectBackend): read-only, kept in
   * memory only, and run by the service with its own key. */
  managed?: "backend"
  /** A managed provider's endpoint on the cloud service's API, which forwards to `baseUrl`. */
  inferenceUrl?: string
  /** Optional, authenticated read-only teaching dataset on the same cloud API. */
  datasetLookupUrl?: string
  /** Whether the cloud service has a key for a managed provider. */
  credentialStatus?: AIProviderCredentialStatus
}

export type AIProviderCredentialStatus = "not-required" | "available" | "locked" | "missing"
const isCredentialStatus = (value: unknown): value is AIProviderCredentialStatus =>
  value === "not-required" || value === "available" || value === "locked" || value === "missing"

type PersistedProviders = {
  version: 1
  activeProviderId: string | null
  providers: AIProviderConfig[]
}

type EncryptedSecret = {
  version: 1
  algorithm: "AES-GCM"
  iterations: number
  salt: string
  iv: string
  ciphertext: string
}

type PersistedSecrets = Record<string, EncryptedSecret>

export const AI_PROVIDERS_STORAGE_KEY = "webwriter.ai.providers.v1"
export const AI_KEYS_STORAGE_KEY = "webwriter.ai.keys.v1"
export const AI_DEVICE_KEYS_STORAGE_KEY = "webwriter.ai.device-keys.v1"
/** Application behavior lives in the client; this field is only extra preferences. */
export const DEFAULT_AI_INSTRUCTIONS = ""

type AIProviderPresetDefinition = {
  name: string
  baseUrl: string
  auth: AIProviderAuth
  /** Where the user creates an API key for this provider. */
  keyUrl?: string
}

/** Every preset speaks the OpenAI chat-completions protocol and accepts
 * browser (CORS) requests, so the editor calls it directly with the user's key.
 * Models come from the provider's `/models` list, never from built-in defaults. */
export const AI_PROVIDER_PRESETS: Record<AIProviderPreset, AIProviderPresetDefinition> = {
  openai: {name: "OpenAI", baseUrl: "https://api.openai.com/v1", auth: "bearer", keyUrl: "https://platform.openai.com/api-keys"},
  claude: {name: "Claude", baseUrl: "https://api.anthropic.com/v1", auth: "x-api-key", keyUrl: "https://platform.claude.com/settings/keys"},
  gemini: {name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", auth: "bearer", keyUrl: "https://aistudio.google.com/apikey"},
  mistral: {name: "Mistral", baseUrl: "https://api.mistral.ai/v1", auth: "bearer", keyUrl: "https://console.mistral.ai/api-keys"},
  deepseek: {name: "DeepSeek", baseUrl: "https://api.deepseek.com", auth: "bearer", keyUrl: "https://platform.deepseek.com/api_keys"},
  xai: {name: "xAI", baseUrl: "https://api.x.ai/v1", auth: "bearer", keyUrl: "https://console.x.ai/"},
  openrouter: {name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", auth: "bearer", keyUrl: "https://openrouter.ai/settings/keys"},
  ollama: {name: "Ollama", baseUrl: "http://localhost:11434/v1", auth: "none"},
  "lm-studio": {name: "LM Studio", baseUrl: "http://localhost:1234/v1", auth: "none"},
  custom: {name: "Custom endpoint", baseUrl: "http://localhost:8080/v1", auth: "bearer"},
}

/** Presets offered in settings, in display order. */
/** DeepSeek comes first: it is the model WebWriter is tuned and benchmarked for. */
export const AI_PROVIDER_PRESET_CHOICES = ["deepseek", "openai", "claude", "gemini", "mistral", "xai", "openrouter", "ollama", "custom"] as const satisfies readonly AIProviderPreset[]

const isAIProviderPreset = (value: unknown): value is AIProviderPreset =>
  typeof value === "string" && Object.hasOwn(AI_PROVIDER_PRESETS, value)

const keyMode = (value: unknown): AIKeyMode => value === "device" || value === "encrypted" ? value : "memory"

/** A saved key belongs to the endpoint origin it was entered for. */
export function aiEndpointOrigin(baseUrl: string) {
  try { return new URL(baseUrl).origin }
  catch { return "" }
}

/** Headers a provider needs beyond authentication for direct browser requests. */
export function aiProviderRequestHeaders(provider: Pick<AIProviderConfig, "baseUrl">): Record<string, string> {
  let hostname = ""
  try { hostname = new URL(provider.baseUrl).hostname }
  catch { return {} }
  // Anthropic answers CORS preflights only when the caller opts in explicitly.
  return hostname === "api.anthropic.com"
    ? {"anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true"}
    : {}
}

const encryptionIterations = 310_000
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

const arrayBuffer = (bytes: Uint8Array) => bytes.buffer.slice(
  bytes.byteOffset,
  bytes.byteOffset + bytes.byteLength,
) as ArrayBuffer

const safeLocalStorage = () => {
  try {
    return globalThis.localStorage ?? null
  }
  catch {
    return null
  }
}

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = ""
  for(const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

const base64ToBytes = (value: string) => {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for(let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

const parseStorage = <T>(storage: Storage | null, key: string, fallback: T): T => {
  if(!storage) return fallback
  try {
    const serialized = storage.getItem(key)
    return serialized ? JSON.parse(serialized) as T : fallback
  }
  catch {
    return fallback
  }
}

const writeStorage = (storage: Storage | null, key: string, value: unknown) => {
  if(!storage) return
  storage.setItem(key, JSON.stringify(value))
}

const randomId = () => globalThis.crypto?.randomUUID?.()
  ?? `ai-provider-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

const uniqueModels = (models: Iterable<string>) => [...new Set(
  [...models].map(model => model.trim()).filter(Boolean),
)]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value)

const validBaseUrl = (value: string) => {
  const url = new URL(value)
  if(url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError("The endpoint must use HTTP or HTTPS")
  }
  if(url.username || url.password) throw new TypeError("Endpoint URLs cannot contain credentials")
  url.hash = ""
  url.search = ""
  return url.toString().replace(/\/$/, "")
}

export const normalizeAIProvider = (value: AIProviderConfig): AIProviderConfig => {
  const id = value.id.trim() || randomId()
  const name = value.name.trim()
  if(!name) throw new TypeError("Enter a provider name")
  const baseUrl = validBaseUrl(value.baseUrl.trim())
  const models = uniqueModels(value.models)
  const defaultModel = value.defaultModel.trim() || models[0] || ""
  if(defaultModel && !models.includes(defaultModel)) models.unshift(defaultModel)
  const customInstructions = value.customInstructions?.trim()
  const modelEfforts = Object.fromEntries(Object.entries(isRecord(value.modelEfforts) ? value.modelEfforts : {})
    .filter(([model, effort]) => models.includes(model) && isAIEffort(effort) && effort !== DEFAULT_AI_EFFORT))
  // Only providers a cloud service offers carry its endpoint and credential status.
  const managed = value.managed === "backend"
  const inferenceUrl = managed && typeof value.inferenceUrl === "string" && value.inferenceUrl.trim()
    ? validBaseUrl(value.inferenceUrl.trim())
    : undefined
  const credentialStatus = managed && isCredentialStatus(value.credentialStatus) ? value.credentialStatus : undefined
  return {
    id,
    name,
    preset: isAIProviderPreset(value.preset) ? value.preset : "custom",
    baseUrl,
    auth: value.auth === "none" || value.auth === "api-key" || value.auth === "x-api-key"
      ? value.auth
      : "bearer",
    keyMode: keyMode(value.keyMode),
    models,
    defaultModel,
    ...(customInstructions ? {customInstructions} : {}),
    ...(Object.keys(modelEfforts).length ? {modelEfforts} : {}),
    ...(managed ? {managed: "backend" as const} : {}),
    ...(inferenceUrl ? {inferenceUrl} : {}),
    ...(managed && value.datasetLookupUrl ? {datasetLookupUrl: validBaseUrl(value.datasetLookupUrl)} : {}),
    ...(credentialStatus ? {credentialStatus} : {}),
  }
}

export const aiModelEffort = (provider: Pick<AIProviderConfig, "modelEfforts">, model: string): AIEffort =>
  provider.modelEfforts?.[model] ?? DEFAULT_AI_EFFORT

// Not chat models, or specialised ones a document editor should not default to.
const specialisedModel = /embed|tts|whisper|transcri|speech|audio|realtime|dall-e|image|imagen|veo|video|moderation|search|deep-research|ocr|rerank|guard|computer-use|code|robotics|aqa|learnlm|native-audio|\b(babbage|davinci|curie|ada)\b/
// Whole words: "latest" must not count as "test".
const unstableModel = /preview|\bexp(erimental)?\b|\bbeta\b|\balpha\b|\btest\b|deprecated/
const balancedTier = /sonnet|flash(?!-lite)|medium|fast/
const premiumTier = /opus|fable|mythos|\bpro\b|ultra|large|\bmax\b|heavy|reasoner/
const smallTier = /haiku|lite|nano|mini|tiny|small/
// Leading numbers are versions; 4+ digit runs are snapshot dates and "8b"-style parameter counts are sizes.
const modelVersion = (id: string) => [...id.replaceAll(/\d+(\.\d+)?b\b/g, "").matchAll(/\d+/g)].map(match => Number(match[0])).filter(number => number < 1000)
const modelDate = (id: string) => Math.max(0, ...[...id.matchAll(/\d{4,8}/g)].map(match => Number(match[0])))
const modelFamily = (id: string) => /^(?:[^/]+\/)?([a-z]+)/.exec(id)?.[1] ?? ""
const compareNumbers = (left: number[], right: number[]) => {
  for(let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? -1) - (right[index] ?? -1)
    if(difference) return difference
  }
  return 0
}

/** Whether a provider-listed model is intended for conversational document editing. */
export const isAIChatModel = (model: string) => !specialisedModel.test(model.toLowerCase())

const modelDisplayWords = new Map([
  ["chatgpt", "ChatGPT"],
  ["deepseek", "DeepSeek"],
  ["gpt", "GPT"],
  ["oss", "OSS"],
])

const formatModelWords = (text: string) =>
  (text.match(/(?:chat)?gpt-\d[\da-z.]*|\d{4}-\d{2}-\d{2}|[^-_\s]+/gi) ?? []).map(word => {
    const [prefix, version] = word.toLowerCase().split("-")
    const brand = modelDisplayWords.get(prefix)
    if(brand) return version ? `${brand}-${version}` : brand
    if(/^o\d+$/i.test(word)) return word.toLowerCase()
    if(/^\d+(?:\.\d+)?b$/i.test(word)) return word.toUpperCase()
    return word[0].toUpperCase() + word.slice(1)
  }).join(" ")

/** Format model IDs for display while preserving release and variant details. */
export function aiModelDisplayName(model: string) {
  const [name, tag] = model.slice(model.lastIndexOf("/") + 1).split(/:(.*)/s)
  const label = formatModelWords(name
    .replace(/^claude-(\d+(?:-\d+)?)-(sonnet|haiku|opus)(?=-|$)/i, "claude-$2-$1")
    .replace(/^(claude-(?:sonnet|haiku|opus))-(\d{1,2})-(\d{1,2})(?=-|$)/i, "$1-$2.$3")
    .replace(/^(gemma|llama|phi|qwen)(?=\d)/i, "$1-"))
  const variant = tag && formatModelWords(tag)
  return label && variant ? `${label} (${variant})` : label || model
}

/** Sort compatible models with stable releases first, then by newest version/date. */
export function sortAIChatModels(models: readonly string[]) {
  return models.filter(isAIChatModel).sort((left, right) => {
    const leftId = left.toLowerCase(), rightId = right.toLowerCase()
    return Number(unstableModel.test(leftId)) - Number(unstableModel.test(rightId))
      || compareNumbers(modelVersion(rightId), modelVersion(leftId))
      || modelDate(right) - modelDate(left)
      || left.localeCompare(right)
  })
}

/** Keep distinct model variants and local tags separate while folding older releases
 * and dated snapshots of each variant. Keep the vendor prefix on aggregators. */
export function splitAIChatModelVersions(models: readonly string[]) {
  const sorted = sortAIChatModels(models)
  const latest = new Map<string, {model: string, version: number[], rank: number}>()
  for(const model of sorted) {
    const id = model.toLowerCase()
    const start = id.lastIndexOf("/") + 1
    const [name, tag] = id.slice(start).split(/:(.*)/s)
    const release = name.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "")
      .replace(/-(?:preview|exp)(?:-\d{2}-(?:\d{2}|\d{4}))?$/, "")
    const variant = release.replace(/-latest$/, "")
      .replace(/(^|[-_])v?\d+(?:[.-]\d+)*(?=$|[-_])/g, "$1")
      .replace(/(?<=[a-z])\d+(?:\.\d+)*(?=$|[-_])/g, "")
      .replace(/[-_](?=[-_]|$)/g, "")
    const key = id.slice(0, start) + (variant || release) + (tag && tag !== "latest" ? `:${tag}` : "")
    const version = modelVersion(release)
    // A latest alias follows releases. For the same release, prefer its stable alias to a snapshot.
    const rank = /-latest$/.test(name) || tag === "latest" ? 3 : unstableModel.test(name) ? 0 : name === release ? 2 : 1
    const current = latest.get(key)
    const order = current ? Number(rank === 3 && !version.length) - Number(current.rank === 3 && !current.version.length)
      || compareNumbers(version, current.version) || rank - current.rank : 1
    if(order > 0) latest.set(key, {model, version, rank})
  }
  const visible = new Set([...latest.values()].map(({model}) => model))
  return {current: sorted.filter(model => visible.has(model)), older: sorted.filter(model => !visible.has(model))}
}

/** DeepSeek V4 and later, WebWriter's flagship, under any provider's naming (deepseek-v4-flash, deepseek/deepseek-v4.1-flash). */
const flagshipModel = (model: string) => Number(/deepseek[\w./-]*?\bv(\d+)/i.exec(model)?.[1] ?? 0) >= 4

/** Pick a sensible everyday model from a provider's list: WebWriter's flagship DeepSeek where the provider offers it,
 * otherwise its main chat family; a stable release in the balanced tier (Sonnet, Flash, Medium) rather than the
 * premium or smallest tier, a "-latest" alias where offered, then the newest version. */
export function recommendAIModel(models: readonly string[]) {
  const flagship = models.filter(model => isAIChatModel(model) && flagshipModel(model))
  if(!flagship.length && models.includes("openrouter/auto")) return "openrouter/auto"
  const candidates = flagship.length ? flagship : models.filter(isAIChatModel)
  if(!candidates.length) return models[0] ?? ""
  const families = new Map<string, number>()
  for(const model of candidates) families.set(modelFamily(model.toLowerCase()), (families.get(modelFamily(model.toLowerCase())) ?? 0) + 1)
  const mainFamily = [...families].sort((left, right) => right[1] - left[1])[0][0]
  const rank = (model: string) => {
    const id = model.toLowerCase()
    return [
      modelFamily(id) === mainFamily ? 1 : 0,
      unstableModel.test(id) ? 0 : 1,
      balancedTier.test(id) ? 3 : premiumTier.test(id) || smallTier.test(id) ? 1 : 2,
      /latest/.test(id) ? 1 : 0,
    ]
  }
  return [...candidates].sort((left, right) =>
    compareNumbers(rank(right), rank(left))
    || compareNumbers(modelVersion(right.toLowerCase()), modelVersion(left.toLowerCase()))
    || modelDate(right) - modelDate(left)
    || left.length - right.length
    || left.localeCompare(right))[0]
}

const storedProvider = (value: unknown): AIProviderConfig | null => {
  if(!isRecord(value)) return null
  try {
    return normalizeAIProvider({
      id: typeof value.id === "string" ? value.id : "",
      name: typeof value.name === "string" ? value.name : "",
      preset: typeof value.preset === "string" ? value.preset as AIProviderPreset : "custom",
      baseUrl: typeof value.baseUrl === "string" ? value.baseUrl : "",
      auth: value.auth === "none" || value.auth === "api-key" || value.auth === "x-api-key"
        ? value.auth
        : "bearer",
      keyMode: keyMode(value.keyMode),
      models: Array.isArray(value.models) ? value.models.filter(model => typeof model === "string") : [],
      defaultModel: typeof value.defaultModel === "string" ? value.defaultModel : "",
      customInstructions: typeof value.customInstructions === "string" ? value.customInstructions : undefined,
      modelEfforts: isRecord(value.modelEfforts) ? value.modelEfforts as Record<string, AIEffort> : undefined,
    })
  }
  catch {
    return null
  }
}

export function createAIProvider(preset: AIProviderPreset): AIProviderConfig {
  const {name, baseUrl, auth} = AI_PROVIDER_PRESETS[isAIProviderPreset(preset) ? preset : "custom"]
  return {
    id: randomId(),
    name,
    preset: isAIProviderPreset(preset) ? preset : "custom",
    baseUrl,
    auth,
    keyMode: "device",
    models: [],
    defaultModel: "",
    customInstructions: DEFAULT_AI_INSTRUCTIONS,
  }
}

/** API keys stay in the application window. Editor and preview frames run on a
 * separate origin (frame-origins.ts), so documents and widgets cannot read this
 * storage, and providers are called from this window rather than from a frame. */
export class AIKeyVault {
  private readonly unlocked = new Map<string, string>()

  constructor(private readonly storage: Storage | null = safeLocalStorage()) {}

  private records() {
    const parsed = parseStorage<unknown>(this.storage, AI_KEYS_STORAGE_KEY, {})
    if(!isRecord(parsed)) return {} as PersistedSecrets
    return Object.fromEntries(Object.entries(parsed).filter(([, record]) => {
      if(!isRecord(record)) return false
      return record.version === 1
        && record.algorithm === "AES-GCM"
        && typeof record.iterations === "number"
        && typeof record.salt === "string"
        && typeof record.iv === "string"
        && typeof record.ciphertext === "string"
    })) as PersistedSecrets
  }

  private writeRecords(records: PersistedSecrets) {
    writeStorage(this.storage, AI_KEYS_STORAGE_KEY, records)
  }

  private deviceKeys() {
    const parsed = parseStorage<unknown>(this.storage, AI_DEVICE_KEYS_STORAGE_KEY, {})
    if(!isRecord(parsed)) return {} as Record<string, string>
    return Object.fromEntries(Object.entries(parsed)
      .filter(([, value]) => typeof value === "string" && value)) as Record<string, string>
  }

  private async deriveKey(passphrase: string, salt: Uint8Array, iterations: number) {
    if(!globalThis.crypto?.subtle) throw new Error("Encrypted key storage is unavailable in this browser")
    const material = await globalThis.crypto.subtle.importKey(
      "raw",
      textEncoder.encode(passphrase),
      "PBKDF2",
      false,
      ["deriveKey"],
    )
    return globalThis.crypto.subtle.deriveKey(
      {name: "PBKDF2", hash: "SHA-256", salt: arrayBuffer(salt), iterations},
      material,
      {name: "AES-GCM", length: 256},
      false,
      ["encrypt", "decrypt"],
    )
  }

  get(providerId: string): string | undefined {
    return this.unlocked.get(providerId) ?? this.deviceKeys()[providerId]
  }

  hasDevice(providerId: string) {
    return providerId in this.deviceKeys()
  }

  /** Save the key in this browser until the user removes it. */
  setDevice(providerId: string, secret: string) {
    const value = secret.trim()
    if(!value) throw new TypeError("Enter an API key")
    if(!this.storage) throw new Error("This browser cannot save the key. Choose “This tab only” instead.")
    writeStorage(this.storage, AI_DEVICE_KEYS_STORAGE_KEY, {...this.deviceKeys(), [providerId]: value})
    this.unlocked.delete(providerId)
  }

  removeDevice(providerId: string) {
    const keys = this.deviceKeys()
    if(!(providerId in keys)) return
    delete keys[providerId]
    writeStorage(this.storage, AI_DEVICE_KEYS_STORAGE_KEY, keys)
  }

  hasEncrypted(providerId: string) {
    return providerId in this.records()
  }

  setMemory(providerId: string, secret: string) {
    const value = secret.trim()
    if(value) this.unlocked.set(providerId, value)
    else this.unlocked.delete(providerId)
  }

  async setEncrypted(providerId: string, secret: string, passphrase: string) {
    const value = secret.trim()
    if(!value) throw new TypeError("Enter an API key")
    if(passphrase.length < 8) throw new TypeError("Use a passphrase with at least 8 characters")
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
    const key = await this.deriveKey(passphrase, salt, encryptionIterations)
    const encrypted = await globalThis.crypto.subtle.encrypt(
      {name: "AES-GCM", iv: arrayBuffer(iv)},
      key,
      arrayBuffer(textEncoder.encode(value)),
    )
    const records = this.records()
    records[providerId] = {
      version: 1,
      algorithm: "AES-GCM",
      iterations: encryptionIterations,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(encrypted)),
    }
    this.writeRecords(records)
    this.unlocked.set(providerId, value)
  }

  async unlock(providerId: string, passphrase: string) {
    const record = this.records()[providerId]
    if(!record) throw new Error("No encrypted API key is stored for this provider")
    try {
      const salt = base64ToBytes(record.salt)
      const iv = base64ToBytes(record.iv)
      const ciphertext = base64ToBytes(record.ciphertext)
      const key = await this.deriveKey(passphrase, salt, record.iterations)
      const decrypted = await globalThis.crypto.subtle.decrypt(
        {name: "AES-GCM", iv: arrayBuffer(iv)},
        key,
        arrayBuffer(ciphertext),
      )
      const value = textDecoder.decode(decrypted)
      this.unlocked.set(providerId, value)
      return value
    }
    catch {
      throw new Error("The passphrase is incorrect or the stored key is damaged")
    }
  }

  lock(providerId: string) {
    this.unlocked.delete(providerId)
  }

  removeEncrypted(providerId: string) {
    const records = this.records()
    if(!(providerId in records)) return
    delete records[providerId]
    this.writeRecords(records)
  }

  remove(providerId: string) {
    this.unlocked.delete(providerId)
    this.removeEncrypted(providerId)
    this.removeDevice(providerId)
  }
}

/** A provider a cloud service offers, or null when it is unusable: it needs an ID and an endpoint. */
const offeredProvider = (value: unknown): AIProviderConfig | null => {
  if(!isRecord(value) || typeof value.id !== "string" || !value.id.trim()) return null
  const provider = storedProvider(value)
  if(!provider) return null
  try {
    const managed = normalizeAIProvider({
      ...provider,
      managed: "backend",
      inferenceUrl: typeof value.inferenceUrl === "string" ? value.inferenceUrl : undefined,
      datasetLookupUrl: typeof value.datasetLookupUrl === "string" ? value.datasetLookupUrl : undefined,
      credentialStatus: isCredentialStatus(value.credentialStatus) ? value.credentialStatus : undefined,
    })
    return managed.inferenceUrl ? managed : null
  }
  catch {
    return null
  }
}

/** What AIProviderStore.connectBackend needs from a signed-in cloud service (BackendClient). */
export type AIProviderBackend = {
  readonly apiBaseUrl: string
  listAIProviders(): Promise<{providers: unknown[], activeProviderId: string | null}>
  /** Signs requests to the service's own API (BackendClient.authorizedFetch). */
  readonly authorizedFetch: typeof globalThis.fetch
}

/**
 * The user's own providers, saved in this browser, and the providers the signed-in cloud
 * service offers (`managed: "backend"`). Those are read-only and kept in memory only: they are
 * never written to storage, their requests go to the service, which holds their key, and they
 * are gone when the service disconnects.
 */
export class AIProviderStore extends EventTarget {
  readonly vault: AIKeyVault
  private providerList: AIProviderConfig[] = []
  private selectedProviderId: string | null = null
  /** The user's last choice, which is saved; it may name a managed provider of an earlier sign-in. */
  private chosenProviderId: string | null = null
  /** Whether the user picked a provider since the page loaded. */
  private chosenInSession = false
  private managedList: AIProviderConfig[] = []
  private backend: AIProviderBackend | null = null
  private backendSequence = 0

  constructor(private readonly storage: Storage | null = safeLocalStorage()) {
    super()
    this.vault = new AIKeyVault(storage)
    this.load()
  }

  private load() {
    const parsed = parseStorage<unknown>(this.storage, AI_PROVIDERS_STORAGE_KEY, {})
    if(!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.providers)) return
    // Stored providers are always the user's own, whatever they claim.
    this.providerList = parsed.providers.flatMap(provider => {
      const normalized = storedProvider(provider)
      return normalized ? [normalized] : []
    })
    const active = typeof parsed.activeProviderId === "string" ? parsed.activeProviderId : null
    this.chosenProviderId = active
    this.selectedProviderId = this.providerList.some(provider => provider.id === active)
      ? active
      : this.providerList[0]?.id ?? null
  }

  private persist() {
    const value: PersistedProviders = {
      version: 1,
      activeProviderId: this.chosenProviderId,
      providers: this.providerList,
    }
    writeStorage(this.storage, AI_PROVIDERS_STORAGE_KEY, value)
  }

  private notify() {
    this.dispatchEvent(new Event("change"))
  }

  /** The user's own providers, then the cloud service's. */
  get providers() {
    return [...this.providerList, ...this.managedList].map(provider => ({...provider, models: [...provider.models]}))
  }

  get activeProviderId() {
    return this.selectedProviderId
  }

  get activeProvider() {
    return this.selectedProviderId === null ? undefined : this.provider(this.selectedProviderId)
  }

  provider(providerId: string) {
    return this.providerList.find(provider => provider.id === providerId) ?? this.managedProvider(providerId)
  }

  private managedProvider(providerId: string) {
    return this.managedList.find(provider => provider.id === providerId)
  }

  /** The host of the signed-in cloud service whose providers are listed, if any. */
  get backendHost() {
    if(!this.backend) return ""
    try { return new URL(this.backend.apiBaseUrl).host }
    catch { return "" }
  }

  /**
   * Lists the cloud service's providers next to the user's own. The service's active provider
   * becomes active when the user has no usable provider of their own and has not picked one;
   * a provider the user picked, also a managed one of an earlier sign-in, stays active.
   */
  async connectBackend(backend: AIProviderBackend) {
    const sequence = ++this.backendSequence
    if(this.backend !== backend) this.dropBackend()
    let collection: Awaited<ReturnType<AIProviderBackend["listAIProviders"]>>
    try {
      collection = await backend.listAIProviders()
    }
    catch(error) {
      if(sequence === this.backendSequence) this.dropBackend()
      throw error
    }
    if(sequence !== this.backendSequence) return
    const offered = new Map<string, AIProviderConfig>()
    for(const value of Array.isArray(collection?.providers) ? collection.providers : []) {
      const provider = offeredProvider(value)
      // Requests may only go to the service's own API, where its token signs them, and a
      // provider of the user's own is never replaced.
      if(!provider || !isWithinBaseURL(provider.inferenceUrl!, backend.apiBaseUrl) || offered.has(provider.id)
        || this.providerList.some(candidate => candidate.id === provider.id)) continue
      if(provider.datasetLookupUrl && !isWithinBaseURL(provider.datasetLookupUrl, backend.apiBaseUrl)) delete provider.datasetLookupUrl
      offered.set(provider.id, provider)
    }
    this.backend = backend
    this.managedList = [...offered.values()]
    const serviceActive = typeof collection?.activeProviderId === "string" ? collection.activeProviderId : null
    const isManaged = (id: string | null): id is string => id !== null && offered.has(id)
    const local = this.providerList.find(provider => provider.id === this.selectedProviderId)
    this.selectedProviderId = isManaged(this.chosenProviderId) ? this.chosenProviderId
      : local && (this.chosenInSession || this.usable(local)) ? local.id
      : isManaged(serviceActive) ? serviceActive
      : this.managedList[0]?.id ?? local?.id ?? this.providerList[0]?.id ?? null
    this.notify()
  }

  /** Drops the cloud service's providers, when the service signs out or its session ends. */
  disconnectBackend() {
    this.backendSequence++
    this.dropBackend()
  }

  private dropBackend() {
    if(!this.backend && !this.managedList.length) return
    const managedSelected = this.managedList.some(provider => provider.id === this.selectedProviderId)
    this.backend = null
    this.managedList = []
    if(managedSelected) {
      this.selectedProviderId = this.providerList.some(provider => provider.id === this.chosenProviderId)
        ? this.chosenProviderId
        : this.providerList[0]?.id ?? null
    }
    this.notify()
  }

  /** Whether a provider of the user's own can run requests now. */
  private usable(provider: AIProviderConfig) {
    const status = this.credentialStatus(provider)
    return provider.models.length > 0 && (status === "available" || status === "not-required")
  }

  /** A refreshed model list of a managed provider, kept in memory like the provider. */
  updateManagedModels(providerId: string, models: string[]) {
    const current = this.managedProvider(providerId)
    if(!current) return
    const updated = normalizeAIProvider({
      ...current,
      models,
      defaultModel: models.includes(current.defaultModel) ? current.defaultModel : recommendAIModel(models),
    })
    this.managedList = this.managedList.map(provider => provider.id === providerId ? updated : provider)
    this.notify()
  }

  /** Saving a provider with a different endpoint origin forgets its key, so a
   * key entered for one host is never sent to another. */
  upsert(provider: AIProviderConfig, activate = true) {
    const normalized = normalizeAIProvider(provider)
    if(normalized.managed || this.managedProvider(normalized.id)) {
      throw new TypeError("The cloud service provides this provider; it cannot be changed here.")
    }
    const previous = this.provider(normalized.id)
    const previousList = this.providerList
    const previousSelected = this.selectedProviderId
    const previousChosen = this.chosenProviderId
    const index = this.providerList.findIndex(candidate => candidate.id === normalized.id)
    this.providerList = index < 0
      ? [...this.providerList, normalized]
      : this.providerList.map(candidate => candidate.id === normalized.id ? normalized : candidate)
    if(activate || !this.selectedProviderId) {
      this.selectedProviderId = normalized.id
      this.chosenProviderId = normalized.id
    }
    try {
      this.persist()
    }
    catch(error) {
      this.providerList = previousList
      this.selectedProviderId = previousSelected
      this.chosenProviderId = previousChosen
      throw error
    }
    if(activate) this.chosenInSession = true
    try {
      if(previous && aiEndpointOrigin(previous.baseUrl) !== aiEndpointOrigin(normalized.baseUrl)) this.vault.remove(normalized.id)
    }
    finally { this.notify() }
    return normalized
  }

  remove(providerId: string) {
    if(!this.providerList.some(provider => provider.id === providerId)) return
    // Forget the key first: a provider without a key is harmless, whereas a
    // saved key whose provider is gone could no longer be removed in settings.
    this.vault.remove(providerId)
    const previousList = this.providerList
    const previousSelected = this.selectedProviderId
    const previousChosen = this.chosenProviderId
    this.providerList = this.providerList.filter(provider => provider.id !== providerId)
    if(this.selectedProviderId === providerId) {
      this.selectedProviderId = this.providerList[0]?.id ?? this.managedList[0]?.id ?? null
    }
    if(this.chosenProviderId === providerId) this.chosenProviderId = this.selectedProviderId
    try {
      this.persist()
    }
    catch(error) {
      this.providerList = previousList
      this.selectedProviderId = previousSelected
      this.chosenProviderId = previousChosen
      this.notify()
      throw error
    }
    this.notify()
  }

  /** The user picks a provider, their own or the cloud service's. */
  setActive(providerId: string) {
    if(!this.provider(providerId)) return
    const previousSelected = this.selectedProviderId
    const previousChosen = this.chosenProviderId
    this.selectedProviderId = providerId
    this.chosenProviderId = providerId
    try {
      this.persist()
    }
    catch(error) {
      this.selectedProviderId = previousSelected
      this.chosenProviderId = previousChosen
      throw error
    }
    this.chosenInSession = true
    this.notify()
  }

  /** A managed provider's status comes from the cloud service; one it no longer offers is missing. */
  credentialStatus(provider: AIProviderConfig): AIProviderCredentialStatus {
    if(provider.managed === "backend") {
      const offered = this.managedProvider(provider.id)
      return offered ? offered.credentialStatus ?? "available" : "missing"
    }
    if(provider.auth === "none") return "not-required"
    if(this.vault.get(provider.id)) return "available"
    if(this.vault.hasEncrypted(provider.id)) return "locked"
    return "missing"
  }

  /** The user's key for a provider; managed providers need none in the browser. */
  keyFor(provider: AIProviderConfig) {
    if(provider.managed === "backend") return ""
    return provider.auth === "none" ? "" : this.vault.get(provider.id)
  }

  /** The fetch for a provider's AI requests: a managed provider's go through the signed-in
   * cloud service, which adds its token (BackendClient.authorizedFetch). */
  fetchFor(provider: AIProviderConfig): typeof globalThis.fetch | undefined {
    return provider.managed === "backend" && this.managedProvider(provider.id) ? this.backend?.authorizedFetch : undefined
  }
}
