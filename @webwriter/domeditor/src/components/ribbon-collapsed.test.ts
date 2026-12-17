// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {AppRibbon} from "./ribbon"
import {RibbonMenu} from "./ribbon-menu"
import {primaryDrawerMarkNames} from "../marks"
import {formatShortcut} from "../app-settings"
import {insertSubmenuHoverDelay} from "../insertion"

afterEach(() => document.body.replaceChildren())

async function mount() {
  const ribbon = new AppRibbon()
  ribbon.expanded = false
  document.body.append(ribbon)
  await ribbon.updateComplete
  ribbon.shadowRoot!.querySelector('ribbon-tab[label="File"]')!.dispatchEvent(new CustomEvent("ribbon-tab-select", {detail: {label: "File"}, bubbles: true}))
  await ribbon.updateComplete
  const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
  await menu.updateComplete
  expect(menu.hidden).toBe(false)
  return {ribbon, menu}
}

async function open(menu: RibbonMenu, label: string) {
  menu.shadowRoot!.querySelector<HTMLButtonElement>(`button[title="${label}"]`)!.click()
  await menu.updateComplete
  const nested = menu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
  await nested.updateComplete
  return nested
}

describe("collapsed ribbon file menu", () => {
  it.each([500, 900])("keeps fullscreen editing in the app menu at viewport height %i", async height => {
    const previousHeight = window.innerHeight
    try {
      Object.defineProperty(window, "innerHeight", {configurable: true, value: height})
      const ribbon = new AppRibbon()
      ribbon.fullscreenControls = true
      ribbon.canMark = true
      document.body.append(ribbon)
      await ribbon.updateComplete
      expect(ribbon.expanded).toBe(false)
      const brand = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!
      expect(brand.getAttribute("aria-label")).toBe("Open File menu")
      brand.click()
      await ribbon.updateComplete
      const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
      await menu.updateComplete
      expect(menu.hidden).toBe(false)
      expect(ribbon.expanded).toBe(false)
      const format = await open(menu, "Format")
      expect(format.groups.some(group => group.label === "Basic formatting")).toBe(true)
      brand.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true}))
      await ribbon.updateComplete
      expect(ribbon.menuOpen).toBe(true)
      brand.click()
      await ribbon.updateComplete
      expect(ribbon.menuOpen).toBe(false)
      expect(ribbon.expanded).toBe(false)
    }
    finally {
      Object.defineProperty(window, "innerHeight", {configurable: true, value: previousHeight})
    }
  })

  it("requests preview exit before opening File during a live session", async () => {
    const ribbon = new AppRibbon()
    ribbon.expanded = false
    ribbon.liveSessionActive = true
    ribbon.previewActive = true
    document.body.append(ribbon)
    await ribbon.updateComplete
    const requests = vi.fn()
    ribbon.addEventListener("ribbon-preview-exit", requests)
    ribbon.shadowRoot!.querySelector('ribbon-tab[label="File"]')!
      .dispatchEvent(new CustomEvent("ribbon-tab-select", {detail: {label: "File"}, bubbles: true}))
    await ribbon.updateComplete
    expect(requests).toHaveBeenCalledOnce()
    expect(requests.mock.calls[0][0].detail).toEqual({openFileMenu: true})
    expect(ribbon.menuOpen).toBe(false)
  })

  it("requests preview exit from the compact brand button before opening File", async () => {
    const previousHeight = window.innerHeight
    try {
      Object.defineProperty(window, "innerHeight", {configurable: true, value: 500})
      const ribbon = new AppRibbon()
      ribbon.expanded = false
      ribbon.liveSessionActive = true
      ribbon.previewActive = true
      document.body.append(ribbon)
      await ribbon.updateComplete
      const requests = vi.fn()
      ribbon.addEventListener("ribbon-preview-exit", requests)
      ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".brand")!.click()
      await ribbon.updateComplete
      expect(requests).toHaveBeenCalledOnce()
      expect(requests.mock.calls[0][0].detail).toEqual({openFileMenu: true})
      expect(ribbon.menuOpen).toBe(false)
    } finally {
      Object.defineProperty(window, "innerHeight", {configurable: true, value: previousHeight})
    }
  })

  it("makes File actions inaccessible during a live session and restores them afterward", async () => {
    const {ribbon, menu} = await mount()
    ribbon.liveSessionActive = true
    ribbon.previewActive = true
    await ribbon.updateComplete
    await menu.updateComplete
    expect(menu.groups).toEqual([])
    expect(menu.hidden).toBe(true)
    expect(menu.inert).toBe(true)

    const commands = vi.fn()
    const opened = vi.spyOn(window, "open").mockImplementation(() => null)
    ribbon.addEventListener("ribbon-button-click", commands)
    ribbon.menuOpen = true
    await ribbon.updateComplete
    await menu.updateComplete
    expect(menu.groups).toEqual([])
    expect(menu.hidden).toBe(true)
    expect(menu.inert).toBe(true)
    for(const label of ["About", "Settings", "New"]) {
      menu.dispatchEvent(new CustomEvent("ribbon-button-click", {
        detail: {label: label === "About" ? "about-webwriter" : label}, bubbles: true, composed: true,
      }))
    }
    expect(commands).not.toHaveBeenCalled()
    expect(opened).not.toHaveBeenCalled()
    expect(ribbon.renderRoot.querySelector("dialog[open]")).toBeNull()

    ribbon.liveSessionActive = false
    await ribbon.updateComplete
    ribbon.menuOpen = true
    await ribbon.updateComplete
    await menu.updateComplete
    expect(menu.groups).not.toEqual([])
    expect(menu.hidden).toBe(false)
    expect(menu.inert).toBe(false)
    opened.mockRestore()
  })

  it("defers closed menu content and refreshes commands when reopening", async () => {
    const ribbon = new AppRibbon()
    ribbon.expanded = false
    document.body.append(ribbon)
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("#ribbon-file-menu")!
    await menu.updateComplete
    expect(menu.groups).toEqual([])
    const renderGroups = vi.spyOn(ribbon as any, "fileMenuGroups")
    ribbon.canMark = true
    await ribbon.updateComplete
    expect(renderGroups).not.toHaveBeenCalled()
    ribbon.menuOpen = true
    await ribbon.updateComplete
    await menu.updateComplete
    expect(renderGroups).toHaveBeenCalledOnce()
    expect(menu.groups.flatMap(group => group.buttons).some(button => typeof button !== "string" && button.label === "Format")).toBe(true)
    ribbon.menuOpen = false
    await ribbon.updateComplete
    const previous = menu.groups
    ribbon.settings = {...ribbon.settings, activeCloudServiceId: "cloud"}
    await ribbon.updateComplete
    expect(menu.groups).toBe(previous)
    expect(renderGroups).toHaveBeenCalledOnce()
    ribbon.menuOpen = true
    await ribbon.updateComplete
    await menu.updateComplete
    expect(menu.groups).not.toBe(previous)
    expect(menu.groups[0].buttons.some(button => typeof button !== "string" && button.label === "Download")).toBe(true)
  })

  it("uses direct cloud save actions and restores local format submenus", async () => {
    const {ribbon, menu} = await mount()
    const commands = vi.fn()
    ribbon.addEventListener("ribbon-button-click", commands)
    ribbon.settings = {...ribbon.settings, activeCloudServiceId: "cloud"}
    ribbon.backendState = "connected"
    await ribbon.updateComplete
    await menu.updateComplete
    for(const label of ["Save", "Save as"]) {
      const button = menu.shadowRoot!.querySelector<HTMLButtonElement>(`button[title="${label}"]`)!
      expect(button.parentElement!.querySelector(".submenu-toggle")).toBeNull()
      button.click()
    }
    expect(commands.mock.calls.map(([event]) => event.detail.label)).toEqual(["Save", "Save as"])
    ribbon.settings = {...ribbon.settings, activeCloudServiceId: null}
    ribbon.menuOpen = true
    await ribbon.updateComplete
    await menu.updateComplete
    for(const label of ["Save", "Save as"]) {
      const button = menu.groups[0].buttons.find(item => typeof item !== "string" && item.label === label)
      expect(typeof button !== "string" && button?.submenu?.map(item => typeof item === "string" ? item : item.label))
        .toEqual(["HTML (.html)", "Offline HTML (.offline.html)"])
    }
  })

  it("shows a grey empty hint and updates the Open submenu with up to ten recent documents", async () => {
    const {ribbon, menu} = await mount()
    const commands = vi.fn()
    ribbon.addEventListener("ribbon-button-click", commands)
    menu.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show more Open options"]')!.click()
    await menu.updateComplete
    const hint = menu.shadowRoot!.querySelector<HTMLButtonElement>('.submenu button')!
    expect(hint.textContent?.trim()).toBe("No recently opened documents")
    expect(hint.disabled).toBe(true)
    expect(commands).not.toHaveBeenCalled()
    ribbon.recentDocuments = Array.from({length: 12}, (_, index) => ({id: `doc/${index}`, title: `Lesson ${index}`}))
    await ribbon.updateComplete
    await menu.updateComplete
    const entries = [...menu.shadowRoot!.querySelectorAll<HTMLButtonElement>('.submenu button')]
    expect(entries).toHaveLength(10)
    expect(entries.map(button => button.title)).toEqual(ribbon.recentDocuments.slice(0, 10).map(document => document.title))
    entries[0].click()
    expect(commands.mock.calls[0][0].detail.label).toBe("recent-document:doc%2F0")
    await menu.updateComplete
    expect(menu.shadowRoot!.querySelector(".submenu")).toBeNull()
  })

  it.each(["Document", "Canvas", "Slides", "Board"])("dispatches New %s from the submenu", async label => {
    const {ribbon, menu} = await mount()
    const commands = vi.fn()
    ribbon.addEventListener("ribbon-button-click", commands)
    menu.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show more New options"]')!.click()
    await menu.updateComplete
    const options = Array.from(menu.shadowRoot!.querySelectorAll<HTMLButtonElement>('.submenu button'))
    expect(options.map(button => button.textContent!.trim())).toEqual(["Document", "Canvas", "Slides", "Board"])
    options.find(button => button.title === label)!.click()
    expect(commands).toHaveBeenCalledOnce()
    expect(commands.mock.calls[0][0].detail.label).toBe(`new:${label.toLowerCase()}`)
    await menu.updateComplete
    expect(menu.shadowRoot!.querySelector(".submenu")).toBeNull()
  })

  it("can dismiss menus before they mount", () => {
    expect(() => new RibbonMenu().closeSubmenus()).not.toThrow()
  })

  it("shows editing menus only while collapsed and outside preview", async () => {
    const {ribbon, menu} = await mount()
    expect(menu.groups.flatMap(group => group.buttons).map(button => typeof button === "string" ? button : button.label))
      .toEqual(["New", "Open", "Save", "Save as", "Print", "Format", "Insert", "Packages", "Settings", "About WebWriter..."])
    const settings = menu.shadowRoot!.querySelector('button[title="Settings"]')!
    const about = menu.shadowRoot!.querySelector('button[title="About WebWriter..."]')!
    expect(settings.closest("section")).toBe(about.closest("section"))
    expect(menu.shadowRoot!.querySelector(".menu")!.lastElementChild).toBe(about.closest("section"))
    ribbon.expanded = true
    await ribbon.updateComplete
    await menu.updateComplete
    expect(menu.shadowRoot!.querySelector('[title="Format"]')).toBeNull()
    ribbon.expanded = false
    ribbon.previewActive = true
    await ribbon.updateComplete
    ribbon.menuOpen = true
    await ribbon.updateComplete
    await menu.updateComplete
    expect(menu.shadowRoot!.querySelector('[title="Insert"]')).toBeNull()
    expect(menu.shadowRoot!.querySelector('[title="Hide breadcrumb"]')).toBeNull()
  })

  it("places Print immediately after Download in the File menu", async () => {
    const {ribbon, menu} = await mount()
    ribbon.settings = {...ribbon.settings, activeCloudServiceId: "test-server"}
    await ribbon.updateComplete
    await menu.updateComplete
    const labels = menu.groups.flatMap(group => group.buttons)
      .map(button => typeof button === "string" ? button : button.label)
    expect(labels[labels.indexOf("Download") + 1]).toBe("Print")
    expect(menu.groups[0].buttons.at(-1)).toBe("Print")
    expect(labels.filter(label => label === "Print")).toHaveLength(1)
    expect(menu.groups.some(group => group.label === "Sharing")).toBe(false)
  })

  it("flattens marks into three sections and dispatches existing commands", async () => {
    const {ribbon, menu} = await mount()
    ribbon.canMark = true
    await ribbon.updateComplete
    await menu.updateComplete
    const format = await open(menu, "Format")
    expect(format.groups.map(group => group.label)).toEqual(["Font", "Basic formatting", "More formatting"])
    expect(format.shadowRoot!.querySelectorAll("section")).toHaveLength(3)
    expect(format.shadowRoot!.querySelector('ribbon-combobox[name="font-family"]')).not.toBeNull()
    expect(format.shadowRoot!.querySelector('ribbon-combobox[name="font-size"]')).not.toBeNull()
    expect(format.groups[1].buttons.map(button => typeof button === "string" ? button : button.action))
      .toEqual(primaryDrawerMarkNames.map(name => `mark:${name}`))
    const commands = vi.fn()
    ribbon.addEventListener("ribbon-button-click", commands)
    const increase = format.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="increaseFontSize"]')!
    expect(increase.title).toBe(`Increase font size (${formatShortcut(ribbon.settings.shortcuts["text.increase"])})`)
    increase.click()
    expect(commands.mock.calls[0][0].detail.label).toBe("increaseFontSize")
  })

  it("opens and focuses the font picker through Format while the ribbon stays collapsed", async () => {
    const {ribbon, menu} = await mount()
    ribbon.canMark = true
    ribbon.dismissCollapsedMenu()
    await ribbon.updateComplete
    await ribbon.openFontPicker("font-size")
    expect(ribbon.expanded).toBe(false)
    expect(menu.hidden).toBe(false)
    const format = menu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    const picker = format.shadowRoot!.querySelector('ribbon-combobox[name="font-size"]')!
    const size = picker.shadowRoot!.querySelector("font-size-combobox")!
    expect(size.shadowRoot!.querySelector("input")?.getAttribute("aria-expanded")).toBe("true")
    expect(size.shadowRoot!.activeElement).toBe(size.shadowRoot!.querySelector("input"))
  })

  it("keeps the More formatting checkboxes available in the collapsed Format menu", async () => {
    const {ribbon, menu} = await mount()
    ribbon.canMark = true
    ribbon.marks = ["sup"]
    await ribbon.updateComplete
    await menu.updateComplete
    const format = await open(menu, "Format")
    const more = await open(format, "More formatting")
    expect(more.shadowRoot!.querySelector<HTMLInputElement>('input[aria-label="Select Superscript"]')!.checked).toBe(true)
    const commands = vi.fn()
    ribbon.addEventListener("ribbon-button-click", commands)
    more.shadowRoot!.querySelector<HTMLInputElement>('input[aria-label="Select Strikethrough"]')!.click()
    expect(commands).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      detail: {label: "mark:s", keepDrawerOpen: true},
    }))
    expect(more.hidden).toBe(false)
  })

  it("enables Remove formatting in the collapsed Format menu for a nonempty selection", async () => {
    const {ribbon, menu} = await mount()
    ribbon.canMark = false
    ribbon.canRemoveMarks = true
    await ribbon.updateComplete
    await menu.updateComplete
    const format = await open(menu, "Format")
    const clear = format.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="removeMarks"]')!
    expect(clear.disabled).toBe(false)
    const commands = vi.fn()
    ribbon.addEventListener("ribbon-button-click", commands)
    clear.click()
    expect(commands.mock.calls[0][0].detail.label).toBe("removeMarks")

    const {menu: disabledMenu} = await mount()
    const disabledFormat = await open(disabledMenu, "Format")
    expect(disabledFormat.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="removeMarks"]')!.disabled).toBe(true)
  })

  it("opens insertion options recursively and closes only the innermost menu on Escape", async () => {
    const {ribbon, menu} = await mount()
    const insert = await open(menu, "Insert")
    const toggle = insert.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show more Heading options"]')!
    toggle.click()
    await insert.updateComplete
    const submenu = insert.shadowRoot!.querySelector<HTMLElement>('.submenu')!
    expect(submenu.textContent).toContain("Heading")
    submenu.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, composed: true}))
    await insert.updateComplete
    expect(insert.shadowRoot!.querySelector(".submenu")).toBeNull()
    expect(menu.shadowRoot!.querySelector(".submenu")).not.toBeNull()
    toggle.click()
    await insert.updateComplete
    const commands = vi.fn()
    ribbon.addEventListener("ribbon-button-click", commands)
    insert.shadowRoot!.querySelector<HTMLButtonElement>('.submenu button')!.click()
    expect(commands).toHaveBeenCalledOnce()
  })

  it("waits for explicit activation of top-level insertion menus before enabling submenu hover", async () => {
    const {menu} = await mount()
    const hover = (trigger: HTMLButtonElement) => trigger.closest(".item-row")!
      .dispatchEvent(new PointerEvent("pointerenter", {pointerType: "mouse"}))
    vi.useFakeTimers()
    try {
      for(const label of ["Insert", "Packages"]) {
        const trigger = menu.shadowRoot!.querySelector<HTMLButtonElement>(`button[title="${label}"]`)!
        hover(trigger)
        await vi.advanceTimersByTimeAsync(insertSubmenuHoverDelay)
        expect(trigger.getAttribute("aria-expanded")).toBe("false")
      }
      const insert = await open(menu, "Insert")
      const heading = insert.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show more Heading options"]')!
      hover(heading)
      await vi.advanceTimersByTimeAsync(insertSubmenuHoverDelay)
      expect(heading.getAttribute("aria-expanded")).toBe("true")
    }
    finally { vi.useRealTimers() }
  })
})
