// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {version, dependencies, devDependencies} from "../../package.json"
import componentLicenses from "virtual:component-licenses"
import {
  APP_SETTINGS_STORAGE_KEY,
  appCommands,
  defaultAppSettings,
  loadDocumentSettings,
  loadAppSettings,
  persistDocumentSettings,
  persistAppSettings,
  reservedShortcutReason,
  shortcutMatchesEvent,
  type AppSettings,
} from "../app-settings"
import {excludedMarkNames} from "../marks"
import {AppRibbon} from "./ribbon"
import {SettingsPanel} from "./settings-panel"
import {appIconUrl} from "../ribbon-icons"
import type {RibbonMenu} from "./ribbon-menu"
import {openCloudSignInWindow, startCloudSignIn} from "../cloud-sign-in"
import {language, setLanguage, siteLanguageKey} from "../site-language"
import {translationsFor} from "../site-translations"

// The provider's login window is a real browser window; the tests check what goes in and out.
vi.mock("../cloud-sign-in", async importOriginal => ({...await importOriginal<typeof import("../cloud-sign-in")>(),
  openCloudSignInWindow: vi.fn(), startCloudSignIn: vi.fn()}))

const shortcutEvent = (shortcut: string) => {
  const parts = shortcut.split("+")
  const key = parts.at(-1)!
  return new KeyboardEvent("keydown", {
    key,
    code: key.length === 1 ? `Key${key}` : key,
    metaKey: parts.includes("Meta"),
    ctrlKey: parts.includes("Ctrl"),
    altKey: parts.includes("Alt"),
    shiftKey: parts.includes("Shift"),
    bubbles: true,
    composed: true,
    cancelable: true,
  })
}

async function mountPanel(settings = defaultAppSettings()) {
  const panel = new SettingsPanel()
  panel.settings = settings
  document.body.append(panel)
  await panel.updateComplete
  return panel
}

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
  localStorage.removeItem(APP_SETTINGS_STORAGE_KEY)
  localStorage.removeItem(siteLanguageKey)
  setLanguage("en-US", false)
})

describe("settings panel", () => {
  it("opens all direct component licenses as plain text", async () => {
    const panel = await mountPanel()
    const root = panel.shadowRoot!
    const dialog = root.querySelector<HTMLDialogElement>("#licenses-dialog")!
    expect(root.querySelector(".licenses-link")).toBeNull()
    expect(dialog.open).toBe(false)
    panel.showLicenses()
    expect(dialog.open).toBe(true)
    const close = dialog.querySelector<HTMLButtonElement>('[aria-label="Close licenses"]')!
    expect(close.textContent?.trim()).toBe("")
    expect(close.querySelector("svg")).not.toBeNull()
    expect(dialog.getAttribute("aria-labelledby")).toBe("licenses-title")
    const text = dialog.querySelector("pre")!
    expect(text.textContent).toBe(componentLicenses)
    expect(text.childElementCount).toBe(0)
    for(const name of Object.keys({...dependencies, ...devDependencies})) {
      expect(text.textContent).toContain(`${name} `)
    }
    expect(text.textContent).toContain("Permission is hereby granted")
    dialog.querySelector<HTMLButtonElement>("button")!.click()
    expect(dialog.open).toBe(false)
    panel.showLicenses()
    expect(dialog.open).toBe(true)
    panel.remove()
    expect(dialog.open).toBe(false)
  })

  it("persists user snippets in their saved order and ignores malformed stored entries", () => {
    const userSnippets = [{id: "new", label: "New", html: "<p>New</p>"}, {id: "old", label: "Old", html: "<p>Old</p>"}]
    persistAppSettings({...defaultAppSettings(), userSnippets})
    expect(loadAppSettings().userSnippets).toEqual(userSnippets)
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({...defaultAppSettings(), userSnippets: [null, {}, {id: "broken"}, ...userSnippets]}))
    expect(loadAppSettings().userSnippets).toEqual(userSnippets)
  })
  it("roundtrips local dictionary words and cleans malformed entries", () => {
    const settings = {...defaultAppSettings(), proofreadingDictionary: ["WebWriter", "HTML"]}
    persistAppSettings(settings)
    expect(loadAppSettings().proofreadingDictionary).toEqual(["WebWriter", "HTML"])
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({...settings,
      proofreadingDictionary: ["  Word ", "word", "", 3, null, " Another "]}))
    expect(loadAppSettings().proofreadingDictionary).toEqual(["Word", "Another"])
  })

  it("saves the all-devices text keyboard preference and defaults existing settings to touch devices", async () => {
    for(const value of [undefined, null, "true", 1]) {
      localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({alwaysShowTextKeyboard: value}))
      expect(loadAppSettings().alwaysShowTextKeyboard).toBe(false)
    }
    const panel = await mountPanel({...loadAppSettings(), language: "de"})
    const checkbox = panel.shadowRoot!.querySelector<HTMLInputElement>('section[aria-label="Text keyboard"] input')!
    panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
    expect(checkbox.checked).toBe(false)
    checkbox.click()
    expect(loadAppSettings()).toMatchObject({alwaysShowTextKeyboard: true, language: "de"})
    const reloaded = await mountPanel(loadAppSettings())
    const restored = reloaded.shadowRoot!.querySelector<HTMLInputElement>('section[aria-label="Text keyboard"] input')!
    expect(restored.checked).toBe(true)
    reloaded.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
    restored.click()
    expect(loadAppSettings().alwaysShowTextKeyboard).toBe(false)
  })

  it("loads, persists, and changes the proofreading default", async () => {
    const defaults = defaultAppSettings()
    expect(defaults.proofreadingEnabledByDefault).toBe(true)
    for(const value of [undefined, null, "true", 1, {}]) {
      localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({proofreadingEnabledByDefault: value}))
      expect(loadAppSettings().proofreadingEnabledByDefault).toBe(true)
    }
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({proofreadingEnabledByDefault: false}))
    expect(loadAppSettings().proofreadingEnabledByDefault).toBe(false)

    const settings = {...defaultAppSettings(), proofreadingEnabledByDefault: true, language: "de", proofreadingDictionary: ["WebWriter"]}
    persistAppSettings(settings)
    expect(loadAppSettings().proofreadingEnabledByDefault).toBe(true)
    const panel = await mountPanel(settings)
    const changes: AppSettings[] = []
    panel.addEventListener("settings-change", event => changes.push((event as CustomEvent<AppSettings>).detail))
    const root = panel.shadowRoot!
    const checkbox = root.querySelector<HTMLInputElement>('section[aria-label="Issues"] input')!
    expect(checkbox.checked).toBe(false)
    expect(root.querySelector("section[aria-label=\"Local dictionary\"] input")).not.toBeNull()
    expect(root.textContent).toContain("Disable checking for issues")
    expect(root.textContent).not.toContain("Check for issues by default")
    expect(root.textContent).toContain("Disable spelling, grammar, style, and accessibility checks.")
    expect(root.textContent).toContain("accessibility checks")
    checkbox.checked = true
    checkbox.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
    expect(changes.at(-1)).toMatchObject({proofreadingEnabledByDefault: false, language: "de", proofreadingDictionary: ["WebWriter"]})
    expect(changes.at(-1)?.shortcuts).toEqual(settings.shortcuts)
    persistAppSettings(changes.at(-1)!)
    expect(loadAppSettings()).toMatchObject({proofreadingEnabledByDefault: false, language: "de", proofreadingDictionary: ["WebWriter"]})
    panel.settings = changes.at(-1)!
    await panel.updateComplete
    expect(checkbox.checked).toBe(true)
    checkbox.checked = false
    checkbox.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
    expect(changes.at(-1)?.proofreadingEnabledByDefault).toBe(true)
  })

  it("migrates the legacy disable spell checking preference when the new setting is absent", () => {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({disableSpellChecking: true}))
    expect(loadAppSettings().proofreadingEnabledByDefault).toBe(false)
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({disableSpellChecking: false}))
    expect(loadAppSettings().proofreadingEnabledByDefault).toBe(true)
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({disableSpellChecking: true, proofreadingEnabledByDefault: true}))
    expect(loadAppSettings().proofreadingEnabledByDefault).toBe(true)
  })

  it("stores optional settings separately for each document", () => {
    persistDocumentSettings("one", {proofreadingEnabled: false})
    persistDocumentSettings("two", {commentHighlighting: false})
    expect(loadDocumentSettings("one")).toEqual({proofreadingEnabled: false})
    expect(loadDocumentSettings("two")).toEqual({commentHighlighting: false})
    expect(loadDocumentSettings("three")).toEqual({})
  })

  it("ignores null document IDs, invalid values, and unavailable storage", () => {
    persistDocumentSettings(null, {proofreadingEnabled: false})
    expect(loadDocumentSettings(null)).toEqual({})
    localStorage.setItem("webwriter_document_settings_v1:invalid", JSON.stringify({proofreadingEnabled: "yes", commentHighlighting: 1, extra: true}))
    expect(loadDocumentSettings("invalid")).toEqual({})
    localStorage.setItem("webwriter_document_settings_v1:corrupt", "{")
    expect(loadDocumentSettings("corrupt")).toEqual({})

    vi.stubGlobal("localStorage", {
      getItem: () => {throw new Error("unavailable")},
      setItem: () => {throw new Error("unavailable")},
    })
    expect(loadDocumentSettings("unavailable")).toEqual({})
    expect(() => persistDocumentSettings("unavailable", {proofreadingEnabled: true})).not.toThrow()
  })

  it("adds, removes, and clears local dictionary words through settings changes", async () => {
    const panel = await mountPanel({...defaultAppSettings(), proofreadingDictionary: []})
    const changes: AppSettings[] = []
    panel.addEventListener("settings-change", event => changes.push((event as CustomEvent<AppSettings>).detail))
    const root = panel.shadowRoot!
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Add dictionary word"]')!
    input.value = " WebWriter "
    input.closest("form")!.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true}))
    await panel.updateComplete
    expect(changes.at(-1)?.proofreadingDictionary).toEqual(["WebWriter"])
    expect(root.textContent).toContain("WebWriter")
    expect(root.querySelector(".dictionary-word span")!.textContent).toBe("WebWriter")
    root.querySelector<HTMLButtonElement>('button[aria-label="Remove WebWriter"]')!.click()
    await panel.updateComplete
    expect(changes.at(-1)?.proofreadingDictionary).toEqual([])
    for(const word of ["one", "two"]) {
      input.value = word
      input.closest("form")!.dispatchEvent(new Event("submit", {bubbles: true, cancelable: true}))
      await panel.updateComplete
    }
    const clear = [...root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Clear dictionary")!
    clear.click()
    await panel.updateComplete
    expect(changes.at(-1)?.proofreadingDictionary).toEqual([])
  })

  it("persists removal of both default dictionary words and clearing the dictionary", async () => {
    const panel = await mountPanel()
    panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
    const root = panel.shadowRoot!
    expect([...root.querySelectorAll(".dictionary-word span")].map(word => word.textContent)).toEqual(["Edumix", "WebWriter"])
    for(const word of ["Edumix", "WebWriter"]) {
      root.querySelector<HTMLButtonElement>(`button[aria-label="Remove ${word}"]`)!.click()
      await panel.updateComplete
      panel.settings = loadAppSettings()
      await panel.updateComplete
      expect(root.querySelector(`button[aria-label="Remove ${word}"]`)).toBeNull()
    }
    expect(loadAppSettings().proofreadingDictionary).toEqual([])
    panel.settings = defaultAppSettings()
    await panel.updateComplete
    const clear = [...root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Clear dictionary")!
    clear.click()
    await panel.updateComplete
    expect(loadAppSettings().proofreadingDictionary).toEqual([])
  })
  it.each([true, false])("assigns unique shortcuts to every general command (Apple: %s)", apple => {
    const settings = defaultAppSettings(apple)
    const commands = appCommands.filter(command => !["Table", "Graphic"].includes(command.section))
    const shortcuts = commands.map(command => settings.shortcuts[command.id])
    expect(shortcuts.every(Boolean)).toBe(true)
    expect(new Set(shortcuts).size).toBe(shortcuts.length)
    for(const shortcut of shortcuts) expect(reservedShortcutReason(shortcut, apple)).toBe("")
    for(const [id, key, code] of [["text.increase", ">", "Period"], ["text.decrease", "<", "Comma"]]) {
      expect(shortcutMatchesEvent(settings.shortcuts[id], new KeyboardEvent("keydown", {
        key, code, shiftKey: true, metaKey: apple, ctrlKey: !apple,
      }))).toBe(true)
    }
  })

  it("upgrades missing defaults once without replacing custom bindings or re-enabling cleared shortcuts", () => {
    const settings = defaultAppSettings()
    settings.shortcuts["document.new"] = ""
    settings.shortcuts["document.open"] = "Alt+F"
    settings.shortcuts["document.download"] = ""
    settings.shortcuts["document.save"] = defaultAppSettings().shortcuts["document.download"]
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({...settings, shortcutsVersion: 1}))
    const loaded = loadAppSettings()
    expect(loaded.shortcuts["document.new"]).toBe(defaultAppSettings().shortcuts["document.new"])
    expect(loaded.shortcuts["document.open"]).toBe("Alt+F")
    expect(loaded.shortcuts["document.download"]).toBe("")
    loaded.shortcuts["document.new"] = ""
    persistAppSettings(loaded)
    expect(loadAppSettings().shortcuts["document.new"]).toBe("")
  })

  it("omits removed insertion commands even from saved settings", async () => {
    const ids = ["insert.form", "insert.script", "insert.section"]
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({
      shortcuts: Object.fromEntries(ids.map(id => [id, "Alt+F"])),
    }))
    const settings = loadAppSettings()
    for(const id of ids) {
      expect(appCommands.some(command => command.id === id)).toBe(false)
      expect(settings.shortcuts).not.toHaveProperty(id)
    }
  })

  it("introduces commands and spaces adjacent command sections", async () => {
    const panel = await mountPanel()
    const root = panel.shadowRoot!
    expect(root.querySelector("#settings-editor")!.getAttribute("role")).toBe("tabpanel")
    expect(root.querySelector(".cloud-heading")!.localName).toBe("h2")
    expect(root.textContent).not.toContain("Name shown in")
    expect(root.querySelector("#settings-commands")!.firstElementChild!.className).toBe("shortcut-help")
    const sections = [...root.querySelectorAll<HTMLElement>(".command-section")]
    const gap = parseFloat(getComputedStyle(sections[0].querySelector(".command-list")!).gap)
      * parseFloat(getComputedStyle(document.documentElement).fontSize)
    for(const section of sections.slice(1)) expect(parseFloat(getComputedStyle(section).marginTop)).toBeCloseTo(gap)
  })

  it("drops excluded mark commands and their saved shortcuts", () => {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({
      shortcuts: Object.fromEntries(excludedMarkNames.map(name => [`text.${name}`, "Alt+Shift+M"])),
    }))
    const settings = loadAppSettings()
    for(const name of excludedMarkNames) {
      expect(appCommands.some(command => command.id === `text.${name}`)).toBe(false)
      expect(settings.shortcuts).not.toHaveProperty(`text.${name}`)
    }
  })

  it("defaults motion disabling to off", () => {
    expect(defaultAppSettings().disableAnimations).toBe(false)
  })

  it("defaults new documents to Document and validates saved layout choices", () => {
    expect(defaultAppSettings().defaultLayout).toBe("document")
    for(const value of ["document", "canvas", "slides", "board", "invalid", null]) {
      localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({defaultLayout: value}))
      expect(loadAppSettings().defaultLayout).toBe(value === "canvas" || value === "slides" || value === "board" ? value : "document")
    }
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({defaultTemplate: "slides"}))
    expect(loadAppSettings().defaultLayout).toBe("slides")
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({defaultLayout: "canvas", defaultTemplate: "slides"}))
    expect(loadAppSettings().defaultLayout).toBe("canvas")
  })

  it("changes the default layout while preserving other settings", async () => {
    const settings = {...defaultAppSettings(), language: "de"}
    const panel = await mountPanel(settings)
    const changes: AppSettings[] = []
    panel.addEventListener("settings-change", event => changes.push((event as CustomEvent<AppSettings>).detail))
    const select = panel.shadowRoot!.querySelector<HTMLSelectElement>("#default-layout")!
    expect([...select.options].map(option => option.textContent)).toEqual(["Document", "Canvas", "Slides", "Board"])
    expect(select.value).toBe("document")
    select.value = "board"
    select.dispatchEvent(new Event("change", {bubbles: true}))
    expect(changes.at(-1)).toMatchObject({defaultLayout: "board", language: "de"})
    expect(parseFloat(getComputedStyle(select.closest(".setting-card")!).marginTop))
      .toBe(parseFloat(getComputedStyle(document.documentElement).fontSize))
    panel.resetSettings()
    await panel.updateComplete
    expect(select.value).toBe("document")
  })

  it("emits motion changes while preserving the other settings", async () => {
    const settings = {...defaultAppSettings(), language: "de", updateDocumentLanguage: false}
    const panel = await mountPanel(settings)
    const changes: AppSettings[] = []
    panel.addEventListener("settings-change", event => {
      changes.push((event as CustomEvent<AppSettings>).detail)
    })
    const checkbox = panel.shadowRoot!.querySelector<HTMLInputElement>('section[aria-label="Motion"] input')!

    checkbox.checked = true
    checkbox.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
    checkbox.checked = false
    checkbox.dispatchEvent(new Event("change", {bubbles: true, composed: true}))

    expect(changes.map(change => change.disableAnimations)).toEqual([true, false])
    expect(changes[0].language).toBe(settings.language)
    expect(changes[0].updateDocumentLanguage).toBe(settings.updateDocumentLanguage)
    expect(changes[0].shortcuts).toEqual(settings.shortcuts)
  })

  it("describes and persists document language settings and shows every application command", async () => {
    const panel = await mountPanel()
    const root = panel.shadowRoot!
    const language = root.querySelector<HTMLSelectElement>('select[aria-label="Document language"]')!
    const changes: AppSettings[] = []
    panel.addEventListener("settings-change", event => {
      const settings = (event as CustomEvent<AppSettings>).detail
      changes.push(settings)
      persistAppSettings(settings)
    })

    expect(language.value).toBe("en-US")
    expect(root.querySelector('[aria-label="Language"]')!.textContent)
      .toContain("Language for new documents and widgets.")
    expect(root.querySelector('site-language-switcher[label="Editor language"]')).not.toBeNull()
    expect(root.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true)
    expect(root.querySelectorAll(".command-row")).toHaveLength(appCommands.length)
    expect(root.textContent).toContain("Save the active document")
    expect(root.textContent).toContain("Toggle bold formatting")

    language.value = "de-CH"
    language.dispatchEvent(new Event("change", {bubbles: true}))
    expect(changes.at(-1)?.language).toBe("de-CH")
    expect(loadAppSettings().language).toBe("de-CH")
    await panel.updateComplete
    expect(language.value).toBe("de-CH")
  })

  it("shows the saved legacy language without offering it as a supported choice", async () => {
    const panel = await mountPanel({...defaultAppSettings(), language: "de"})
    const picker = panel.shadowRoot!.querySelector<HTMLSelectElement>('select[aria-label="Document language"]')!
    expect(picker.value).toBe("de")
    expect(picker.selectedOptions[0].disabled).toBe(true)
    expect(picker.selectedOptions[0].textContent).toBe("German (current)")
    expect([...picker.options].filter(option => !option.disabled)).toHaveLength(60)

    panel.settings = {...panel.settings, language: "sr-Latn"}
    await panel.updateComplete
    expect(picker.value).toBe("sr-Latn")
    expect(picker.selectedOptions[0].disabled).toBe(true)
    expect([...picker.options].some(option => option.value === "de")).toBe(false)
  })

  it("switches the editor locale without changing the configured document language", async () => {
    const panel = await mountPanel({...defaultAppSettings(), language: "ja"})
    const switcher = panel.shadowRoot!.querySelector("site-language-switcher")!
    const select = switcher.shadowRoot!.querySelector("select")!
    const settingsChange = vi.fn()
    panel.addEventListener("settings-change", settingsChange)
    expect(select.options).toHaveLength(60)

    select.value = "zh-Hant"
    select.dispatchEvent(new Event("change", {bubbles: true}))
    await panel.updateComplete
    expect(language()).toBe("zh-Hant")
    expect(localStorage.getItem(siteLanguageKey)).toBe("zh-Hant")
    expect(panel.shadowRoot!.querySelector<HTMLSelectElement>("#document-language")?.value).toBe("ja")
    expect(settingsChange).not.toHaveBeenCalled()
  })

  it("places element-specific shortcuts in collapsed categories after general commands", async () => {
    const panel = await mountPanel()
    const root = panel.shadowRoot!
    const categories = [...root.querySelectorAll<HTMLDetailsElement>("details.command-category:not(.developer-settings)")]

    expect(categories.map(category => category.querySelector("summary")!.textContent))
      .toEqual(["Table commands", "Graphic commands"])
    expect([...root.querySelector("#settings-commands")!.children].slice(-2)).toEqual(categories)
    for(const [index, section] of ["Table", "Graphic"].entries()) {
      expect(categories[index].open).toBe(false)
      expect([...categories[index].querySelectorAll(".command-label")].map(label => label.textContent))
        .toEqual(appCommands.filter(command => command.section === section).map(command => command.label))
    }
    expect(root.querySelector('section[aria-label="Insert commands"]')!.closest("details")).toBeNull()
  })

  it("edits shortcuts inside an expanded category without collapsing it", async () => {
    const panel = await mountPanel()
    const category = panel.shadowRoot!.querySelector<HTMLDetailsElement>("details.command-category:not(.developer-settings)")!
    category.open = true
    const button = category.querySelector<HTMLButtonElement>("button")!
    button.click()
    await panel.updateComplete
    button.dispatchEvent(shortcutEvent("Alt+Shift+9"))
    await panel.updateComplete

    expect(panel.settings.shortcuts["table.rowAbove"]).toBe("Alt+Shift+9")
    expect(category.open).toBe(true)
    expect(button.textContent).toContain("9")
  })

  it("keeps developer settings collapsed above keyboard shortcuts and preserves expansion while changing settings", async () => {
    const panel = await mountPanel()
    const root = panel.shadowRoot!
    const category = root.querySelector<HTMLDetailsElement>(".developer-settings")!
    const cloudSettings = root.querySelector('[aria-label="Identity and cloud services"]')!
    expect(category.closest("#settings-editor")).not.toBeNull()
    expect(cloudSettings.closest("#settings-cloud")).not.toBeNull()
    expect(category.querySelector("summary")!.textContent).toBe("Developer settings")
    expect(category.open).toBe(false)
    expect([...category.querySelectorAll(".checkbox-label")].map(label => label.textContent)).toEqual(["Auto-reload packages", "Autosave cloud on bundle change"])
    category.open = true
    category.querySelector<HTMLInputElement>("input")!.click()
    await panel.updateComplete
    expect(panel.settings.autoReloadPackages).toBe(false)
    expect(category.open).toBe(true)
  })

  it("swaps an occupied shortcut and explains the change", async () => {
    const panel = await mountPanel()
    const settings = defaultAppSettings()
    let changed: AppSettings | undefined
    panel.addEventListener("settings-change", event => {
      changed = (event as CustomEvent<AppSettings>).detail
    })
    const save = panel.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[aria-label="Configure shortcut for Save"]',
    )!
    save.click()
    await panel.updateComplete
    save.dispatchEvent(shortcutEvent(settings.shortcuts["document.print"]))
    await panel.updateComplete

    expect(changed?.shortcuts["document.save"]).toBe(settings.shortcuts["document.print"])
    expect(changed?.shortcuts["document.print"]).toBe(settings.shortcuts["document.save"])
    expect(panel.shadowRoot!.querySelector(".status")?.textContent).toContain("swapped")
  })

  it("rejects reserved browser shortcuts while continuing to record", async () => {
    const panel = await mountPanel()
    const save = panel.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[aria-label="Configure shortcut for Save"]',
    )!
    save.click()
    await panel.updateComplete
    save.dispatchEvent(new KeyboardEvent("keydown", {
      key: "F4",
      code: "F4",
      altKey: true,
      bubbles: true,
      composed: true,
      cancelable: true,
    }))
    await panel.updateComplete

    expect(panel.shadowRoot!.querySelector(".status")?.textContent).toContain("reserved")
    expect(save.hasAttribute("data-recording")).toBe(true)
  })

  it.each(["Alt+Shift+9", "Escape", "Backspace", "Delete"])("focuses the shortcut recorder and handles %s through the settings dialog", async key => {
    const ribbon = new AppRibbon()
    document.body.append(ribbon)
    await ribbon.updateComplete
    await (ribbon as any).showRibbonDialog("settings")
    const root = ribbon.shadowRoot!
    const commands = root.querySelector<HTMLButtonElement>("#settings-tab-commands")!
    commands.click()
    await ribbon.updateComplete
    const panel = root.querySelector<SettingsPanel>("settings-panel")!
    await panel.updateComplete
    commands.focus()
    const save = panel.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Configure shortcut for Save"]')!
    const originalShortcut = panel.settings.shortcuts["document.save"]
    // The ribbon cancels native pointer focus to preserve the document selection.
    save.dispatchEvent(new MouseEvent("mousedown", {bubbles: true, composed: true, cancelable: true}))
    save.click()
    await panel.updateComplete
    expect(panel.shadowRoot!.activeElement).toBe(save)
    panel.shadowRoot!.activeElement!.dispatchEvent(shortcutEvent(key))
    await panel.updateComplete
    await ribbon.updateComplete

    const expectedShortcut = key === "Escape" ? originalShortcut : key === "Alt+Shift+9" ? key : ""
    expect(panel.settings.shortcuts["document.save"]).toBe(expectedShortcut)
    expect(loadAppSettings().shortcuts["document.save"]).toBe(expectedShortcut)
    expect(save.hasAttribute("data-recording")).toBe(false)
    expect(root.querySelector<HTMLDialogElement>("#settings-dialog")!.open).toBe(true)
  })

  it("keeps the settings dialog open when Escape cancels shortcut recording", async () => {
    const ribbon = new AppRibbon()
    document.body.append(ribbon)
    await ribbon.updateComplete
    await (ribbon as any).showRibbonDialog("settings")
    const dialog = ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#settings-dialog")!
    const panel = dialog.querySelector<SettingsPanel>("settings-panel")!
    await panel.updateComplete
    const save = panel.shadowRoot!.querySelector<HTMLButtonElement>(
      'button[aria-label="Configure shortcut for Save"]',
    )!
    const originalShortcut = panel.settings.shortcuts["document.save"]
    save.click()
    await panel.updateComplete
    save.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      composed: true,
      cancelable: true,
    }))
    const cancel = new Event("cancel", {cancelable: true})
    dialog.dispatchEvent(cancel)
    await panel.updateComplete

    expect(cancel.defaultPrevented).toBe(true)
    expect(dialog.open).toBe(true)
    expect(panel.settings.shortcuts["document.save"]).toBe(originalShortcut)
    expect(save.hasAttribute("data-recording")).toBe(false)
  })

  it("resets and persists settings through the ribbon", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "File"
    document.body.append(ribbon)
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    menu.dispatchEvent(new CustomEvent("ribbon-button-click", {detail: {label: "Settings"}, bubbles: true, composed: true}))
    await ribbon.updateComplete
    const panel = ribbon.shadowRoot!.querySelector<SettingsPanel>("settings-panel")!
    await panel.updateComplete
    const changed = {
      ...defaultAppSettings(),
      language: "de",
      updateDocumentLanguage: false,
      disableAnimations: true,
      shortcuts: {...defaultAppSettings().shortcuts, "document.save": "Alt+S"},
    }
    panel.dispatchEvent(new CustomEvent("settings-change", {
      detail: changed,
      bubbles: true,
      composed: true,
    }))
    await ribbon.updateComplete

    expect(ribbon.settings).toEqual(changed)
    expect(JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY)!)).toEqual({...changed, shortcutsVersion: 4})

    ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".reset-settings-button")!.click()
    await panel.updateComplete
    expect(ribbon.settings).toEqual(defaultAppSettings())
    expect(JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY)!)).toEqual({...defaultAppSettings(), shortcutsVersion: 4})
    expect(panel.shadowRoot!.querySelector(".status")?.textContent).toContain("Settings reset")
    expect(ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#settings-dialog")!.open).toBe(true)
  })

  it("loads motion settings compatibly with older and malformed stored values", () => {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({language: "de"}))
    expect(loadAppSettings().disableAnimations).toBe(false)

    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({disableAnimations: "yes"}))
    expect(loadAppSettings().disableAnimations).toBe(false)

    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({disableAnimations: true}))
    expect(loadAppSettings().disableAnimations).toBe(true)
  })
})

describe("settings dialog", () => {
  it("switches Editor, AI, Cloud and Commands beside the heading, supports keyboard navigation, and preserves provider drafts", async () => {
    const ribbon = new AppRibbon()
    document.body.append(ribbon)
    await ribbon.updateComplete
    await (ribbon as any).showRibbonDialog("settings")
    const root = ribbon.shadowRoot!
    const panel = root.querySelector<SettingsPanel>("settings-panel")!
    await panel.updateComplete
    const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    expect(tabs.map(tab => tab.textContent)).toEqual(["Editor", "AI", "Cloud", "Commands"])
    const heading = root.querySelector<HTMLElement>("#settings-dialog-title")!
    expect(heading.nextElementSibling?.getAttribute("role")).toBe("tablist")
    expect(root.querySelector(".reset-settings-button")!.textContent).toBe("Reset")
    expect(panel.shadowRoot!.querySelectorAll('[role="tabpanel"]:not([hidden])')).toHaveLength(1)
    expect(panel.shadowRoot!.querySelector<HTMLElement>("#settings-editor")!.hidden).toBe(false)
    tabs[0].dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true}))
    await ribbon.updateComplete
    await panel.updateComplete
    expect(tabs[1].getAttribute("aria-selected")).toBe("true")
    expect(root.activeElement).toBe(tabs[1])
    expect(panel.shadowRoot!.querySelector<HTMLElement>("#settings-ai")!.hidden).toBe(false)
    expect(panel.shadowRoot!.querySelector('#settings-ai [aria-label="AI availability"] input[type="checkbox"]')).not.toBeNull()
    expect(panel.shadowRoot!.querySelector('#settings-editor [aria-label="AI availability"]')).toBeNull()
    const ai = panel.querySelector("ai-settings-dialog")!
    await ai.updateComplete
    expect(ai.embedded).toBe(true)
    expect(ai.shadowRoot!.querySelector("dialog")).toBeNull()
    expect(panel.shadowRoot!.querySelector<HTMLSlotElement>('slot[name="ai"]')!.assignedElements()).toEqual([ai])
    const name = ai.shadowRoot!.querySelector<HTMLInputElement>('input:not([inputmode="url"])')!
    name.value = "Unsaved provider"
    name.dispatchEvent(new InputEvent("input", {bubbles: true}))
    tabs[3].click()
    await ribbon.updateComplete
    await panel.updateComplete
    expect(panel.shadowRoot!.querySelector<HTMLElement>("#settings-commands")!.hidden).toBe(false)
    expect(panel.shadowRoot!.querySelector<HTMLElement>("#settings-ai")!.hidden).toBe(true)
    expect(panel.shadowRoot!.querySelectorAll('[role="tabpanel"]:not([hidden])')).toHaveLength(1)
    tabs[1].click()
    await ribbon.updateComplete
    await ai.updateComplete
    expect(ai.shadowRoot!.querySelector<HTMLInputElement>('input:not([inputmode="url"])')!.value).toBe("Unsaved provider")
  })

  it("opens Settings from its separated file-menu group", async () => {
    const ribbon = new AppRibbon()
    document.body.append(ribbon)
    await ribbon.updateComplete
    ribbon.menuOpen = true
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    const dialog = ribbon.shadowRoot!.querySelector<HTMLDialogElement>("#settings-dialog")!

    const settings = menu.shadowRoot!.querySelector<HTMLButtonElement>(
      '.item[title="Settings"]',
    )!
    expect(settings.title).toBe("Settings")
    const section = settings.closest("section")!
    expect(section.previousElementSibling).not.toBeNull()
    expect(getComputedStyle(section).borderTopStyle).toBe("solid")
    expect(getComputedStyle(section).borderTopWidth).toBe("1px")
    expect(dialog.open).toBe(false)
    settings.click()
    await ribbon.updateComplete
    expect(dialog.open).toBe(true)
    const panel = dialog.querySelector<SettingsPanel>("settings-panel")!
    await panel.updateComplete
    const nav = dialog.querySelector<HTMLElement>("nav")!
    const main = dialog.querySelector<HTMLElement>("main")!
    const close = nav.querySelector<HTMLButtonElement>(".settings-close-button")!
    expect(nav.querySelector("h2")?.textContent).toBe("Settings")
    expect(close.previousElementSibling?.textContent?.trim()).toBe("Reset")
    const versionLabel = nav.querySelector<HTMLElement>(".settings-version")!
    expect(versionLabel.textContent?.trim()).toBe(`WebWriter ${version}`)
    expect(getComputedStyle(versionLabel).color).toBe("#687383")
    expect(close.textContent?.trim()).toBe("")
    expect(close.querySelector("svg")).not.toBeNull()
    expect(getComputedStyle(close).borderTopWidth).toBe("0px")
    expect(main.contains(panel)).toBe(true)
    expect(main.contains(nav)).toBe(false)
    expect(getComputedStyle(main).overflowY).toBe("auto")
    expect(getComputedStyle(dialog).overflow).toBe("hidden")
    expect(panel.shadowRoot!.querySelector(".settings-header")).toBeNull()
    expect(panel.shadowRoot!.querySelector(".reset-button")).toBeNull()
    const licenses = panel.shadowRoot!.querySelector<HTMLDialogElement>("#licenses-dialog")!
    const licensesLink = nav.querySelector<HTMLButtonElement>(".licenses-link")!
    expect(licensesLink.textContent).toBe("View licenses")
    expect(licensesLink.parentElement).toBe(versionLabel.parentElement)
    expect(parseFloat(getComputedStyle(licensesLink).fontSize)).toBeLessThan(parseFloat(getComputedStyle(versionLabel).fontSize))
    licensesLink.click()
    expect(licenses.open).toBe(true)
    licenses.querySelector<HTMLButtonElement>("button")!.click()
    await ribbon.updateComplete
    expect(licenses.open).toBe(false)
    expect(dialog.open).toBe(true)
    expect(["", "none"]).toContain(getComputedStyle(panel.shadowRoot!.querySelector(".setting-card")!).borderTopStyle)
    expect(ribbon.activeMenu).toBe("Start")
    dialog.close()
    expect(dialog.open).toBe(false)
  })
})

it("omits the removed style toolbox option and ignores its saved preference", async () => {
  expect(defaultAppSettings()).not.toHaveProperty("showStyleToolbox")
  for(const value of [undefined, "yes", true, false]) {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({showStyleToolbox: value}))
    const settings = loadAppSettings()
    expect(settings).not.toHaveProperty("showStyleToolbox")
    persistAppSettings(settings)
    expect(JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY)!)).not.toHaveProperty("showStyleToolbox")
  }
  const panel = await mountPanel()
  expect(panel.shadowRoot!.querySelector('section[aria-label="Toolbox"]')).toBeNull()
  expect(panel.shadowRoot!.textContent).not.toContain("Show style toolbox")
})


it("persists global auto-reload under Local packages settings", async () => {
  expect(defaultAppSettings().autoReloadPackages).toBe(true)
  for(const value of [undefined, "no", true, false]) {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({autoReloadPackages: value}))
    expect(loadAppSettings().autoReloadPackages).toBe(value !== false)
  }
  const panel = await mountPanel()
  const changes: AppSettings[] = []
  panel.addEventListener("settings-change", event => changes.push((event as CustomEvent<AppSettings>).detail))
  const input = panel.shadowRoot!.querySelectorAll<HTMLInputElement>('section[aria-label="Local packages"] input')[0]
  expect(input.checked).toBe(true)
  input.click()
  expect(changes.at(-1)!.autoReloadPackages).toBe(false)
  persistAppSettings(changes.at(-1)!)
  expect(loadAppSettings().autoReloadPackages).toBe(false)
})

it("lets users disable automatic published widget updates in Editor settings", async () => {
  const panel = await mountPanel()
  const input = panel.shadowRoot!.querySelector<HTMLInputElement>('section[aria-label="Widget updates"] input')!
  expect(input.checked).toBe(true)
  panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
  input.click()
  expect(loadAppSettings().autoUpdatePackages).toBe(false)
  expect(loadAppSettings().autoReloadPackages).toBe(true)
})


it("offers Disable AI, validates its saved value, and persists the preference", async () => {
  expect(defaultAppSettings().disableAI).toBe(false)
  for(const value of [undefined, "yes", true, false]) {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({disableAI: value}))
    expect(loadAppSettings().disableAI).toBe(value === true)
  }
  const panel = await mountPanel()
  const checkbox = panel.shadowRoot!.querySelector<HTMLInputElement>('section[aria-label="AI availability"] input')!
  expect(checkbox.checked).toBe(false)
  panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
  checkbox.click()
  expect(panel.settings.disableAI).toBe(true)
  expect(loadAppSettings().disableAI).toBe(true)
  checkbox.click()
  expect(loadAppSettings().disableAI).toBe(false)
})

it("lets AI install widget packages by default, validates the saved value, and persists the preference", async () => {
  expect(defaultAppSettings().allowAIPackageInstall).toBe(true)
  for(const value of [undefined, "no", true, false]) {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({allowAIPackageInstall: value}))
    expect(loadAppSettings().allowAIPackageInstall).toBe(value !== false)
  }
  localStorage.removeItem(APP_SETTINGS_STORAGE_KEY)
  const panel = await mountPanel()
  const label = [...panel.shadowRoot!.querySelectorAll<HTMLElement>('#settings-ai .checkbox-label')].find(element => element.textContent === "Let AI install widget packages")!
  const checkbox = label.closest("label")!.querySelector<HTMLInputElement>("input")!
  expect(checkbox.checked).toBe(true)
  panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
  checkbox.click()
  expect(loadAppSettings().allowAIPackageInstall).toBe(false)
})

it("offers and persists the guided tour preference", async () => {
  expect(defaultAppSettings().showGuidedTour).toBe(true)
  for(const value of [undefined, "yes", true, false]) {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({showGuidedTour: value}))
    expect(loadAppSettings().showGuidedTour).toBe(value === true || value === false ? value : true)
  }
  const panel = await mountPanel()
  const checkbox = panel.shadowRoot!.querySelector<HTMLInputElement>('section[aria-label="Guided tour"] input')!
  expect(checkbox.checked).toBe(true)
  panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
  checkbox.click()
  expect(panel.settings.showGuidedTour).toBe(false)
  expect(loadAppSettings().showGuidedTour).toBe(false)
  checkbox.click()
  expect(loadAppSettings().showGuidedTour).toBe(true)
})


it("keeps cloud bundle autosave off by default and offers a persisted developer setting", async () => {
  expect(defaultAppSettings().autosaveCloudOnBundleChange).toBe(false)
  for(const value of [undefined, "yes", true, false]) {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({autosaveCloudOnBundleChange: value}))
    expect(loadAppSettings().autosaveCloudOnBundleChange).toBe(value === true)
  }
  const panel = await mountPanel()
  const developer = panel.shadowRoot!.querySelector<HTMLDetailsElement>(".developer-settings")!
  expect(developer.open).toBe(false)
  const label = [...developer.querySelectorAll("label")].find(label => label.textContent?.includes("Autosave cloud on bundle change"))!
  const checkbox = label.querySelector<HTMLInputElement>("input")!
  expect(checkbox.checked).toBe(false)
  panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
  checkbox.click()
  expect(loadAppSettings().autosaveCloudOnBundleChange).toBe(true)
})

const configuredService = {id: "cloud", type: "url" as const, url: "https://cloud.example", username: "ada"}
const sessionMetadata = {
  kind: "webwriter-cloud-service", version: 1, authentication: "bearer",
  apiBaseUrl: "https://cloud.example/api", signInUrl: "https://cloud.example/api/sign-in",
  collaborationUrl: "wss://cloud.example", adminUrl: "https://cloud.example/admin", capabilities: ["documents"],
  user: {id: "ada", name: "Ada"},
}
const cloudResponse = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status, headers: {"Content-Type": "application/json"}})

describe("identity and cloud settings", () => {
  it("migrates the saved offline username to the local username", () => {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({offlineUsername: "Ada", shortcutsVersion: 2}))
    expect(loadAppSettings().localUsername).toBe("Ada")
    const saved = JSON.parse(localStorage.getItem(APP_SETTINGS_STORAGE_KEY)!)
    expect(saved.localUsername).toBe("Ada")
    expect(saved).not.toHaveProperty("offlineUsername")
  })

  it("prefers the local username when legacy settings also contain an offline username", () => {
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({localUsername: "", offlineUsername: "Ada", shortcutsVersion: 2}))
    expect(loadAppSettings().localUsername).toBe("")
  })

  it("persists the local name, multiple providers, and only one active provider without passwords", async () => {
    vi.stubGlobal("fetch", vi.fn(async(url: string, init?: RequestInit) => {
      const origin = new URL(url).origin
      const session = {...sessionMetadata, apiBaseUrl: `${origin}/api`, signInUrl: `${origin}/api/sign-in`,
        collaborationUrl: origin.replace(/^http/, "ws"), adminUrl: `${origin}/admin`}
      return cloudResponse(init?.method === "POST" ? {session, accessToken: "access-token"} : {...session, user: null})
    }))
    // Edumix opens its sign-in window; this service answers with a password session, so it closes again.
    const closeWindow = vi.fn()
    vi.mocked(openCloudSignInWindow).mockReturnValue(closeWindow)
    const panel = await mountPanel()
    panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
    const root = panel.shadowRoot!
    const name = root.querySelector<HTMLInputElement>("#local-username")!
    name.value = "Local Ada"
    name.dispatchEvent(new Event("input"))
    const click = (label: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === label)!.click()
    const submitProvider = async () => {
      const form = root.querySelector<HTMLFormElement>(".new-provider")!
      // Edumix signs in on its identity provider; only custom providers ask for credentials here.
      const username = form.querySelector<HTMLInputElement>('[name="username"]')
      const password = form.querySelector<HTMLInputElement>('[name="password"]')
      if(username) username.value = "ada"
      if(password) password.value = "transient-password"
      form.dispatchEvent(new Event("submit", {cancelable: true}))
      await vi.waitFor(() => expect(panel.settings.cloudServices.at(-1)?.accessToken).toBe("access-token"))
      await panel.updateComplete
    }
    click("edumix.eu")
    await panel.updateComplete
    expect(panel.settings.cloudServices).toHaveLength(0)
    await submitProvider()
    click("Custom provider")
    await panel.updateComplete
    const url = root.querySelector<HTMLInputElement>('.new-provider [name="url"]')!
    url.value = "cloud.example"
    await submitProvider()
    expect(panel.settings.cloudServices.map(service => service.type)).toEqual(["edumix", "url"])
    expect(openCloudSignInWindow).toHaveBeenCalledOnce()
    expect(closeWindow).toHaveBeenCalledOnce()
    expect(panel.settings.cloudServices[1].url).toBe("https://cloud.example")
    const radios = root.querySelectorAll<HTMLInputElement>('input[name="active-cloud"]')
    radios[1].click()
    await panel.updateComplete
    radios[2].click()
    await panel.updateComplete
    expect([...radios].filter(input => input.checked)).toHaveLength(1)
    expect(loadAppSettings().localUsername).toBe("Local Ada")
    expect(loadAppSettings().activeCloudServiceId).toBe(panel.settings.cloudServices[1].id)
    persistAppSettings({...panel.settings, cloudServices: [{...configuredService, password: "secret"} as any]})
    expect(localStorage.getItem(APP_SETTINGS_STORAGE_KEY)).not.toContain("secret")
    expect(loadAppSettings().cloudServices[0]).not.toHaveProperty("password")
  })

  it("signs in inside settings, stores the token, selects that provider, and clears the password", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(cloudResponse({...sessionMetadata, user: null}))
      .mockResolvedValueOnce(cloudResponse({session: sessionMetadata, accessToken: "access-token", expiresIn: 3600})))
    const panel = await mountPanel({...defaultAppSettings(), cloudServices: [configuredService]})
    panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
    const password = panel.shadowRoot!.querySelector<HTMLInputElement>('input[type="password"]')!
    password.value = "never-store-this"
    panel.shadowRoot!.querySelector(".cloud-service form")!.dispatchEvent(new Event("submit", {cancelable: true}))
    await vi.waitFor(() => expect(loadAppSettings().cloudServices[0].accessToken).toBe("access-token"))
    expect(loadAppSettings().activeCloudServiceId).toBe("cloud")
    expect(password.value).toBe("")
    expect(localStorage.getItem(APP_SETTINGS_STORAGE_KEY)).not.toContain("never-store-this")
    expect(panel.shadowRoot!.textContent).toContain("Signed in")
  })

  it("sends an Edumix sign-in to the advertised identity provider without asking for a password", async () => {
    const oidc = {issuer: "https://auth.example/realms/edumix", clientId: "webwriter"}
    vi.stubGlobal("fetch", vi.fn(async () => cloudResponse({...sessionMetadata, signInUrl: undefined, oidc, user: null})))
    const panel = await mountPanel()
    panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
    const root = panel.shadowRoot!
    ;[...root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "edumix.eu")!.click()
    await panel.updateComplete
    const form = root.querySelector<HTMLFormElement>(".new-provider")!
    expect(form.querySelector('[name="password"]')).toBeNull()
    expect(form.querySelector('[name="username"]')).toBeNull()
    const closeWindow = vi.fn()
    vi.mocked(openCloudSignInWindow).mockReturnValue(closeWindow)
    vi.mocked(startCloudSignIn).mockResolvedValue({accessToken: "keycloak-token", expiresAt: Date.now() + 300_000})
    form.requestSubmit()
    expect(openCloudSignInWindow).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(loadAppSettings().cloudServices[0]?.accessToken).toBe("keycloak-token"))
    const [service] = loadAppSettings().cloudServices
    expect(vi.mocked(startCloudSignIn).mock.calls[0][0]).toMatchObject({id: service.id, type: "edumix", oidc})
    expect(service).toMatchObject({type: "edumix", oidc})
    expect(loadAppSettings().activeCloudServiceId).toBe(service.id)
    expect(closeWindow).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledOnce()
    expect(vi.mocked(fetch).mock.calls[0][1]?.body).toBeUndefined()
    expect(root.querySelector('[role="alert"]')).toBeNull()
  })

  it("treats a closed sign-in window as a change of mind, not an error", async () => {
    const oidc = {issuer: "https://auth.example/realms/edumix", clientId: "webwriter"}
    vi.mocked(openCloudSignInWindow).mockReturnValue(vi.fn())
    vi.mocked(startCloudSignIn).mockRejectedValue(new Error("Popup closed by user"))
    const panel = await mountPanel({...defaultAppSettings(), cloudServices: [{...configuredService, type: "edumix", url: "https://edumix.eu", oidc}]})
    panel.shadowRoot!.querySelector<HTMLFormElement>(".cloud-service form")!.requestSubmit()
    await vi.waitFor(() => expect(startCloudSignIn).toHaveBeenCalledOnce())
    await panel.updateComplete
    expect(panel.settings.cloudServices[0].accessToken).toBeUndefined()
    expect(panel.shadowRoot!.querySelector('[role="alert"]')).toBeNull()
  })

  it.each(["", "unused-password"])("adds a no-auth local provider through its loopback alias without requiring credentials (%s)", async suppliedPassword => {
    const session = {...sessionMetadata, kind: "webwriter-dev-server", authentication: "none",
      apiBaseUrl: "http://127.0.0.1:1234/api", collaborationUrl: "ws://127.0.0.1:1234", adminUrl: "http://127.0.0.1:1234/admin"}
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => cloudResponse(session)))
    const panel = await mountPanel()
    panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
    const root = panel.shadowRoot!
    const custom = [...root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Custom provider")!
    custom.click()
    await panel.updateComplete
    const form = root.querySelector<HTMLFormElement>(".new-provider")!
    form.querySelector<HTMLInputElement>('[name="url"]')!.value = "http://localhost:1234"
    const username = form.querySelector<HTMLInputElement>('[name="username"]')!
    const password = form.querySelector<HTMLInputElement>('[name="password"]')!
    expect(username.required).toBe(false)
    expect(password.required).toBe(false)
    password.value = suppliedPassword
    form.requestSubmit()
    await vi.waitFor(() => expect(panel.settings.cloudServices[0]?.authentication).toBe("none"))
    await panel.updateComplete
    const saved = loadAppSettings()
    expect(saved.cloudServices[0].url).toBe(session.apiBaseUrl)
    expect(saved.activeCloudServiceId).toBe(saved.cloudServices[0].id)
    expect(saved.cloudServices[0].accessToken).toBeUndefined()
    expect(password.value).toBe("")
    expect(root.querySelector('[role="alert"]')).toBeNull()
    expect(root.querySelector('.cloud-service:not(.local-settings) input[type="password"]')).toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
    expect(vi.mocked(fetch).mock.calls[0][1]?.body).toBeUndefined()
  })

  it("clears failed credentials and keeps the existing active provider", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(cloudResponse(sessionMetadata))
      .mockResolvedValueOnce(cloudResponse({message: "Invalid credentials"}, 401)))
    const panel = await mountPanel({...defaultAppSettings(), cloudServices: [configuredService]})
    const password = panel.shadowRoot!.querySelector<HTMLInputElement>('input[type="password"]')!
    password.value = "wrong"
    panel.shadowRoot!.querySelector(".cloud-service form")!.dispatchEvent(new Event("submit", {cancelable: true}))
    await vi.waitFor(() => expect(panel.shadowRoot!.querySelector('[role="alert"]')?.textContent).toContain("Invalid credentials"))
    expect(password.value).toBe("")
    expect(panel.settings.activeCloudServiceId).toBeNull()
    expect(panel.settings.cloudServices[0].accessToken).toBeUndefined()
  })

  it("does not transfer a password to another provider when one is removed", async () => {
    const second = {...configuredService, id: "second", url: "https://second.example"}
    const panel = await mountPanel({...defaultAppSettings(), cloudServices: [configuredService, second]})
    const passwords = panel.shadowRoot!.querySelectorAll<HTMLInputElement>('input[type="password"]')
    passwords[0].value = "first-secret"
    passwords[1].value = "second-secret"
    panel.shadowRoot!.querySelector<HTMLButtonElement>(".cloud-service > .cloud-remove")!.click()
    await panel.updateComplete
    expect(panel.shadowRoot!.querySelector<HTMLInputElement>('input[type="password"]')!.value).toBe("second-secret")
    panel.remove()
    expect(passwords[1].value).toBe("")
  })
})

it("cancels a settings sign-in when the panel closes and ignores the late result", async () => {
  let complete!: (response: Response) => void
  const pending = new Promise<Response>(resolve => {complete = resolve})
  const fetch = vi.fn().mockResolvedValueOnce(cloudResponse(sessionMetadata)).mockReturnValueOnce(pending)
  vi.stubGlobal("fetch", fetch)
  const panel = await mountPanel({...defaultAppSettings(), cloudServices: [configuredService]})
  const changes = vi.fn()
  panel.addEventListener("settings-change", changes)
  const password = panel.shadowRoot!.querySelector<HTMLInputElement>('input[type="password"]')!
  password.value = "transient-password"
  panel.shadowRoot!.querySelector(".cloud-service form")!.dispatchEvent(new Event("submit", {cancelable: true}))
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  panel.remove()
  expect(password.value).toBe("")
  expect(fetch.mock.calls[1][1].signal.aborted).toBe(true)
  complete(cloudResponse({session: sessionMetadata, accessToken: "late-token"}))
  await pending
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(changes).not.toHaveBeenCalled()
  expect(panel.settings.cloudServices[0].accessToken).toBeUndefined()
})

it("reveals the selected provider form, clears credentials when switching or cancelling, and reuses the app icon", async () => {
  const panel = await mountPanel({...defaultAppSettings(), cloudServices: [{...configuredService, type: "edumix", url: "https://edumix.eu"}]})
  const root = panel.shadowRoot!
  const choices = root.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Provider type"] button')
  expect(choices).toHaveLength(2)
  expect(root.querySelector(".new-provider")).toBeNull()
  // Absolute, from WebWriter's own origin, so it also loads when another page embeds the editor.
  expect(root.querySelector<HTMLImageElement>(".cloud-service-header img")!.getAttribute("src")).toBe(appIconUrl)
  expect(appIconUrl).toMatch(/^[a-z]+:\/\/.*\/assets\/app-icon-transparent\.svg$/)
  const remove = root.querySelector<HTMLButtonElement>(".cloud-remove")!
  expect(remove.textContent).toBe("×")
  expect(remove.getAttribute("aria-label")).toBe("Remove edumix.eu")
  choices[0].click()
  await panel.updateComplete
  expect(choices[0].getAttribute("aria-pressed")).toBe("true")
  expect(root.querySelector('.new-provider [name="url"]')).toBeNull()
  expect(root.textContent).not.toContain("Passwords are never saved")
  expect(root.querySelector('.new-provider [name="password"]')).toBeNull()
  expect(root.querySelector(".new-provider")!.textContent).toContain("WebWriter never sees your password")
  choices[1].click()
  await panel.updateComplete
  expect(choices[0].getAttribute("aria-pressed")).toBe("false")
  expect(choices[1].getAttribute("aria-pressed")).toBe("true")
  expect(root.querySelector('.new-provider [name="url"]')).not.toBeNull()
  expect(root.querySelector<HTMLInputElement>('.new-provider [name="password"]')!.value).toBe("")
  root.querySelector<HTMLInputElement>('.new-provider [name="password"]')!.value = "discard-on-cancel"
  root.querySelector<HTMLButtonElement>('.new-provider button[type="button"]')!.click()
  await panel.updateComplete
  expect(root.querySelector(".new-provider")).toBeNull()
  expect(choices[1].getAttribute("aria-pressed")).toBe("false")
  expect(panel.settings.cloudServices).toHaveLength(1)
  remove.click()
  await panel.updateComplete
  expect(panel.settings.cloudServices).toHaveLength(0)
})

it("keeps the local username beside Local and disables it while a cloud service is selected", async () => {
  const panel = await mountPanel({...defaultAppSettings(), localUsername: "Local Ada", cloudServices: [configuredService], activeCloudServiceId: configuredService.id})
  const root = panel.shadowRoot!
  const local = root.querySelector<HTMLInputElement>('.local-settings input[type="radio"]')!
  const username = root.querySelector<HTMLInputElement>("#local-username")!
  expect(local.closest("label")!.textContent?.trim()).toBe("Local")
  expect(username.getAttribute("aria-label")).toBe("Local username")
  expect(local.closest(".local-settings")!.contains(username)).toBe(true)
  expect(local.closest(".cloud-service")!.hasAttribute("data-active")).toBe(false)
  expect(username.value).toBe("Local Ada")
  expect(username.disabled).toBe(true)
  local.click()
  await panel.updateComplete
  expect(username.disabled).toBe(false)
  expect(local.closest(".cloud-service")!.hasAttribute("data-active")).toBe(true)
  username.value = "Another name"
  username.dispatchEvent(new Event("input"))
  root.querySelector<HTMLInputElement>('.cloud-service:not(.local-settings) input[type="radio"]')!.click()
  await panel.updateComplete
  expect(username.disabled).toBe(true)
  expect(username.value).toBe("Another name")
})

it("allows a dev-server display name without exposing password or sign-in controls", async () => {
  const service = {...configuredService, url: "http://localhost:1234/api", username: "Local developer", authentication: "none" as const}
  const panel = await mountPanel({...defaultAppSettings(), cloudServices: [service], activeCloudServiceId: service.id})
  panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
  const card = panel.shadowRoot!.querySelector(".cloud-service:not(.local-settings)")!
  const username = card.querySelector<HTMLInputElement>('[name="username"]')!
  expect(username.value).toBe("Local developer")
  expect(card.querySelector('input[type="password"]')).toBeNull()
  expect(card.querySelector('button[type="submit"]')).toBeNull()
  username.value = "Dev Ada"
  username.dispatchEvent(new Event("input"))
  await panel.updateComplete
  expect(loadAppSettings().cloudServices[0].username).toBe("Dev Ada")
  expect(loadAppSettings().activeCloudServiceId).toBe(service.id)
})


it("updates and saves the keyboard layout used for shortcut labels", async () => {
  const panel = await mountPanel()
  panel.tab = "Commands"
  panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
  await panel.updateComplete
  const select = panel.shadowRoot!.querySelector<HTMLSelectElement>("#keyboard-layout")!
  select.value = "qwertz"
  select.dispatchEvent(new Event("change", {bubbles: true}))
  await panel.updateComplete
  expect(loadAppSettings().keyboardLayout).toBe("qwertz")
  const undo = panel.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Configure shortcut for Undo"]')!
  expect(undo.textContent).toContain("Z")
  expect(panel.settings.shortcuts["editor.undo"]).toBe(defaultAppSettings().shortcuts["editor.undo"])
})


it.each(["awerty", "querty", "dvorak", "colemak", "workman"] as const)("offers and saves %s", async layout => {
  const panel = await mountPanel()
  panel.tab = "Commands"
  panel.addEventListener("settings-change", event => persistAppSettings((event as CustomEvent<AppSettings>).detail))
  await panel.updateComplete
  const select = panel.shadowRoot!.querySelector<HTMLSelectElement>("#keyboard-layout")!
  select.value = layout
  select.dispatchEvent(new Event("change", {bubbles: true}))
  await panel.updateComplete
  expect(select.value).toBe(layout)
  expect(loadAppSettings().keyboardLayout).toBe(layout)
})


it("records a physical history key even when its code matches the default", async () => {
  const settings = defaultAppSettings()
  settings.keyboardLayout = "qwertz"
  const panel = await mountPanel(settings)
  const undo = panel.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Configure shortcut for Undo"]')!
  undo.click()
  await panel.updateComplete
  const apple = settings.shortcuts["editor.undo"].startsWith("Meta+")
  undo.dispatchEvent(new KeyboardEvent("keydown", {key: "y", code: "KeyZ", metaKey: apple, ctrlKey: !apple, bubbles: true, cancelable: true}))
  await panel.updateComplete
  expect(panel.settings.shortcuts["editor.undo"]).toBe(`Physical:${settings.shortcuts["editor.undo"]}`)
  expect(undo.textContent).toContain("Y")
})

it("detects shortcut conflicts against the actual physical history key", async () => {
  const settings = defaultAppSettings(false)
  vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux")
  settings.keyboardLayout = "qwertz"
  const panel = await mountPanel(settings)
  const undo = panel.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Configure shortcut for Undo"]')!
  undo.click()
  await panel.updateComplete
  undo.dispatchEvent(new KeyboardEvent("keydown", {key: "z", code: "KeyY", ctrlKey: true, bubbles: true, cancelable: true}))
  await panel.updateComplete
  expect(panel.settings.shortcuts["editor.undo"]).toBe("Ctrl+Y")
  expect(panel.settings.shortcuts["editor.redo"]).toBe("Ctrl+Y")
  expect(panel.shadowRoot!.querySelector(".status")?.textContent).not.toContain("swapped")
  vi.restoreAllMocks()
})

it("localizes generated command copy without changing the shortcut command", async () => {
  const panel = await mountPanel()
  panel.tab = "Commands"
  const command = appCommands.find(command => command.id === "toolbox.edit")!
  const catalog = translationsFor("fr")!
  const messages = {
    "Open {subject} toolbox": "Ouvrir la boîte à outils « {subject} »",
    "Show the {subject} toolbox": "Afficher la boîte à outils « {subject} »",
    "Edit": "Modifier",
  }
  const previous = Object.fromEntries(Object.keys(messages).map(key => [key, catalog[key]]))
  try {
    Object.assign(catalog, messages)
    setLanguage("fr", false)
    await panel.updateComplete
    const row = Array.from(panel.shadowRoot!.querySelectorAll(".command-row"))
      .find(row => row.querySelector(".command-label")?.textContent === "Ouvrir la boîte à outils « Modifier »")!
    expect(row.querySelector(".command-description")?.textContent).toBe("Afficher la boîte à outils « Modifier »")
    expect(row.querySelector("button")?.getAttribute("aria-label")).toContain("Ouvrir la boîte à outils « Modifier »")
    expect(command.label).toBe("Open Edit toolbox")
    expect(command.action).toBe("toolbox:Edit")
  }
  finally {
    for(const [key, value] of Object.entries(previous)) {
      if(value === undefined) delete catalog[key]
      else catalog[key] = value
    }
    setLanguage("en-US", false)
  }
})
