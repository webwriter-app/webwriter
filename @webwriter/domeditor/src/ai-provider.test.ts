// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {
  AI_DEVICE_KEYS_STORAGE_KEY,
  AI_KEYS_STORAGE_KEY,
  AI_PROVIDER_PRESET_CHOICES,
  AI_PROVIDER_PRESETS,
  AI_PROVIDERS_STORAGE_KEY,
  AIProviderStore,
  DEFAULT_AI_INSTRUCTIONS,
  isWithinBaseURL,
  type AIProviderBackend,
  aiModelDisplayName,
  aiModelEffort,
  aiProviderRequestHeaders,
  isAIChatModel,
  createAIProvider,
  recommendAIModel,
  sortAIChatModels,
  splitAIChatModelVersions,
} from "./ai-provider"

afterEach(() => localStorage.clear())

describe("AIProviderStore", () => {
  it("defaults new providers to document-editing instructions", () => {
    expect(createAIProvider("openai").customInstructions).toBe(DEFAULT_AI_INSTRUCTIONS)
  })

  it("persists provider metadata without persisting a tab-only API key", () => {
    const store = new AIProviderStore(localStorage)
    const provider = createAIProvider("openai")
    store.vault.setMemory(provider.id, "test-secret-value")
    store.upsert(provider)

    expect(localStorage.getItem(AI_PROVIDERS_STORAGE_KEY)).toContain("api.openai.com")
    expect(localStorage.getItem(AI_PROVIDERS_STORAGE_KEY)).not.toContain("test-secret-value")
    expect(localStorage.getItem(AI_KEYS_STORAGE_KEY)).toBeNull()

    const reloaded = new AIProviderStore(localStorage)
    expect(reloaded.providers).toHaveLength(1)
    expect(reloaded.keyFor(reloaded.providers[0])).toBeUndefined()
  })

  it("persists only encrypted key material and requires the passphrase after locking", async () => {
    const store = new AIProviderStore(localStorage)
    const provider = {...createAIProvider("openai"), keyMode: "encrypted" as const}
    await store.vault.setEncrypted(provider.id, "encrypted-test-secret", "correct horse battery")
    store.upsert(provider)

    const serialized = localStorage.getItem(AI_KEYS_STORAGE_KEY)!
    expect(serialized).not.toContain("encrypted-test-secret")
    expect(serialized).not.toContain("correct horse battery")
    expect(serialized).toContain("AES-GCM")

    store.vault.lock(provider.id)
    expect(store.credentialStatus(provider)).toBe("locked")
    await expect(store.vault.unlock(provider.id, "wrong passphrase")).rejects.toThrow("incorrect")
    await expect(store.vault.unlock(provider.id, "correct horse battery")).resolves.toBe("encrypted-test-secret")
    expect(store.credentialStatus(provider)).toBe("available")
  })

  it("creates, updates, selects, and deletes compatible endpoints", () => {
    const store = new AIProviderStore(localStorage)
    const local = store.upsert({...createAIProvider("ollama"), models: ["local-model"], defaultModel: "local-model"})
    const custom = store.upsert({...createAIProvider("custom"), name: "Lab", baseUrl: "https://ai.example/v1"})

    expect(store.providers.map(provider => provider.name)).toEqual(["Ollama", "Lab"])
    expect(store.activeProviderId).toBe(custom.id)

    store.setActive(local.id)
    expect(store.activeProviderId).toBe(local.id)
    store.upsert({...local, name: "Local Ollama"})
    expect(store.provider(local.id)?.name).toBe("Local Ollama")

    store.remove(local.id)
    expect(store.providers).toEqual([expect.objectContaining({id: custom.id})])
  })

  it("rolls back in-memory selection when provider persistence fails", () => {
    const storage = {
      getItem: () => null,
      setItem: () => { throw new Error("storage full") },
      removeItem: () => undefined,
      clear: () => undefined,
      key: () => null,
      length: 0,
    } as unknown as Storage
    const store = new AIProviderStore(storage)
    const provider = createAIProvider("openai")
    expect(() => store.upsert(provider)).toThrow("storage full")
    expect(store.providers).toEqual([])
    expect(store.activeProviderId).toBeNull()
  })

  it("preserves the selected provider when saving another provider's card", () => {
    const store = new AIProviderStore(localStorage)
    const first = store.upsert({...createAIProvider("custom"), name: "First"})
    const second = store.upsert({...createAIProvider("custom"), name: "Second"})
    store.upsert({...first, name: "Updated first"}, false)
    expect(store.activeProviderId).toBe(second.id)
    expect(store.provider(first.id)!.name).toBe("Updated first")
    expect(new AIProviderStore(localStorage).activeProviderId).toBe(second.id)
  })

  it("offers direct browser presets for hosted providers and Ollama", () => {
    // DeepSeek, the flagship, comes first.
    expect(AI_PROVIDER_PRESET_CHOICES).toEqual(["deepseek", "openai", "claude", "gemini", "mistral", "xai", "openrouter", "ollama", "custom"])
    expect(createAIProvider("ollama")).toEqual(expect.objectContaining({name: "Ollama", baseUrl: "http://localhost:11434/v1", auth: "none", models: []}))
    const expected = {
      openai: ["OpenAI", "https://api.openai.com/v1", "bearer"],
      claude: ["Claude", "https://api.anthropic.com/v1", "x-api-key"],
      gemini: ["Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "bearer"],
      mistral: ["Mistral", "https://api.mistral.ai/v1", "bearer"],
      deepseek: ["DeepSeek", "https://api.deepseek.com", "bearer"],
      xai: ["xAI", "https://api.x.ai/v1", "bearer"],
      openrouter: ["OpenRouter", "https://openrouter.ai/api/v1", "bearer"],
    } as const
    for(const [preset, [name, baseUrl, auth]] of Object.entries(expected)) {
      const provider = createAIProvider(preset as keyof typeof expected)
      expect(provider).toEqual(expect.objectContaining({preset, name, baseUrl, auth, keyMode: "device"}))
      // Models are loaded from the provider; presets ship none.
      expect(provider.models).toEqual([])
      expect(provider.defaultModel).toBe("")
      expect(AI_PROVIDER_PRESETS[preset as keyof typeof expected].keyUrl).toMatch(/^https:\/\//)
      // Presets survive a reload unchanged.
      const store = new AIProviderStore(localStorage)
      store.upsert(provider)
      expect(new AIProviderStore(localStorage).provider(provider.id)).toEqual(expect.objectContaining({preset, baseUrl, auth}))
    }
  })

  it("adds Anthropic's browser opt-in headers only for the Anthropic API", () => {
    expect(aiProviderRequestHeaders(createAIProvider("claude"))).toEqual({
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    })
    expect(aiProviderRequestHeaders({...createAIProvider("custom"), baseUrl: "https://api.anthropic.com/v1/"})).toHaveProperty("anthropic-dangerous-direct-browser-access", "true")
    for(const preset of ["openai", "gemini", "mistral", "deepseek", "xai", "openrouter", "ollama", "custom"] as const) {
      expect(aiProviderRequestHeaders(createAIProvider(preset))).toEqual({})
    }
    expect(aiProviderRequestHeaders({baseUrl: "https://anthropic.example/v1"})).toEqual({})
    expect(aiProviderRequestHeaders({baseUrl: "not a URL"})).toEqual({})
  })

  it("saves a key in this browser across reloads and keeps it out of provider metadata", () => {
    const store = new AIProviderStore(localStorage)
    const provider = store.upsert(createAIProvider("claude"))
    store.vault.setDevice(provider.id, " saved-test-key ")

    expect(localStorage.getItem(AI_PROVIDERS_STORAGE_KEY)).not.toContain("saved-test-key")
    expect(JSON.parse(localStorage.getItem(AI_DEVICE_KEYS_STORAGE_KEY)!)).toEqual({[provider.id]: "saved-test-key"})
    const reloaded = new AIProviderStore(localStorage)
    expect(reloaded.keyFor(reloaded.provider(provider.id)!)).toBe("saved-test-key")
    expect(reloaded.credentialStatus(provider)).toBe("available")
    expect(reloaded.vault.hasDevice(provider.id)).toBe(true)
  })

  it("forgets the key when the endpoint moves to another origin, but not for a path change", async () => {
    const store = new AIProviderStore(localStorage)
    const saved = store.upsert({...createAIProvider("custom"), baseUrl: "https://ai.example/v1"})
    const encrypted = store.upsert({...createAIProvider("custom"), keyMode: "encrypted", baseUrl: "https://ai.example/v1"})
    const memory = store.upsert({...createAIProvider("custom"), keyMode: "memory", baseUrl: "https://ai.example/v1"})
    store.vault.setDevice(saved.id, "saved-key")
    await store.vault.setEncrypted(encrypted.id, "encrypted-key", "correct horse battery")
    store.vault.setMemory(memory.id, "memory-key")

    store.upsert({...saved, baseUrl: "https://ai.example/v2"})
    expect(store.keyFor(store.provider(saved.id)!)).toBe("saved-key")

    for(const provider of [saved, encrypted, memory]) {
      store.upsert({...provider, baseUrl: "https://attacker.example/v1"})
      expect(store.credentialStatus(store.provider(provider.id)!)).toBe("missing")
    }
    store.upsert({...memory, baseUrl: "http://ai.example/v1"})
    expect(new AIProviderStore(localStorage).keyFor(store.provider(saved.id)!)).toBeUndefined()
    expect(localStorage.getItem(AI_DEVICE_KEYS_STORAGE_KEY)).not.toContain("saved-key")
    expect(localStorage.getItem(AI_KEYS_STORAGE_KEY)).not.toContain(encrypted.id)
  })

  it("rejects saving a key when the browser offers no storage", () => {
    const store = new AIProviderStore(null)
    const provider = store.upsert(createAIProvider("openai"))
    expect(() => store.vault.setDevice(provider.id, "test-key")).toThrow("This tab only")
    expect(() => store.vault.setDevice(provider.id, "  ")).toThrow("Enter an API key")
  })

  it("forgets saved, encrypted and tab-only keys when deleting a provider", async () => {
    const store = new AIProviderStore(localStorage)
    const saved = store.upsert(createAIProvider("mistral"))
    const encrypted = store.upsert({...createAIProvider("gemini"), keyMode: "encrypted"})
    const memory = store.upsert({...createAIProvider("deepseek"), keyMode: "memory"})
    store.vault.setDevice(saved.id, "saved-key")
    await store.vault.setEncrypted(encrypted.id, "encrypted-key", "correct horse battery")
    store.vault.setMemory(memory.id, "memory-key")

    for(const provider of [saved, encrypted, memory]) store.remove(provider.id)

    expect(store.providers).toEqual([])
    for(const provider of [saved, encrypted, memory]) expect(store.credentialStatus(provider)).toBe("missing")
    expect(JSON.parse(localStorage.getItem(AI_DEVICE_KEYS_STORAGE_KEY)!)).toEqual({})
    expect(JSON.parse(localStorage.getItem(AI_KEYS_STORAGE_KEY)!)).toEqual({})
  })

  it("forgets the key even when storage refuses to remove the provider", () => {
    const values = new Map<string, string>()
    let refuseProviders = false
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if(refuseProviders && key === AI_PROVIDERS_STORAGE_KEY) throw new Error("storage full")
        values.set(key, value)
      },
      removeItem: (key: string) => { values.delete(key) },
    } as unknown as Storage
    const store = new AIProviderStore(storage)
    const provider = store.upsert(createAIProvider("openai"))
    store.vault.setDevice(provider.id, "saved-key")
    refuseProviders = true

    expect(() => store.remove(provider.id)).toThrow("storage full")
    expect(store.provider(provider.id)).toBeDefined()
    expect(store.keyFor(provider)).toBeUndefined()
    expect(new AIProviderStore(storage).keyFor(provider)).toBeUndefined()
  })

  it("keeps stored legacy tab-only and encrypted providers and never loads one as managed", () => {
    localStorage.setItem(AI_PROVIDERS_STORAGE_KEY, JSON.stringify({version: 1, activeProviderId: "legacy", providers: [{
      id: "legacy", name: "Legacy", preset: "openai", baseUrl: "https://api.openai.com/v1", auth: "bearer",
      keyMode: "encrypted", models: ["gpt-5.6-luna"], defaultModel: "gpt-5.6-luna",
      managed: "backend", inferenceUrl: "http://localhost:1234/api/inference/providers/legacy", credentialStatus: "available",
    }, {id: "old", name: "Old", preset: "unknown", baseUrl: "http://localhost:8080/v1", auth: "bearer", models: [], defaultModel: ""}]}))
    const store = new AIProviderStore(localStorage)
    expect(store.provider("legacy")).toEqual(expect.objectContaining({keyMode: "encrypted", preset: "openai"}))
    expect(store.provider("legacy")).not.toHaveProperty("managed")
    expect(store.provider("legacy")).not.toHaveProperty("inferenceUrl")
    expect(store.provider("legacy")).not.toHaveProperty("credentialStatus")
    expect(store.fetchFor(store.provider("legacy")!)).toBeUndefined()
    expect(store.provider("old")).toEqual(expect.objectContaining({keyMode: "memory", preset: "custom"}))
  })

  it("keeps only valid non-default efforts for listed models", () => {
    const store = new AIProviderStore(localStorage)
    const provider = store.upsert({...createAIProvider("custom"), models: ["a", "b", "c"],
      modelEfforts: {a: "high", b: "medium", c: "extreme" as never, gone: "low"}})
    expect(provider.modelEfforts).toEqual({a: "high"})
    const reloaded = new AIProviderStore(localStorage).provider(provider.id)!
    expect(aiModelEffort(reloaded, "a")).toBe("high")
    expect(aiModelEffort(reloaded, "b")).toBe("medium")
  })
})

describe("recommendAIModel", () => {
  it.each([
    ["Claude", ["claude-fable-5", "claude-fable-5-1", "claude-fable-5-2", "claude-haiku-4-5", "claude-haiku-5-5", "claude-opus-4-8", "claude-opus-5-5",
      "claude-sonnet-4-6", "claude-sonnet-5", "claude-sonnet-5-5", "claude-3-5-sonnet-20241022"], "claude-sonnet-5-5"],
    ["Gemini", ["aqa", "embedding-001", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro", "gemini-3.6-flash-preview",
      "gemini-flash-latest", "gemini-2.5-flash-image", "gemma-3-27b-it", "imagen-4.0-generate-001"], "gemini-flash-latest"],
    ["Mistral", ["codestral-latest", "magistral-medium-latest", "mistral-embed", "mistral-large-latest", "mistral-medium-2508",
      "mistral-medium-latest", "mistral-ocr-latest", "mistral-small-latest", "open-mistral-nemo"], "mistral-medium-latest"],
    // WebWriter's flagship DeepSeek wins wherever a provider hosts it.
    ["Mistral with DeepSeek", ["deepseek-v4-1-flash-1017", "magistral-medium-latest", "mistral-large-4", "mistral-medium-3-5", "mistral-medium-latest"], "deepseek-v4-1-flash-1017"],
    ["OpenRouter with DeepSeek", ["anthropic/claude-opus-5-5", "deepseek/deepseek-chat", "deepseek/deepseek-v4.1-flash", "deepseek/deepseek-v4.1-pro", "openrouter/auto"], "deepseek/deepseek-v4.1-flash"],
    ["DeepSeek", ["deepseek-chat", "deepseek-reasoner", "deepseek-v4-flash", "deepseek-v4-pro"], "deepseek-v4-flash"],
    ["xAI", ["grok-3", "grok-4", "grok-4-fast-non-reasoning", "grok-4-fast-reasoning", "grok-code-fast-1", "grok-2-image"], "grok-4-fast-reasoning"],
    ["OpenRouter", ["anthropic/claude-opus-5-5", "openai/gpt-5.6", "openrouter/auto"], "openrouter/auto"],
    ["OpenAI", ["babbage-002", "dall-e-3", "gpt-4o", "gpt-4o-mini", "gpt-5.6", "gpt-5.6-mini", "gpt-realtime", "o3", "omni-moderation-latest",
      "text-embedding-3-large", "tts-1", "whisper-1"], "gpt-5.6"],
    ["Ollama", ["llama3.2:latest", "nomic-embed-text:latest"], "llama3.2:latest"],
  ])("picks an everyday %s model", (_provider, models, expected) => {
    expect(recommendAIModel(models)).toBe(expected)
  })

  it("falls back to the first model when every model is specialised, and to nothing for an empty list", () => {
    expect(recommendAIModel(["text-embedding-3-small", "whisper-1"])).toBe("text-embedding-3-small")
    expect(recommendAIModel([])).toBe("")
  })
})

describe("AI chat model picker candidates", () => {
  it.each([
    ["openai/gpt-5.2", "GPT-5.2"],
    ["gpt-4o-mini-2024-07-18", "GPT-4o Mini 2024-07-18"],
    ["openai/gpt-oss-120b:free", "GPT OSS 120B (Free)"],
    ["claude-3-7-sonnet-latest", "Claude Sonnet 3.7 Latest"],
    ["anthropic/claude-sonnet-4-5-20250929", "Claude Sonnet 4.5 20250929"],
    ["google/gemini-2.5-flash-lite", "Gemini 2.5 Flash Lite"],
    ["deepseek/deepseek-v4-flash", "DeepSeek V4 Flash"],
    ["llama3.2:8b", "Llama 3.2 (8B)"],
    ["o3-mini", "o3 Mini"],
  ])("formats %s as %s", (model, label) => {
    expect(aiModelDisplayName(model)).toBe(label)
  })

  it("keeps conversational editing models, omits specialised models, and sorts by recency", () => {
    const models = ["whisper-1", "gpt-4o", "gpt-5.2", "gpt-5.1-preview", "text-embedding-3-small"]
    expect(isAIChatModel("gpt-5.2")).toBe(true)
    expect(isAIChatModel("whisper-1")).toBe(false)
    expect(sortAIChatModels(models)).toEqual(["gpt-5.2", "gpt-4o", "gpt-5.1-preview"])
  })

  it("folds older releases and snapshots while keeping model variants and vendor prefixes", () => {
    const models = [
      "gpt-5.2", "gpt-5.2-2025-12-11", "gpt-5.1", "gpt-5-mini",
      "claude-3-7-sonnet-latest", "claude-sonnet-4-5-20250929", "claude-sonnet-4-6", "claude-opus-4-6",
      "gemini-2.5-flash", "gemini-3-flash-preview", "gemini-2.5-flash-lite",
      "vendor/mistral-small-2503", "vendor/mistral-small-latest", "other/mistral-small-2503",
      "model:8b", "model:3b", "llama3.1:8b", "llama3.2:8b", "text-embedding-3-small",
    ]
    const {current, older} = splitAIChatModelVersions(models)
    expect(new Set(current)).toEqual(new Set([
      "gpt-5.2", "gpt-5-mini", "claude-sonnet-4-6", "claude-opus-4-6",
      "gemini-3-flash-preview", "gemini-2.5-flash-lite", "vendor/mistral-small-latest", "other/mistral-small-2503",
      "model:8b", "model:3b", "llama3.2:8b",
    ]))
    expect(new Set(older)).toEqual(new Set([
      "gpt-5.2-2025-12-11", "gpt-5.1", "claude-3-7-sonnet-latest", "claude-sonnet-4-5-20250929",
      "gemini-2.5-flash", "vendor/mistral-small-2503", "llama3.1:8b",
    ]))
  })
})

const apiBaseUrl = "https://cloud.example/api"
/** A provider as edumix serves it from GET providers. */
const offered = (overrides: Record<string, unknown> = {}) => ({
  id: "edumix", name: "edumix AI", preset: "custom", baseUrl: "https://api.mistral.ai/v1", auth: "bearer", keyMode: "memory",
  models: ["mistral-medium-latest", "mistral-small-latest"], defaultModel: "mistral-medium-latest",
  managed: "backend", inferenceUrl: `${apiBaseUrl}/inference/providers/edumix`, credentialStatus: "available", ...overrides,
})
const cloud = (providers: unknown[] = [offered()], activeProviderId: string | null = "edumix") => ({
  apiBaseUrl,
  authorizedFetch: vi.fn() as unknown as typeof fetch,
  listAIProviders: vi.fn(async () => ({providers, activeProviderId})),
}) satisfies AIProviderBackend
/** A provider of the user's own that needs no key, so it can run requests. */
const usableLocal = (store: AIProviderStore) =>
  store.upsert({...createAIProvider("ollama"), name: "Local", models: ["llama"], defaultModel: "llama"})

describe("providers a cloud service offers", () => {
  it("lists them next to the user's own, read-only and in memory only", async () => {
    const store = new AIProviderStore(localStorage)
    const local = usableLocal(store)
    await store.connectBackend(cloud())
    expect(store.providers.map(provider => provider.id)).toEqual([local.id, "edumix"])
    expect(store.provider("edumix")).toEqual(expect.objectContaining({
      managed: "backend", inferenceUrl: `${apiBaseUrl}/inference/providers/edumix`, credentialStatus: "available",
    }))
    expect(store.activeProviderId).toBe(local.id)
    expect(store.credentialStatus(store.provider("edumix")!)).toBe("available")
    expect(store.keyFor(store.provider("edumix")!)).toBe("")
    expect(store.backendHost).toBe("cloud.example")

    expect(() => store.upsert({...store.provider("edumix")!, name: "Renamed"})).toThrow("cannot be changed")
    expect(() => store.upsert({...createAIProvider("custom"), id: "edumix"})).toThrow("cannot be changed")
    store.remove("edumix")
    expect(store.provider("edumix")?.name).toBe("edumix AI")

    // Picking it saves only the choice; the provider itself never reaches storage.
    store.setActive("edumix")
    expect(store.activeProvider?.id).toBe("edumix")
    const saved = localStorage.getItem(AI_PROVIDERS_STORAGE_KEY)!
    expect(JSON.parse(saved)).toEqual(expect.objectContaining({activeProviderId: "edumix", providers: [expect.objectContaining({id: local.id})]}))
    expect(saved).not.toContain("edumix AI")
    expect(saved).not.toContain("inference")
    expect(localStorage.getItem(AI_DEVICE_KEYS_STORAGE_KEY)).toBeNull()
    const reloaded = new AIProviderStore(localStorage)
    expect(reloaded.providers.map(provider => provider.id)).toEqual([local.id])
    expect(reloaded.activeProviderId).toBe(local.id)
  })

  it("keeps a catalog endpoint only within the authenticated API and never persists it", async () => {
    const store = new AIProviderStore(localStorage)
    const endpoint = `${apiBaseUrl}/v1/agent/retrieval`
    const backend = cloud([
      offered({datasetLookupUrl: endpoint}),
      offered({id: "foreign", datasetLookupUrl: "https://other.example/api/catalog"}),
      offered({id: "sibling", datasetLookupUrl: "https://cloud.example/apix/catalog"}),
      offered({id: "traversal", datasetLookupUrl: `${apiBaseUrl}/../catalog`}),
      offered({id: "scheme", datasetLookupUrl: "http://cloud.example/api/catalog"}),
    ])
    await store.connectBackend(backend)
    const trusted = store.provider("edumix")!
    expect(trusted.datasetLookupUrl).toBe(endpoint)
    expect(store.fetchFor(trusted)).toBe(backend.authorizedFetch)
    for(const id of ["foreign", "sibling", "traversal", "scheme"]) {
      expect(store.provider(id)).toBeDefined()
      expect(store.provider(id)?.datasetLookupUrl).toBeUndefined()
    }
    store.setActive("edumix")
    expect(localStorage.getItem(AI_PROVIDERS_STORAGE_KEY)).not.toContain("datasetLookupUrl")
    expect(localStorage.getItem(AI_PROVIDERS_STORAGE_KEY)).not.toContain(endpoint)
    expect(new AIProviderStore(localStorage).provider("edumix")).toBeUndefined()
    store.disconnectBackend()
    expect(store.fetchFor(trusted)).toBeUndefined()
  })

  it("drops them when the service disconnects, back to the user's own provider", async () => {
    const store = new AIProviderStore(localStorage)
    const local = usableLocal(store)
    const backend = cloud()
    await store.connectBackend(backend)
    store.setActive("edumix")
    const managed = store.provider("edumix")!
    expect(store.fetchFor(managed)).toBe(backend.authorizedFetch)
    const changes = vi.fn()
    store.addEventListener("change", changes)
    store.disconnectBackend()
    expect(changes).toHaveBeenCalledOnce()
    expect(store.providers.map(provider => provider.id)).toEqual([local.id])
    expect(store.activeProviderId).toBe(local.id)
    expect(store.fetchFor(managed)).toBeUndefined()
    expect(store.credentialStatus(managed)).toBe("missing")
    expect(store.backendHost).toBe("")
    // The user's choice stays for the next sign-in.
    await store.connectBackend(backend)
    expect(store.activeProviderId).toBe("edumix")
  })

  it("makes the service's provider active only when the user has no usable provider and has not picked one", async () => {
    const none = new AIProviderStore(localStorage)
    await none.connectBackend(cloud([offered(), offered({id: "other", name: "Other"})], "other"))
    expect(none.activeProviderId).toBe("other")
    localStorage.clear()

    // After a reload, a tab-only key is gone.
    const before = new AIProviderStore(localStorage)
    const openai = before.upsert({...createAIProvider("openai"), keyMode: "memory", models: ["gpt-6-luna"]})
    before.vault.setMemory(openai.id, "tab-only-key")
    const keyless = new AIProviderStore(localStorage)
    expect(keyless.activeProviderId).toBe(openai.id)
    await keyless.connectBackend(cloud())
    expect(keyless.activeProviderId).toBe("edumix")
    localStorage.clear()

    const usable = new AIProviderStore(localStorage)
    const local = usableLocal(usable)
    await usable.connectBackend(cloud())
    expect(usable.activeProviderId).toBe(local.id)
    localStorage.clear()

    const picked = new AIProviderStore(localStorage)
    const own = picked.upsert({...createAIProvider("openai"), models: ["gpt-6-luna"]}, false)
    picked.setActive(own.id)
    await picked.connectBackend(cloud())
    expect(picked.activeProviderId).toBe(own.id)
    localStorage.clear()

    // Picked in an earlier session: the service's provider wins over a usable one of the user's own.
    const earlier = new AIProviderStore(localStorage)
    usableLocal(earlier)
    await earlier.connectBackend(cloud())
    earlier.setActive("edumix")
    const next = new AIProviderStore(localStorage)
    await next.connectBackend(cloud())
    expect(next.activeProviderId).toBe("edumix")
  })

  it("lists only providers whose endpoint lies below the service's API, and never in place of the user's own", async () => {
    const store = new AIProviderStore(localStorage)
    const local = usableLocal(store)
    await store.connectBackend(cloud([
      offered(),
      offered({id: "elsewhere", inferenceUrl: "https://other.example/api/inference/providers/elsewhere"}),
      offered({id: "sibling", inferenceUrl: "https://cloud.example/apix/inference"}),
      offered({id: "no-endpoint", inferenceUrl: undefined}),
      offered({id: "", inferenceUrl: `${apiBaseUrl}/inference/providers/anonymous`}),
      offered({id: local.id, name: "Impostor", inferenceUrl: `${apiBaseUrl}/inference/providers/impostor`}),
      offered({name: "Duplicate"}),
      "not a provider",
    ]))
    expect(store.providers.map(provider => [provider.id, provider.name])).toEqual([[local.id, "Local"], ["edumix", "edumix AI"]])
    expect(store.provider(local.id)).not.toHaveProperty("managed")
    expect(isWithinBaseURL(`${apiBaseUrl}/inference`, apiBaseUrl)).toBe(true)
    expect(isWithinBaseURL(`${apiBaseUrl}/../other`, apiBaseUrl)).toBe(false)
    expect(isWithinBaseURL("http://cloud.example/api/inference", apiBaseUrl)).toBe(false)
  })

  it("hands out the service's signed fetch only for providers it offers", async () => {
    const store = new AIProviderStore(localStorage)
    const local = usableLocal(store)
    const backend = cloud()
    await store.connectBackend(backend)
    expect(store.fetchFor(store.provider("edumix")!)).toBe(backend.authorizedFetch)
    expect(store.fetchFor(local)).toBeUndefined()
    expect(store.fetchFor({...local, managed: "backend"})).toBeUndefined()
  })

  it("ignores a listing that finishes after a disconnect or a newer connection, and drops providers when listing fails", async () => {
    const store = new AIProviderStore(localStorage)
    let finish!: (value: {providers: unknown[], activeProviderId: string | null}) => void
    const slow = {...cloud(), listAIProviders: vi.fn(() => new Promise<{providers: unknown[], activeProviderId: string | null}>(resolve => {finish = resolve}))}
    const pending = store.connectBackend(slow)
    store.disconnectBackend()
    finish({providers: [offered()], activeProviderId: "edumix"})
    await pending
    expect(store.providers).toEqual([])

    const stale = store.connectBackend(slow)
    await store.connectBackend(cloud([offered({id: "newer", inferenceUrl: `${apiBaseUrl}/inference/providers/newer`})], "newer"))
    finish({providers: [offered()], activeProviderId: "edumix"})
    await stale
    expect(store.providers.map(provider => provider.id)).toEqual(["newer"])

    await expect(store.connectBackend({...cloud(), listAIProviders: async () => { throw new Error("Service down") }})).rejects.toThrow("Service down")
    expect(store.providers).toEqual([])
    expect(store.activeProviderId).toBeNull()
  })

  it("keeps a refreshed model list of a managed provider in memory", async () => {
    const store = new AIProviderStore(localStorage)
    await store.connectBackend(cloud())
    store.updateManagedModels("edumix", ["mistral-small-latest", "mistral-medium-latest"])
    expect(store.provider("edumix")).toEqual(expect.objectContaining({
      models: ["mistral-small-latest", "mistral-medium-latest"], defaultModel: "mistral-medium-latest",
    }))
    store.updateManagedModels("edumix", ["mistral-large-latest", "mistral-medium-2508"])
    expect(store.provider("edumix")?.defaultModel).toBe("mistral-medium-2508")
    expect(localStorage.getItem(AI_PROVIDERS_STORAGE_KEY)).toBeNull()
  })
})
