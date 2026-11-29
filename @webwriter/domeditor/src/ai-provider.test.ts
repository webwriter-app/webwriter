// @vitest-environment happy-dom
import {afterEach, describe, expect, it} from "vitest"
import {
  AI_DEVICE_KEYS_STORAGE_KEY,
  AI_KEYS_STORAGE_KEY,
  AI_PROVIDER_PRESET_CHOICES,
  AI_PROVIDER_PRESETS,
  AI_PROVIDERS_STORAGE_KEY,
  AIProviderStore,
  DEFAULT_AI_INSTRUCTIONS,
  aiModelEffort,
  aiProviderRequestHeaders,
  createAIProvider,
  recommendAIModel,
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
    expect(AI_PROVIDER_PRESET_CHOICES).toEqual(["openai", "claude", "gemini", "mistral", "deepseek", "xai", "openrouter", "ollama", "custom"])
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

  it("keeps stored legacy tab-only and encrypted providers and drops removed backend fields", () => {
    localStorage.setItem(AI_PROVIDERS_STORAGE_KEY, JSON.stringify({version: 1, activeProviderId: "legacy", providers: [{
      id: "legacy", name: "Legacy", preset: "openai", baseUrl: "https://api.openai.com/v1", auth: "bearer",
      keyMode: "encrypted", models: ["gpt-5.6-luna"], defaultModel: "gpt-5.6-luna",
      managed: "backend", inferenceUrl: "http://localhost:1234/api/inference/providers/legacy", credentialStatus: "available",
    }, {id: "old", name: "Old", preset: "unknown", baseUrl: "http://localhost:8080/v1", auth: "bearer", models: [], defaultModel: ""}]}))
    const store = new AIProviderStore(localStorage)
    expect(store.provider("legacy")).toEqual(expect.objectContaining({keyMode: "encrypted", preset: "openai"}))
    expect(store.provider("legacy")).not.toHaveProperty("managed")
    expect(store.provider("legacy")).not.toHaveProperty("inferenceUrl")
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
