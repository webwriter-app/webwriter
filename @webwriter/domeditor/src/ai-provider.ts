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
}

export type AIProviderCredentialStatus = "not-required" | "available" | "locked" | "missing"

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
export const AI_PROVIDER_PRESET_CHOICES = ["openai", "claude", "gemini", "mistral", "deepseek", "xai", "openrouter", "ollama", "custom"] as const satisfies readonly AIProviderPreset[]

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

/** Pick a sensible everyday model from a provider's list: its main chat family,
 * a stable release in the balanced tier (Sonnet, Flash, Medium) rather than the
 * premium or smallest tier, a "-latest" alias where offered, then the newest version. */
export function recommendAIModel(models: readonly string[]) {
  if(models.includes("openrouter/auto")) return "openrouter/auto"
  const candidates = models.filter(model => !specialisedModel.test(model.toLowerCase()))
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

export class AIProviderStore extends EventTarget {
  readonly vault: AIKeyVault
  private providerList: AIProviderConfig[] = []
  private selectedProviderId: string | null = null

  constructor(private readonly storage: Storage | null = safeLocalStorage()) {
    super()
    this.vault = new AIKeyVault(storage)
    this.load()
  }

  private load() {
    const parsed = parseStorage<unknown>(this.storage, AI_PROVIDERS_STORAGE_KEY, {})
    if(!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.providers)) return
    this.providerList = parsed.providers.flatMap(provider => {
      const normalized = storedProvider(provider)
      return normalized ? [normalized] : []
    })
    const active = typeof parsed.activeProviderId === "string" ? parsed.activeProviderId : null
    this.selectedProviderId = this.providerList.some(provider => provider.id === active)
      ? active
      : this.providerList[0]?.id ?? null
  }

  private persist() {
    const value: PersistedProviders = {
      version: 1,
      activeProviderId: this.selectedProviderId,
      providers: this.providerList,
    }
    writeStorage(this.storage, AI_PROVIDERS_STORAGE_KEY, value)
  }

  private notify() {
    this.dispatchEvent(new Event("change"))
  }

  get providers() {
    return this.providerList.map(provider => ({...provider, models: [...provider.models]}))
  }

  get activeProviderId() {
    return this.selectedProviderId
  }

  get activeProvider() {
    return this.providerList.find(provider => provider.id === this.selectedProviderId)
  }

  provider(providerId: string) {
    return this.providerList.find(provider => provider.id === providerId)
  }

  /** Saving a provider with a different endpoint origin forgets its key, so a
   * key entered for one host is never sent to another. */
  upsert(provider: AIProviderConfig, activate = true) {
    const normalized = normalizeAIProvider(provider)
    const previous = this.provider(normalized.id)
    const previousList = this.providerList
    const previousSelected = this.selectedProviderId
    const index = this.providerList.findIndex(candidate => candidate.id === normalized.id)
    this.providerList = index < 0
      ? [...this.providerList, normalized]
      : this.providerList.map(candidate => candidate.id === normalized.id ? normalized : candidate)
    if(activate || !this.selectedProviderId) this.selectedProviderId = normalized.id
    try {
      this.persist()
    }
    catch(error) {
      this.providerList = previousList
      this.selectedProviderId = previousSelected
      throw error
    }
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
    this.providerList = this.providerList.filter(provider => provider.id !== providerId)
    if(this.selectedProviderId === providerId) this.selectedProviderId = this.providerList[0]?.id ?? null
    try {
      this.persist()
    }
    catch(error) {
      this.providerList = previousList
      this.selectedProviderId = previousSelected
      this.notify()
      throw error
    }
    this.notify()
  }

  setActive(providerId: string) {
    if(!this.providerList.some(provider => provider.id === providerId)) return
    const previousSelected = this.selectedProviderId
    this.selectedProviderId = providerId
    try {
      this.persist()
    }
    catch(error) {
      this.selectedProviderId = previousSelected
      throw error
    }
    this.notify()
  }

  credentialStatus(provider: AIProviderConfig): AIProviderCredentialStatus {
    if(provider.auth === "none") return "not-required"
    if(this.vault.get(provider.id)) return "available"
    if(this.vault.hasEncrypted(provider.id)) return "locked"
    return "missing"
  }

  keyFor(provider: AIProviderConfig) {
    return provider.auth === "none" ? "" : this.vault.get(provider.id)
  }
}
