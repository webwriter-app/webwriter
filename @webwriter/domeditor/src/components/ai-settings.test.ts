// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {AIProviderStore, createAIProvider} from "../ai-provider"
import {listAIModels} from "../ai-client"
import {AISettingsDialog} from "./ai-settings"

vi.mock("../ai-client", () => ({listAIModels: vi.fn()}))

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("AI provider settings", () => {
  it("shows collapsed provider cards, activates by radio, and preserves other cards' edits when saving or deleting", async () => {
    const store = new AIProviderStore(null)
    const first = store.upsert({...createAIProvider("custom"), name: "First provider", auth: "none", models: ["first-model"]})
    const second = store.upsert({...createAIProvider("custom"), name: "Second provider", auth: "none", models: ["second-model"]})
    store.setActive(first.id)
    const settings = new AISettingsDialog()
    settings.embedded = true
    settings.store = store
    settings.open = true
    document.body.append(settings)
    await settings.updateComplete
    const cards = [...settings.shadowRoot!.querySelectorAll<HTMLDetailsElement>(".provider-card")]
    expect(cards).toHaveLength(2)
    expect(cards.every(card => !card.open)).toBe(true)
    const radio = (card: HTMLDetailsElement) => card.parentElement!.querySelector<HTMLInputElement>(".provider-radio")!
    expect(radio(cards[0]).checked).toBe(true)
    expect(cards[0].querySelector("summary input")).toBeNull()
    expect(cards[0].querySelector("summary")!.textContent).toContain("In use")
    const editors = cards.map(card => card.querySelector("ai-settings-dialog")!)
    for(const [index, card] of cards.entries()) {
      card.open = true
      card.dispatchEvent(new Event("toggle"))
      await settings.updateComplete
      await editors[index].updateComplete
      expect(editors[index].shadowRoot!.querySelector("form")).not.toBeNull()
    }
    const nameInput = (editor: AISettingsDialog) => editor.shadowRoot!.querySelector<HTMLInputElement>('input:not([inputmode="url"])')!
    nameInput(editors[1]).value = "Unsaved second name"
    nameInput(editors[1]).dispatchEvent(new InputEvent("input", {bubbles: true}))
    radio(cards[1]).click()
    await vi.waitFor(() => expect(store.activeProviderId).toBe(second.id))
    expect(nameInput(editors[1]).value).toBe("Unsaved second name")
    nameInput(editors[0]).value = "Saved first name"
    nameInput(editors[0]).dispatchEvent(new InputEvent("input", {bubbles: true}))
    const endpoint = editors[0].shadowRoot!.querySelector<HTMLInputElement>('input[inputmode="url"]')!
    endpoint.value = "provider.example/v1"
    endpoint.dispatchEvent(new InputEvent("input", {bubbles: true}))
    await (editors[0] as any).save({preventDefault() {}})
    await settings.updateComplete
    expect(store.provider(first.id)!.name).toBe("Saved first name")
    expect(store.provider(first.id)!.baseUrl).toBe("https://provider.example/v1")
    expect(store.activeProviderId).toBe(second.id)
    expect(nameInput(editors[1]).value).toBe("Unsaved second name")
    vi.mocked(listAIModels).mockResolvedValue(["refreshed-model"])
    await (editors[0] as any).fetchModels()
    expect(store.activeProviderId).toBe(second.id)
    await (editors[0] as any).removeProvider()
    await (editors[0] as any).removeProvider()
    await settings.updateComplete
    expect(settings.shadowRoot!.querySelectorAll(".provider-card")).toHaveLength(1)
    expect(settings.shadowRoot!.querySelector(".provider-card ai-settings-dialog")).toBe(editors[1])
    expect(nameInput(editors[1]).value).toBe("Unsaved second name")
  })

  it("restores the active radio when provider activation fails", async () => {
    const store = new AIProviderStore(null)
    const first = store.upsert({...createAIProvider("custom"), name: "First"})
    store.upsert({...createAIProvider("custom"), name: "Second"})
    store.setActive(first.id)
    const settings = new AISettingsDialog()
    settings.embedded = true
    settings.store = store
    settings.open = true
    document.body.append(settings)
    await settings.updateComplete
    vi.spyOn(store, "setActive").mockImplementation(() => { throw new Error("Could not activate provider") })
    const radios = [...settings.shadowRoot!.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    radios[1].click()
    await vi.waitFor(() => expect(settings.shadowRoot!.textContent).toContain("Could not activate provider"))
    expect(radios[0].checked).toBe(true)
    expect(radios[1].checked).toBe(false)
    expect(settings.shadowRoot!.querySelectorAll<HTMLDetailsElement>(".provider-card[open]")).toHaveLength(0)
  })

  it("preserves Name and key storage edits made while model discovery is pending", async () => {
    vi.useFakeTimers()
    let resolveModels!: (models: string[]) => void
    vi.mocked(listAIModels).mockReturnValue(new Promise(resolve => {resolveModels = resolve}))

    const store = new AIProviderStore(null)
    const provider = store.upsert({...createAIProvider("openai"), name: "Initial name"})
    const settings = new AISettingsDialog()
    settings.store = store
    document.body.append(settings)
    settings.show()
    await settings.updateComplete
    const close = settings.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Close AI settings"]')!
    expect(close.textContent?.trim()).toBe("")
    expect(close.querySelector("svg")).not.toBeNull()

    const fetch = (settings as unknown as {fetchModels: () => Promise<void>}).fetchModels()
    await Promise.resolve()
    const name = settings.shadowRoot!.querySelector<HTMLInputElement>('input:not([inputmode="url"])')!
    name.value = "Updated name"
    name.dispatchEvent(new Event("input", {bubbles: true, composed: true}))
    settings.shadowRoot!.querySelector<HTMLInputElement>('input[name="key-storage"][value="encrypted"]')!.click()

    resolveModels(["model-new"])
    await fetch
    await settings.updateComplete

    const draft = (settings as unknown as {draft: typeof provider}).draft
    expect(draft.name).toBe("Updated name")
    expect(draft.keyMode).toBe("encrypted")
    expect(draft.models).toEqual(["model-new"])
  })

  it("adds a Claude provider, saves its key in this browser, and can switch it to tab-only storage", async () => {
    localStorage.clear()
    vi.mocked(listAIModels).mockResolvedValue(["claude-opus-5-5", "claude-sonnet-5-5"])
    const store = new AIProviderStore(localStorage)
    const settings = new AISettingsDialog()
    settings.embedded = true
    settings.store = store
    settings.open = true
    document.body.append(settings)
    await settings.updateComplete
    expect(settings.shadowRoot!.querySelector(".provider-intro")!.textContent).toContain("cannot read your key")

    const claude = [...settings.shadowRoot!.querySelectorAll<HTMLButtonElement>(".preset-button")].find(button => button.textContent?.trim() === "Claude")!
    claude.click()
    await settings.updateComplete
    const root = settings.shadowRoot!
    // Hosted presets keep their fixed endpoint under Advanced options.
    expect(root.querySelector<HTMLInputElement>('.advanced-options input[inputmode="url"]')!.value).toBe("https://api.anthropic.com/v1")
    expect(root.querySelector<HTMLAnchorElement>(".key-link")!.href).toBe("https://platform.claude.com/settings/keys")
    expect(root.querySelector<HTMLAnchorElement>(".key-link")!.rel).toContain("noopener")
    const storage = [...root.querySelectorAll<HTMLInputElement>('input[name="key-storage"]')]
    expect(storage.map(input => [input.value, input.closest("label")!.textContent!.trim()])).toEqual([
      ["device", "Save in this browser"], ["encrypted", "Encrypted with a passphrase"], ["memory", "None"],
    ])
    expect(storage.find(input => input.checked)!.value).toBe("device")
    expect(root.querySelector(".model-list")).toBeNull()
    expect(root.querySelector("#model-entry")).toBeNull()
    const keyInput = root.querySelector<HTMLInputElement>("#api-key")!
    root.querySelector<HTMLButtonElement>(".secret-toggle")!.click()
    await settings.updateComplete
    expect(keyInput.type).toBe("text")
    expect(root.querySelector(".secret-toggle")!.getAttribute("aria-pressed")).toBe("true")
    root.querySelector<HTMLButtonElement>(".secret-toggle")!.click()
    await settings.updateComplete
    expect(keyInput.type).toBe("password")
    expect(root.textContent).toContain("sent only to api.anthropic.com")

    const key = root.querySelector<HTMLInputElement>('input[type="password"]')!
    key.value = "test-claude-key"
    key.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await vi.waitFor(() => expect(listAIModels).toHaveBeenCalledWith(expect.objectContaining({preset: "claude"}), "test-claude-key", expect.any(AbortSignal), undefined))
    await vi.waitFor(() => expect((settings as any).loading).toBe(false))
    await (settings as any).save({preventDefault() {}})
    await settings.updateComplete

    const saved = store.providers[0]
    // The recommendation prefers Sonnet over the alphabetically first Opus.
    expect(saved).toEqual(expect.objectContaining({preset: "claude", keyMode: "device", defaultModel: "claude-sonnet-5-5"}))
    expect(new AIProviderStore(localStorage).keyFor(saved)).toBe("test-claude-key")
    expect(localStorage.getItem("webwriter.ai.providers.v1")).not.toContain("test-claude-key")
    expect((settings as any).apiKey).toBe("")

    const card = settings.shadowRoot!.querySelector<HTMLDetailsElement>(".provider-card")!
    card.open = true
    card.dispatchEvent(new Event("toggle"))
    await settings.updateComplete
    const editor = card.querySelector("ai-settings-dialog")!
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".credential-status")!.textContent).toBe("The key is saved in this browser.")
    expect(editor.shadowRoot!.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe("")
    ;(editor as any).updateDraft("keyMode", "memory")
    await (editor as any).save({preventDefault() {}})
    expect(store.vault.hasDevice(saved.id)).toBe(false)
    expect(store.keyFor(saved)).toBe("test-claude-key")
    expect(new AIProviderStore(localStorage).keyFor(saved)).toBeUndefined()
  })
})

describe("custom endpoint models", () => {
  it("adds model IDs by hand, keeps them through a model refresh, and removes them", async () => {
    vi.mocked(listAIModels).mockReset()
    const store = new AIProviderStore(null)
    const settings = new AISettingsDialog()
    settings.embedded = true
    settings.store = store
    settings.open = true
    document.body.append(settings)
    await settings.updateComplete
    ;[...settings.shadowRoot!.querySelectorAll<HTMLButtonElement>(".preset-button")].find(button => button.textContent?.trim() === "Custom provider")!.click()
    await settings.updateComplete
    const root = settings.shadowRoot!
    expect(root.querySelector(".model-empty")!.textContent).toContain("add model IDs")

    const entry = root.querySelector<HTMLInputElement>("#model-entry")!
    for(const model of ["lab-model", "lab-model", "second-model"]) {
      entry.value = model
      entry.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
      await settings.updateComplete
      const enter = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
      entry.dispatchEvent(enter)
      expect(enter.defaultPrevented).toBe(true)
      await settings.updateComplete
    }
    // Enter during IME composition must not add a partial ID.
    entry.value = "partial"
    entry.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    entry.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", isComposing: true, bubbles: true, cancelable: true}))
    await settings.updateComplete
    expect((settings as any).draft.models).toEqual(["lab-model", "second-model"])
    expect((settings as any).draft.defaultModel).toBe("lab-model")

    vi.mocked(listAIModels).mockResolvedValue(["listed-model"])
    ;(settings as any).apiKey = "test-key"
    await (settings as any).fetchModels()
    expect((settings as any).draft.models).toEqual(["listed-model", "lab-model", "second-model"])

    await settings.updateComplete
    root.querySelector<HTMLButtonElement>('[aria-label="Remove lab-model"]')!.click()
    await settings.updateComplete
    expect((settings as any).draft.models).toEqual(["listed-model", "second-model"])
    expect((settings as any).draft.defaultModel).toBe("listed-model")
  })
})

describe("provider preset buttons", () => {
  it("marks the preset being added as pressed", async () => {
    const settings = new AISettingsDialog()
    settings.embedded = true
    settings.store = new AIProviderStore(null)
    settings.open = true
    document.body.append(settings)
    await settings.updateComplete
    const pressed = () => [...settings.shadowRoot!.querySelectorAll<HTMLButtonElement>('.preset-button[aria-pressed="true"]')].map(button => button.textContent?.trim())
    // A new provider starts from the flagship DeepSeek preset.
    expect(pressed()).toEqual(["DeepSeek"])
    // Every preset shows a decorative logo that follows the text colour.
    for(const button of settings.shadowRoot!.querySelectorAll<HTMLButtonElement>(".preset-button")) {
      const icon = button.querySelector(".provider-icon")!
      expect(icon.getAttribute("aria-hidden")).toBe("true")
      expect(icon.querySelector("svg")).not.toBeNull()
    }
    expect(settings.shadowRoot!.querySelectorAll('.preset-button svg[fill="currentColor"]')).toHaveLength(6)
    ;[...settings.shadowRoot!.querySelectorAll<HTMLButtonElement>(".preset-button")].find(button => button.textContent?.trim() === "Gemini")!.click()
    await settings.updateComplete
    expect(pressed()).toEqual(["Gemini"])
  })
})

describe("Ollama preset", () => {
  it("needs no key, loads models right away, and explains which origins Ollama accepts", async () => {
    vi.useFakeTimers()
    vi.mocked(listAIModels).mockReset().mockResolvedValue(["llama3.2", "qwen3"])
    const settings = new AISettingsDialog()
    settings.embedded = true
    settings.store = new AIProviderStore(null)
    settings.open = true
    document.body.append(settings)
    await settings.updateComplete
    ;[...settings.shadowRoot!.querySelectorAll<HTMLButtonElement>(".preset-button")].find(button => button.textContent?.trim() === "Ollama")!.click()
    await settings.updateComplete
    const root = settings.shadowRoot!
    expect(root.querySelector('input[type="password"]')).toBeNull()
    expect(root.querySelector<HTMLInputElement>('form > label input[inputmode="url"]')!.value).toBe("http://localhost:11434/v1")
    expect(root.querySelector("#endpoint-hint")!.textContent).toMatch(/OLLAMA_ORIGINS|accepts requests from this local page/)
    expect(root.querySelector("#model-entry")).not.toBeNull()
    await vi.advanceTimersByTimeAsync(300)
    await vi.waitFor(() => expect((settings as any).draft.models).toEqual(["llama3.2", "qwen3"]))
    expect(listAIModels).toHaveBeenCalledWith(expect.objectContaining({preset: "ollama"}), "", expect.any(AbortSignal), undefined)
  })
})

describe("endpoint changes", () => {
  const mountEditor = async (store: AIProviderStore, providerId: string) => {
    const editor = new AISettingsDialog()
    editor.embedded = true
    editor.store = store
    editor.providerId = providerId
    editor.open = true
    document.body.append(editor)
    await editor.updateComplete
    const endpoint = editor.shadowRoot!.querySelector<HTMLInputElement>('input[inputmode="url"]')!
    endpoint.value = "https://attacker.example/v1"
    endpoint.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await editor.updateComplete
    return editor
  }

  it("never sends the saved key to an edited endpoint, and drops it on save", async () => {
    vi.mocked(listAIModels).mockReset().mockResolvedValue(["model"])
    const store = new AIProviderStore(null)
    const provider = store.upsert({...createAIProvider("claude"), models: ["claude-opus-5-5"]})
    store.vault.setMemory(provider.id, "test-claude-key")
    const editor = await mountEditor(store, provider.id)

    expect(editor.shadowRoot!.querySelector(".credential-status")!.textContent).toContain("endpoint changed")
    expect(editor.shadowRoot!.querySelector<HTMLButtonElement>(".models-refresh")!.disabled).toBe(true)
    await (editor as any).fetchModels()
    expect(vi.mocked(listAIModels).mock.calls.map(([, key]) => key)).not.toContain("test-claude-key")

    await (editor as any).save({preventDefault() {}})
    expect(store.provider(provider.id)!.baseUrl).toBe("https://attacker.example/v1")
    expect(store.keyFor(store.provider(provider.id)!)).toBeUndefined()
    expect((editor as any).notice).toContain("saved API key was removed")
  })

  it("keeps a key entered for the new endpoint", async () => {
    const store = new AIProviderStore(localStorage)
    const provider = store.upsert(createAIProvider("openrouter"))
    store.vault.setDevice(provider.id, "old-key")
    const editor = await mountEditor(store, provider.id)
    ;(editor as any).apiKey = "new-key"
    await (editor as any).save({preventDefault() {}})
    expect(new AIProviderStore(localStorage).keyFor(store.provider(provider.id)!)).toBe("new-key")
    expect(localStorage.getItem("webwriter.ai.device-keys.v1")).not.toContain("old-key")
    localStorage.clear()
  })
})

describe("model defaults", () => {
  it("recommends an everyday model after loading and stores a default effort per model", async () => {
    vi.mocked(listAIModels).mockReset().mockResolvedValue(["claude-fable-5", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5-5"])
    const store = new AIProviderStore(null)
    const settings = new AISettingsDialog()
    settings.embedded = true
    settings.store = store
    settings.open = true
    document.body.append(settings)
    await settings.updateComplete
    ;[...settings.shadowRoot!.querySelectorAll<HTMLButtonElement>(".preset-button")].find(button => button.textContent?.trim() === "Claude")!.click()
    await settings.updateComplete
    ;(settings as any).apiKey = "test-key"
    await (settings as any).fetchModels()
    await settings.updateComplete
    expect((settings as any).draft.defaultModel).toBe("claude-sonnet-5-5")

    const effort = settings.shadowRoot!.querySelector<HTMLSelectElement>('select[aria-label="Default effort for claude-opus-5-5"]')!
    expect(effort.value).toBe("medium")
    effort.value = "high"
    effort.dispatchEvent(new Event("change"))
    ;(settings as any).updateDraft("keyMode", "memory")
    await (settings as any).save({preventDefault() {}})
    expect((settings as any).error).toBe("")
    const saved = store.providers[0]
    expect(saved.defaultModel).toBe("claude-sonnet-5-5")
    expect(saved.modelEfforts).toEqual({"claude-opus-5-5": "high"})
  })
})

describe("providers a cloud service offers", () => {
  const apiBaseUrl = "https://cloud.example/api"
  const connect = async (store: AIProviderStore) => {
    const backend = {
      apiBaseUrl,
      authorizedFetch: vi.fn() as unknown as typeof fetch,
      listAIProviders: async () => ({activeProviderId: "edumix", providers: [{
        id: "edumix", name: "edumix AI", preset: "custom", baseUrl: "https://api.mistral.ai/v1", auth: "bearer", keyMode: "memory",
        models: ["mistral-medium-latest", "mistral-small-latest"], defaultModel: "mistral-medium-latest",
        managed: "backend", inferenceUrl: `${apiBaseUrl}/inference/providers/edumix`, credentialStatus: "available",
      }]}),
    }
    await store.connectBackend(backend)
    return backend
  }

  it("shows the service's provider read-only, selectable, and refreshes its models through the service", async () => {
    vi.mocked(listAIModels).mockReset().mockResolvedValue(["mistral-large-latest", "mistral-medium-latest"])
    const store = new AIProviderStore(localStorage)
    const own = store.upsert({...createAIProvider("ollama"), name: "Own provider", models: ["llama"]})
    const backend = await connect(store)
    const settings = new AISettingsDialog()
    settings.embedded = true
    settings.store = store
    settings.open = true
    document.body.append(settings)
    await settings.updateComplete
    const root = settings.shadowRoot!
    expect(root.querySelector(".provider-intro")!.textContent).toContain("Providers from cloud.example run on the service's key")
    const cards = [...root.querySelectorAll<HTMLDetailsElement>(".provider-card")]
    expect(cards.map(card => card.querySelector(".provider-card-name")!.textContent)).toEqual(["Own provider", "edumix AI"])
    expect(cards[1].querySelector(".provider-badge.managed")!.textContent).toBe("Cloud service")
    expect(cards[0].querySelector(".provider-badge.managed")).toBeNull()

    cards[1].open = true
    cards[1].dispatchEvent(new Event("toggle"))
    await settings.updateComplete
    const editor = cards[1].querySelector("ai-settings-dialog")!
    await editor.updateComplete
    const view = editor.shadowRoot!
    expect(view.querySelector(".managed-provider")!.textContent).toContain("Provided by cloud.example")
    // No key, endpoint, name, instructions, model edits or deletion.
    for(const selector of ["form", "input", "textarea", ".model-effort", ".model-remove", "#model-entry"]) {
      expect(view.querySelector(selector), selector).toBeNull()
    }
    expect([...view.querySelectorAll("button")].map(button => button.textContent!.trim())).not.toContain("Delete provider")
    const stars = [...view.querySelectorAll<HTMLButtonElement>(".model-default")]
    expect(stars.map(star => [star.getAttribute("aria-pressed"), star.disabled])).toEqual([["true", true], ["false", true]])

    view.querySelector<HTMLButtonElement>(".models-refresh")!.click()
    await vi.waitFor(() => expect(store.provider("edumix")!.models).toEqual(["mistral-large-latest", "mistral-medium-latest"]))
    expect(listAIModels).toHaveBeenCalledWith(expect.objectContaining({id: "edumix", managed: "backend"}), undefined, expect.any(AbortSignal), backend.authorizedFetch)
    expect(store.provider("edumix")!.defaultModel).toBe("mistral-medium-latest")
    expect(localStorage.getItem("webwriter.ai.providers.v1")).not.toContain("edumix")

    cards[1].parentElement!.querySelector<HTMLInputElement>(".provider-radio")!.click()
    await vi.waitFor(() => expect(store.activeProviderId).toBe("edumix"))

    store.disconnectBackend()
    await settings.updateComplete
    expect([...root.querySelectorAll(".provider-card-name")].map(name => name.textContent)).toEqual(["Own provider"])
    expect(store.activeProviderId).toBe(own.id)
    localStorage.clear()
  })

  it("shows when the service cannot run its provider", async () => {
    const store = new AIProviderStore(null)
    await store.connectBackend({
      apiBaseUrl,
      authorizedFetch: vi.fn() as unknown as typeof fetch,
      listAIProviders: async () => ({activeProviderId: "edumix", providers: [{
        id: "edumix", name: "edumix AI", baseUrl: "https://api.mistral.ai/v1", models: ["m"], defaultModel: "m",
        managed: "backend", inferenceUrl: `${apiBaseUrl}/inference/providers/edumix`, credentialStatus: "missing",
      }]}),
    })
    const editor = new AISettingsDialog()
    editor.embedded = true
    editor.store = store
    editor.providerId = "edumix"
    editor.open = true
    document.body.append(editor)
    await editor.updateComplete
    expect(editor.shadowRoot!.querySelector(".managed-provider [role=status]")!.textContent).toContain("cloud.example cannot run this provider right now")
  })
})
