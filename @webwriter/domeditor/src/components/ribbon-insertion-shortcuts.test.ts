// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {APP_SETTINGS_STORAGE_KEY, appCommands, defaultAppSettings, effectiveShortcutLayout, formatShortcut, loadAppSettings, persistAppSettings} from "../app-settings"
import {AppRibbon} from "./ribbon"
import {SettingsPanel} from "./settings-panel"
import type {RibbonButton} from "./ribbon-button"
import {RibbonMenu} from "./ribbon-menu"
import {insertionMenuGroups} from "./ribbon-menu-config"
import {elementDragType, ribbonInsertionDragType} from "./insertion-menu"

const insertionShortcuts = [
  ["List", "list", "1"],
  ["Table", "table", "2"],
  ["Graphic", "graphic", "3"],
  ["Website", "website", "4"],
  ["Heading", "heading", "5"],
  ["Details", "details", "6"],
  ["Image", "image", "7"],
  ["Audio", "audio", "8"],
  ["Video", "video", "9"],
  ["Formula", "formula", "9"],
] as const

afterEach(() => {
  document.body.replaceChildren()
  localStorage.removeItem(APP_SETTINGS_STORAGE_KEY)
})

function saveLegacySettings() {
  const settings = defaultAppSettings()
  for(const [, id] of insertionShortcuts) settings.shortcuts[`insert.${id}`] = ""
  localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
  return settings
}

async function mountRibbon(settings = defaultAppSettings(false)) {
  const ribbon = new AppRibbon()
  ribbon.activeMenu = "Start"
  ribbon.settings = settings
  document.body.append(ribbon)
  await ribbon.updateComplete
  const buttons = Array.from(ribbon.shadowRoot!.querySelectorAll<RibbonButton>(
    'ribbon-drawer[label="Elements"] ribbon-button',
  ))
  await Promise.all(buttons.map(button => button.updateComplete))
  return ribbon
}

describe("insertion ribbon shortcuts", () => {
  it("disables a ribbon insertion and leaves the alternate heading choice reachable", async () => {
    const ribbon = await mountRibbon()
    const heading = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Heading"]')!
    ribbon.unavailableInsertions = new Set(["element:h1", "element:h3"])
    await ribbon.updateComplete
    await heading.updateComplete
    const main = heading.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    const command = vi.fn()
    ribbon.addEventListener("ribbon-button-click", command)
    expect(main.getAttribute("aria-disabled")).toBe("true")
    expect(main.getAttribute("draggable")).toBe("false")
    main.click()
    expect(command).not.toHaveBeenCalled()

    heading.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!.click()
    await heading.updateComplete
    const menu = heading.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    const item = (tag: string) => menu.shadowRoot!.querySelector<HTMLButtonElement>(`button[data-action="element:${tag}"]`)!
    expect(item("h3").getAttribute("aria-disabled")).toBe("true")
    item("h3").click()
    expect(command).not.toHaveBeenCalled()
    item("h2").click()
    expect(command.mock.calls[0][0].detail.label).toBe("element:h2")

    ribbon.unavailableInsertions = new Set()
    await ribbon.updateComplete
    await heading.updateComplete
    expect(main.hasAttribute("aria-disabled")).toBe(false)
    expect(main.getAttribute("draggable")).toBe("true")
  })

  it("offers Heading 1 before the other heading levels and dispatches its insertion command", async () => {
    const ribbon = await mountRibbon()
    const command = vi.fn()
    ribbon.addEventListener("ribbon-button-click", command)
    const heading = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Heading"]')!
    heading.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!.click()
    await heading.updateComplete
    const menu = heading.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    const items = Array.from(menu.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item"))
    expect(items.map(item => item.textContent?.trim()).slice(0, 6))
      .toEqual(["Heading 1", "Heading 2", "Heading 3", "Heading 4", "Heading 5", "Heading 6"])
    items[0].click()
    expect(command).toHaveBeenCalledOnce()
    expect(command.mock.calls[0][0].detail.label).toBe("element:h1")
    await heading.updateComplete
    expect(menu.hidden).toBe(true)
  })

  it("drags ribbon elements and dropdown entries with their icon and tag", async () => {
    const ribbon = await mountRibbon()
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Elements"] ribbon-button[label="Paragraph"]')!
    expect(button.action).toBe("element:p")
    const main = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    const image = vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
    const drag = (target: Element) => {
      const data = new DataTransfer()
      const event = new Event("dragstart", {bubbles: true, cancelable: true, composed: true})
      Object.assign(event, {dataTransfer: data})
      target.dispatchEvent(event)
      return data
    }
    expect(main.getAttribute("draggable")).toBe("true")
    const down = new MouseEvent("mousedown", {bubbles: true, cancelable: true, composed: true})
    main.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(false)
    const paragraphData = drag(main)
    expect(Array.from(paragraphData.types)).toEqual([ribbonInsertionDragType, `${elementDragType}-p`])
    expect(paragraphData.getData(ribbonInsertionDragType)).toBe("element:p")
    expect(image.mock.calls.at(-1)?.[0]).toBe(main.querySelector(".button-icon"))
    const paragraphIconData = drag(main.querySelector(".button-icon svg path")!)
    expect(Array.from(paragraphIconData.types)).toEqual([ribbonInsertionDragType, `${elementDragType}-p`])
    expect(paragraphIconData.getData(ribbonInsertionDragType)).toBe("element:p")
    expect(paragraphIconData.effectAllowed).toBe("copy")
    const headingButton = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Elements"] ribbon-button[label="Heading"]')!
    const headingMain = headingButton.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    expect(headingMain.getAttribute("draggable")).toBe("true")
    expect(drag(headingMain).getData(ribbonInsertionDragType)).toBe("element:h1")
    const formulaButton = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Formula"]')!
    await formulaButton.updateComplete
    const formulaMain = formulaButton.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    expect(formulaMain.getAttribute("draggable")).toBe("true")
    expect(drag(formulaMain).getData(ribbonInsertionDragType)).toBe("element:math")

    const menu = new RibbonMenu()
    menu.groups = insertionMenuGroups
    document.body.append(menu)
    await menu.updateComplete
    const headingToggle = menu.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Show more Heading options"]')!
    const headingItem = headingToggle.previousElementSibling as HTMLButtonElement
    expect(headingItem.getAttribute("draggable")).toBe("true")
    expect(drag(headingItem).getData(ribbonInsertionDragType)).toBe("element:h1")
    headingToggle.click()
    await menu.updateComplete
    const heading2 = Array.from(menu.shadowRoot!.querySelectorAll<HTMLButtonElement>(".submenu button.item"))
      .find(item => item.textContent?.trim() === "Heading 2")!
    expect(heading2.getAttribute("draggable")).toBe("true")
    expect(drag(heading2).getData(ribbonInsertionDragType)).toBe("element:h2")
    const headingIconData = drag(heading2.querySelector(".item-icon svg path")!)
    expect(Array.from(headingIconData.types)).toEqual([ribbonInsertionDragType, `${elementDragType}-h2`])
    expect(headingIconData.getData(ribbonInsertionDragType)).toBe("element:h2")
    expect(image.mock.calls.at(-1)?.[0]).toBe(heading2.querySelector(".item-icon"))
  })

  it.each([["Text", "p"], ["Media", "picture"]])("drags the compact %s control as its representative element", async (label, tag) => {
    const ribbon = await mountRibbon()
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>(`ribbon-drawer[label="Elements"] ribbon-button[slot="compact"][label="${label}"]`)!
    await button.updateComplete
    const main = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    expect(main.getAttribute("draggable")).toBe("true")
    const data = new DataTransfer()
    vi.spyOn(data, "setDragImage").mockImplementation(() => {})
    const event = new Event("dragstart", {bubbles: true, cancelable: true, composed: true})
    Object.assign(event, {dataTransfer: data})
    main.dispatchEvent(event)
    expect(Array.from(data.types)).toEqual([ribbonInsertionDragType, `${elementDragType}-${tag}`])
    expect(data.getData(ribbonInsertionDragType)).toBe(`element:${tag}`)
    expect(data.effectAllowed).toBe("copy")
  })

  it("upgrades saved empty defaults in both tooltips and configurable shortcuts", async () => {
    saveLegacySettings()
    const settings = loadAppSettings()
    const ribbon = await mountRibbon(settings)
    const panel = new SettingsPanel()
    panel.settings = settings
    document.body.append(panel)
    await panel.updateComplete

    for(const [label, id] of insertionShortcuts) {
      const shortcut = defaultAppSettings().shortcuts[`insert.${id}`]
      expect(settings.shortcuts[`insert.${id}`]).toBe(shortcut)
      const button = ribbon.shadowRoot!.querySelector<RibbonButton>(`ribbon-button[label="${label}"]`)!
      expect(button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.title)
        .toBe(`${label} (${formatShortcut(shortcut)})`)
      expect(panel.shadowRoot!.querySelector(`button[aria-label="Configure shortcut for ${label}"] kbd`)).not.toBeNull()
    }
    expect(loadAppSettings()).toEqual(settings)
  })

  it("preserves custom assignments and avoids assigning an occupied shortcut during migration", () => {
    const settings = saveLegacySettings()
    settings.shortcuts["insert.heading"] = "Alt+H"
    settings.shortcuts["document.save"] = defaultAppSettings().shortcuts["insert.image"]
    localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
    const loaded = loadAppSettings()
    expect(loaded.shortcuts["insert.heading"]).toBe("Alt+H")
    expect(loaded.shortcuts["document.save"]).toBe(settings.shortcuts["document.save"])
    expect(loaded.shortcuts["insert.image"]).toBe("")
    expect(loaded.shortcuts["insert.formula"]).toBe(defaultAppSettings().shortcuts["insert.formula"])
  })

  it("keeps shortcuts disabled after migration across reloads", () => {
    saveLegacySettings()
    const settings = loadAppSettings()
    settings.shortcuts["insert.heading"] = ""
    persistAppSettings(settings)
    expect(loadAppSettings().shortcuts["insert.heading"]).toBe("")
    expect(loadAppSettings().shortcuts["insert.heading"]).toBe("")
  })

  it.each([true, false])("uses the numbered %s-platform defaults", async applePlatform => {
    const settings = defaultAppSettings(applePlatform)
    const commandById = new Map(appCommands.map(command => [command.id, command]))
    const ribbon = await mountRibbon(settings)
    const elements = ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Elements"]')!

    for(const [label, id, key] of insertionShortcuts) {
      const command = commandById.get(`insert.${id}`)!
      const expectedShortcut = id === "formula" ? `Alt+Shift+${key}` : `${applePlatform ? "Meta" : "Ctrl"}+${key}`
      expect(command.defaultShortcut?.(applePlatform)).toBe(expectedShortcut)
      expect(settings.shortcuts[command.id]).toBe(expectedShortcut)
      const button = ribbon.shadowRoot!.querySelector<RibbonButton>(`ribbon-button[label="${label}"]`)!
      const main = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
      expect(main.title).toBe(`${label} (${formatShortcut(settings.shortcuts[command.id])})`)
    }

    expect(elements.querySelector<RibbonButton>('ribbon-button[label="Paragraph"]')
      ?.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.title).toBe(`Paragraph (${formatShortcut(settings.shortcuts["insert.paragraph"])})`)
    expect(elements.querySelector('ribbon-button[label="Section"]')).toBeNull()
    expect(settings.shortcuts["insert.paragraph"]).toBe("Alt+Shift+Enter")
    expect(settings.shortcuts["insert.formula"]).not.toMatch(/^(Ctrl|Meta)\+0$/)
    expect(settings.shortcuts).not.toHaveProperty("insert.section")
    expect(elements.querySelector('ribbon-button[label="Layouts"]')).toBeNull()
  })

  it("uses changed configured shortcuts in insertion tooltips", async () => {
    const settings = defaultAppSettings(false)
    settings.shortcuts["insert.heading"] = "Alt+Shift+H"
    settings.shortcuts["insert.image"] = "Ctrl+Alt+I"
    const ribbon = await mountRibbon(settings)
    const elements = ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Elements"]')!

    for(const [label, id] of [["Heading", "heading"], ["Image", "image"]] as const) {
      const button = ribbon.shadowRoot!.querySelector<RibbonButton>(`ribbon-button[label="${label}"]`)!
      const main = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
      expect(main.title).toBe(`${label} (${formatShortcut(settings.shortcuts[`insert.${id}`])})`)
    }
  })
})


it("shows configured layout-aware shortcuts in top action tooltips", async () => {
  const settings = defaultAppSettings()
  settings.keyboardLayout = "qwertz"
  settings.shortcuts = {...settings.shortcuts, "editor.undo": "Alt+Y", "editor.redo": "Alt+Z",
    "document.save": "Ctrl+Y", "editor.preview": "Alt+Shift+Y"}
  const ribbon = await mountRibbon(settings)
  const root = ribbon.shadowRoot!
  const save = root.querySelector<RibbonButton>(".file-save-action")!
  await save.updateComplete
  const title = (label: string, shortcut: string) => `${label} (${formatShortcut(shortcut, undefined, effectiveShortcutLayout("qwertz"))})`
  expect(root.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!.title).toBe(title("Undo", "Alt+Y"))
  expect(root.querySelector<HTMLButtonElement>('[aria-label="Redo"]')!.title).toBe(title("Redo", "Alt+Z"))
  expect(save.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.title).toBe(title("Save", "Ctrl+Y"))
  expect(root.querySelector<HTMLButtonElement>(".preview-button")!.title).toBe(title("Preview", "Alt+Shift+Y"))

  ribbon.previewActive = true
  await ribbon.updateComplete
  expect(root.querySelector<HTMLButtonElement>(".preview-button")!.title).toBe(title("Exit preview", "Alt+Shift+Y"))

  ribbon.previewActive = false
  ribbon.settings = {...settings, shortcuts: {...settings.shortcuts, "editor.undo": "", "document.save": "", "editor.preview": ""}}
  await ribbon.updateComplete
  await save.updateComplete
  expect(root.querySelector<HTMLButtonElement>('[aria-label="Undo"]')!.title).toBe("Undo")
  expect(save.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.title).toBe("Save")
  expect(root.querySelector<HTMLButtonElement>(".preview-button")!.title).toBe("Preview")
})
