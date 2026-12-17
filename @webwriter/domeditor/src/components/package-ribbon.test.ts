// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {html} from "lit"
import type {WebWriterPackage} from "../packages"
import {packageCompatibleSnippets, packageMemberAction} from "../packages"
import * as packagePreviews from "../package-preview"
import {AppRibbon} from "./ribbon"
import {RibbonButton} from "./ribbon-button"
import {RibbonMenu} from "./ribbon-menu"
import {RibbonDrawer} from "./ribbon-drawer"
import {ribbonElementInsertionAction, ribbonInsertionAction, ribbonInsertionDragType} from "./insertion-menu"
import {hasAnchorTarget} from "../anchor-positioning.test-utils"
import {insertSubmenuClickGrace, insertSubmenuHoverDelay} from "../insertion"

const packageFixture = (name = "demo"): WebWriterPackage => ({
  name: `@webwriter/${name}`,
  version: "1.0.0",
  label: name.replace(/^./, letter => letter.toUpperCase()),
  description: `The ${name} package`,
  iconUrl: "https://example.com/icon.svg",
  authors: ["Ada"],
  license: "MIT",
  keywords: ["webwriter-widget", name],
  links: {},
  scripts: [`https://example.com/${name}.js`],
  styles: [],
  members: [
    {
      id: `@webwriter/${name}@1.0.0:./widgets/webwriter-${name}`,
      packageName: `@webwriter/${name}`,
      packageVersion: "1.0.0",
      exportName: `./widgets/webwriter-${name}.*`,
      kind: "widget",
      label: `${name} Widget`,
      insertable: true,
      tagName: `webwriter-${name}`,
    },
    {
      id: `@webwriter/${name}@1.0.0:./snippets/${name}`,
      packageName: `@webwriter/${name}`,
      packageVersion: "1.0.0",
      exportName: `./snippets/${name}.html`,
      kind: "snippet",
      label: `${name} Snippet`,
      insertable: true,
      htmlUrl: `https://example.com/${name}.html`,
    },
  ],
})

afterEach(() => document.body.replaceChildren())

function dragData(target: Element) {
  const values = new Map<string, string>()
  const dataTransfer = {
    effectAllowed: "none",
    setData: vi.fn((type: string, value: string) => values.set(type, value)),
    getData: (type: string) => values.get(type) ?? "",
    setDragImage: vi.fn(),
  }
  const event = new Event("dragstart", {bubbles: true, cancelable: true, composed: true})
  Object.assign(event, {dataTransfer})
  target.dispatchEvent(event)
  return dataTransfer
}

describe("package ribbon controls", () => {
  it("adds compatible snippets to the named host package category as action-only drags", async () => {
    const ribbon = new AppRibbon()
    ribbon.interfaceLanguage = "de"
    const tasks = packageFixture("task")
    tasks.members[0].editingConfig = {compatibleSnippets: {category: {_: "Interact", de: "Interagieren"}}}
    const scale = packageFixture("scale")
    scale.manifest = {name: scale.name, version: scale.version, optionalDependencies: {[tasks.name]: "^1.0.0"}}
    scale.editingConfig = {"./snippets/scale": {
      label: {_: scale.members[1].label, de: "Bewertungsskala"}, compatibleHosts: ["@webwriter/task/widgets/webwriter-task"],
    }}
    ribbon.installedPackages = [tasks, scale]
    document.body.append(ribbon)
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Task"]')!
    await button.updateComplete
    const [variant] = packageCompatibleSnippets([tasks, scale])
    expect(button.submenu).toContainEqual(expect.objectContaining({
      label: "Interagieren", menuOnly: true, submenu: [expect.objectContaining({
        label: "Bewertungsskala", action: packageMemberAction(variant), dragHTML: undefined,
      })],
    }))
    ribbon.installedPackages = [tasks]
    await ribbon.updateComplete
    expect(button.submenu).not.toContainEqual(expect.objectContaining({label: "Interagieren"}))
  })

  it("opens the package dropdown by click and its category submenu on hover", async () => {
    const ribbon = new AppRibbon()
    const pkg = packageFixture()
    pkg.members = pkg.members.map(member => ({...member, editingConfig: {category: "Practice"}}))
    ribbon.installedPackages = [pkg]
    document.body.append(ribbon)
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await button.updateComplete
    const trigger = button.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!
    const hover = () => trigger.closest(".button-row")!.dispatchEvent(new PointerEvent("pointerenter", {pointerType: "mouse"}))
    const click = () => trigger.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true, detail: 1}))
    vi.useFakeTimers()
    try {
      hover()
      await vi.advanceTimersByTimeAsync(insertSubmenuHoverDelay)
      expect(trigger.getAttribute("aria-expanded")).toBe("false")
      click()
      await button.updateComplete
      expect(trigger.getAttribute("aria-expanded")).toBe("true")
      click()
      await button.updateComplete
      expect(trigger.getAttribute("aria-expanded")).toBe("false")

      click()
      await button.updateComplete
      const menu = button.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
      await menu.updateComplete
      const category = menu.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="package-category:Practice"]')!
      category.closest(".item-row")!.dispatchEvent(new PointerEvent("pointerenter", {pointerType: "mouse"}))
      await vi.advanceTimersByTimeAsync(insertSubmenuHoverDelay)
      expect(category.getAttribute("aria-expanded")).toBe("true")
      category.dispatchEvent(new MouseEvent("click", {bubbles: true, detail: 1}))
      await menu.updateComplete
      expect(category.getAttribute("aria-expanded")).toBe("true")
      await vi.advanceTimersByTimeAsync(insertSubmenuClickGrace)
      category.dispatchEvent(new MouseEvent("click", {bubbles: true, detail: 1}))
      await menu.updateComplete
      expect(category.getAttribute("aria-expanded")).toBe("false")
    }
    finally { vi.useRealTimers() }
  })

  it("uses the package icon on the main button and member icons in the dropdown", async () => {
    const ribbon = new AppRibbon()
    const pkg = packageFixture()
    const main = {...pkg.members[0], iconUrl: "https://example.com/demo.svg"}
    const alternate = {...main, id: "alternate", label: "Alternate Widget", tagName: "webwriter-alternate", iconUrl: "https://example.com/alternate.svg"}
    pkg.manifest = {name: pkg.name, version: pkg.version, exports: {
      "./widgets/webwriter-demo.icon.svg": "./demo.svg", "./widgets/webwriter-alternate.icon.svg": "./alternate.svg",
    }}
    pkg.members = [main, alternate, pkg.members[1]]
    ribbon.installedPackages = [pkg]
    document.body.append(ribbon)
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await button.updateComplete
    const image = button.shadowRoot!.querySelector<HTMLImageElement>(".main-button img")!
    expect(image.getAttribute("src")).toBe(pkg.iconUrl)
    expect(image.alt).toBe("")
    expect(getComputedStyle(image.parentElement!).filter).toBe("grayscale(1)")
    expect(button.submenu).toEqual([
      expect.objectContaining({label: alternate.label, iconUrl: alternate.iconUrl}),
      expect.objectContaining({iconUrl: pkg.iconUrl}),
    ])
    ribbon.shadowRoot!.querySelector("package-search")!.dispatchEvent(new CustomEvent("package-search-change", {detail: {query: "alternate"}}))
    await ribbon.updateComplete
    const searchButton = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Alternate Widget"]')!
    await searchButton.updateComplete
    const searchImage = searchButton.shadowRoot!.querySelector<HTMLImageElement>(".main-button img")!
    expect(searchImage.getAttribute("src")).toBe(pkg.iconUrl)
    expect(searchButton.submenu).toContainEqual(expect.objectContaining({label: main.label, iconUrl: main.iconUrl}))
    searchImage.dispatchEvent(new Event("error"))
    expect(searchButton.shadowRoot!.querySelector(".main-button img")).toBeNull()
  })

  it("disables installed members at the selection while keeping package management available", async () => {
    const ribbon = new AppRibbon()
    const installed = packageFixture()
    ribbon.installedPackages = [installed]
    ribbon.packages = [packageFixture("other")]
    ribbon.unavailableInsertions = new Set(["widget:webwriter-demo", packageMemberAction(installed.members[1])])
    document.body.append(ribbon)
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await button.updateComplete
    expect(button.insertionDisabled).toBe(true)
    expect(button.submenu[0]).toMatchObject({insertionDisabled: true})
    expect(ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Other"]')!.insertionDisabled).toBe(false)

    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    drawer.dispatchEvent(new CustomEvent("ribbon-drawer-state-change", {detail: {label: "Packages", open: true}}))
    await ribbon.updateComplete
    await button.updateComplete
    expect(button.shadowRoot!.querySelector<HTMLButtonElement>(".corner-trigger")!.disabled).toBe(false)
    expect(button.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!.disabled).toBe(false)
  })

  it("groups widgets and snippets at the first member of each category", async () => {
    const ribbon = new AppRibbon()
    ribbon.documentLanguage = "en"
    const pkg = packageFixture()
    const [widget, snippet] = pkg.members
    const widgetIconUrl = "https://example.com/widget.svg"
    const snippetIconUrl = "https://example.com/snippet.svg"
    pkg.manifest = {name: pkg.name, version: pkg.version, exports: {
      "./widgets/webwriter-demo.icon.svg": "./widget.svg",
    }, editingConfig: {".": {label: {_: "Demo", de: "Beispiel"}}}}
    const standalone = {...widget, id: "standalone", label: "Standalone"}
    const practiceCategory = {_: "Practice", de: "Üben"}
    const second = {...snippet, id: "second", label: "Second", iconUrl: snippetIconUrl, editingConfig: {category: "Explore"}}
    pkg.members = [
      {...second, id: "hidden", label: "Hidden", iconUrl: "https://example.com/hidden.svg", insertable: false},
      {...widget, iconUrl: widgetIconUrl, editingConfig: {category: practiceCategory}},
      standalone,
      second,
      {...snippet, iconUrl: snippetIconUrl, editingConfig: {category: practiceCategory, label: {_: snippet.label, de: "Textbaustein"}}},
    ]
    ribbon.installedPackages = [pkg]
    document.body.append(ribbon)
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await button.updateComplete
    ribbon.interfaceLanguage = "de-DE"
    await ribbon.updateComplete
    await button.updateComplete
    expect(button.label).toBe("Beispiel")
    button.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!.click()
    await button.updateComplete
    const menu = button.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    const rows = [...menu.shadowRoot!.querySelectorAll<HTMLButtonElement>("button.item[data-action]")]
    expect(rows.map(row => row.textContent?.trim())).toEqual(["Üben", "Standalone", "Explore"])
    expect(rows.map(row => row.querySelector("img")?.getAttribute("src"))).toEqual([widgetIconUrl, pkg.iconUrl, snippetIconUrl])

    const practice = rows[0]
    expect(practice.dataset.action).toBe("package-category:Practice")
    const chevron = practice.querySelector<HTMLElement>('.submenu-toggle-chevron[aria-hidden="true"]')!
    expect(chevron).not.toBeNull()
    expect(practice.closest(".item-row")!.querySelectorAll("button")).toHaveLength(1)
    const click = vi.fn()
    ribbon.addEventListener("ribbon-button-click", click)
    practice.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true}))
    await menu.updateComplete
    expect(practice.getAttribute("aria-expanded")).toBe("true")
    const leaves = [...menu.shadowRoot!.querySelectorAll<HTMLButtonElement>(".submenu button.item")]
    expect(leaves.map(leaf => leaf.getAttribute("aria-label"))).toEqual([widget.label, "Textbaustein"])
    expect(leaves.map(leaf => getComputedStyle(leaf.querySelector(".item-icon")!).filter))
      .toEqual(["grayscale(1)", "grayscale(1)"])
    expect(click).not.toHaveBeenCalled()
    leaves[0].dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowLeft", bubbles: true, cancelable: true}))
    await menu.updateComplete
    expect(practice.getAttribute("aria-expanded")).toBe("false")
    expect(menu.shadowRoot!.activeElement).toBe(practice)
    chevron.click()
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>(`.submenu [data-action="${packageMemberAction(snippet)}"]`)!.click()
    expect(click.mock.calls[0][0].detail.label).toBe(packageMemberAction(snippet))

    ribbon.shadowRoot!.querySelector("package-search")!.dispatchEvent(new CustomEvent("package-search-change", {detail: {query: "textbaustein"}}))
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector('ribbon-button[label="Textbaustein"]')).not.toBeNull()
  })

  it("shows a separate update action only for outdated packages in management mode", async () => {
    const ribbon = new AppRibbon()
    const installed = packageFixture()
    const update = {...installed, version: "2.0.0"}
    const local: WebWriterPackage = {...packageFixture("local"), developerSource: {kind: "local", path: "fixtures/local"}}
    ribbon.installedPackages = [installed, local]
    ribbon.packages = [update, {...local, version: "2.0.0", developerSource: undefined}, packageFixture("new")]
    document.body.append(ribbon)
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await button.updateComplete
    expect(button.shadowRoot!.querySelector(".package-update")).toBeNull()

    const click = vi.fn()
    ribbon.addEventListener("ribbon-button-click", click)
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    drawer.dispatchEvent(new CustomEvent("ribbon-drawer-state-change", {detail: {label: "Packages", open: true}}))
    await ribbon.updateComplete
    await button.updateComplete
    const control = button.shadowRoot!.querySelector<HTMLButtonElement>(".package-update")!
    expect(control.getAttribute("aria-label")).toBe("Update Demo to 2.0.0")
    expect(button.shadowRoot!.querySelector(".corner-trigger")).not.toBeNull()
    expect(ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Local"]')!.packageUpdate).toBeUndefined()
    expect(ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="New"]')!.packageUpdate).toBeUndefined()
    control.click()
    expect(click.mock.calls[0][0].detail).toMatchObject({label: "package-update:@webwriter/demo", keepDrawerOpen: true})

    ribbon.installedPackages = [update, local]
    await ribbon.updateComplete
    await button.updateComplete
    expect(button.shadowRoot!.querySelector(".package-update")).toBeNull()
  })

  it("marks a conversion target and calls attention to it in the drawer overflow", async () => {
    const ribbon = new AppRibbon()
    const packages = Array.from({length: 8}, (_, index) => packageFixture(`package-${index}`))
    ribbon.packages = ribbon.installedPackages = packages
    ribbon.widgetConversion = {sourceId: "element-1", targets: [{tag: "webwriter-package-7", name: "Package 7", icon: "Packages"}]}
    document.body.append(ribbon)
    await ribbon.updateComplete
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    expect(drawer.hasAttribute("conversion-overflow")).toBe(true)
    const button = drawer.querySelector<RibbonButton>('ribbon-button[label="Package-7"]')!
    expect(button.slot).toBe("more")
    await button.updateComplete
    const main = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    expect(main.hasAttribute("data-conversion")).toBe(true)
    expect(main.getAttribute("aria-label")).toBe("Convert to Package-7")
    const click = vi.fn()
    ribbon.addEventListener("ribbon-button-click", click)
    main.click()
    expect(click.mock.calls[0][0].detail.label).toBe("widget-conversion:element-1:webwriter-package-7")
    ribbon.widgetConversion = null
    await ribbon.updateComplete
    await button.updateComplete
    expect(drawer.hasAttribute("conversion-overflow")).toBe(false)
    expect(main.hasAttribute("data-conversion")).toBe(false)
  })

  it("reuses unchanged package details and names languages in the interface locale", async () => {
    const ribbon = new AppRibbon()
    const pkg = packageFixture("cached")
    pkg.keywords = ["widget-lang-en", "widget-lang-de", "widget-lang-fr", "widget-lang-it"]
    const browserLanguage = vi.spyOn(navigator, "language", "get").mockReturnValue("de-DE")
    const preferredLocales = vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE"])
    ribbon.interfaceLanguage = "en"
    ribbon.documentLanguage = "fr"
    ribbon.packages = [pkg]
    document.body.append(ribbon)
    try {
      await ribbon.updateComplete
      const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[variant="package"][label="Cached"]')!
      await button.updateComplete
      const details = button.details
      expect(details!.keywords![0]).toMatchObject({
        kind: "language", label: "English, German, French", additionalLanguages: ["Italian"],
      })
      const updates = vi.spyOn(button as unknown as {performUpdate(): void}, "performUpdate")
      ribbon.canMark = !ribbon.canMark
      await ribbon.updateComplete
      await button.updateComplete
      expect(button.details).toBe(details)
      expect(updates).not.toHaveBeenCalled()
      pkg.authors.push("Grace")
      pkg.keywords.push("widget-practical", "widget-allows-keyboard-input")
      pkg.description = "Changed metadata"
      ribbon.requestUpdate()
      await ribbon.updateComplete
      expect(button.details).not.toBe(details)
      expect(button.details!.authors).toEqual(["Ada", "Grace"])
      expect(button.details!.description).toBe("Changed metadata")
      expect(button.details!.keywords!.map(keyword => keyword.label)).toEqual([
        "Practice", "English, German, French", "Not editable", "No pointer input", "No touch input",
      ])
      ribbon.documentLanguage = "es"
      await ribbon.updateComplete
      expect(button.details!.keywords![1]).toMatchObject({label: "English, German", additionalLanguages: ["French", "Italian"]})
      preferredLocales.mockReturnValue(["de-DE", "fr"])
      ribbon.requestUpdate()
      await ribbon.updateComplete
      expect(button.details!.keywords![1].label).toBe("English, German, French")
      ribbon.interfaceLanguage = "de"
      await ribbon.updateComplete
      expect(button.details!.keywords![1]).toMatchObject({
        label: "Deutsch, Französisch", additionalLanguages: ["Englisch", "Italienisch"],
      })
    }
    finally { browserLanguage.mockRestore(); preferredLocales.mockRestore(); ribbon.remove() }
  })

  it("announces hover and focus for element and package insertions only", async () => {
    const button = new RibbonButton()
    button.variant = "insertion"
    button.label = "Paragraph"
    button.action = "Paragraph"
    document.body.append(button)
    await button.updateComplete

    const menu = new RibbonMenu()
    menu.groups = [{label: "Insertions", buttons: [
      {label: "Paragraph", action: "element:p"},
      {label: "Saved snippet", action: "user-snippet:snippet-1"},
      {label: "Bold", action: "mark:b"},
      {label: "Disc marker", action: "list-style:ul:disc"},
      {label: "Fraction", action: "insert-math:frac"},
    ]}]
    document.body.append(menu)
    await menu.updateComplete

    const events = vi.fn()
    button.addEventListener("insertion-hover-change", events)
    menu.addEventListener("insertion-hover-change", events)
    const main = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    for(const type of ["mouseenter", "mouseleave", "focus", "blur"]) main.dispatchEvent(new Event(type))
    const paragraph = menu.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="element:p"]')!
    const snippet = menu.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="user-snippet:snippet-1"]')!
    const bold = menu.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="mark:b"]')!
    const listStyle = menu.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="list-style:ul:disc"]')!
    const fraction = menu.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="insert-math:frac"]')!
    for(const type of ["mouseenter", "mouseleave", "focus", "blur"]) paragraph.dispatchEvent(new Event(type))
    paragraph.dispatchEvent(new Event("mouseenter"))
    paragraph.dispatchEvent(new Event("dragstart", {bubbles: true, cancelable: true}))
    for(const type of ["mouseenter", "mouseleave", "focus", "blur"]) snippet.dispatchEvent(new Event(type))
    for(const type of ["mouseenter", "focus"]) bold.dispatchEvent(new Event(type))
    for(const type of ["mouseenter", "focus"]) listStyle.dispatchEvent(new Event(type))
    for(const type of ["mouseenter", "focus"]) fraction.dispatchEvent(new Event(type))
    for(const type of ["mouseenter", "focus", "mouseleave", "blur"]) main.dispatchEvent(new Event(type))
    snippet.dispatchEvent(new Event("mouseenter"))
    menu.closeSubmenus()
    snippet.dispatchEvent(new Event("mouseenter"))
    menu.groups = [{label: "Changed", buttons: []}]
    await menu.updateComplete
    menu.groups = [{label: "Restored", buttons: [{label: "Paragraph", action: "element:p"}]}]
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="element:p"]')!.dispatchEvent(new Event("mouseenter"))
    menu.remove()

    expect(events.mock.calls.map(([event]) => event.detail.hovered)).toEqual([
      true, false, true, false,
      true, false, true, false,
      true, false,
      true, false,
      true, false,
      true, false,
      true, false, true, false,
      true, false,
    ])
    const taggedEvents = events.mock.calls.filter(([event]) => event.detail.tag)
    expect(taggedEvents.length).toBeGreaterThan(0)
    expect(taggedEvents.every(([event]) => event.detail.tag === "p")).toBe(true)
    expect(events.mock.calls.every(([event]) => event.detail.hovered || event.detail.tag === undefined)).toBe(true)
  })

  it("keeps wrapped package labels compact", async () => {
    for(const label of ["Map", "Algebra Term", "PhET Simulation", "Interactive Video", "Neural Network", "Branching Scenario"]) {
      const button = new RibbonButton()
      button.variant = "package"
      button.label = label
      button.setAttribute("developer-package", "")
      document.body.append(button)
      await button.updateComplete

      const text = button.shadowRoot!.querySelector(".button-label-text")!
      const labelStyle = getComputedStyle(button.shadowRoot!.querySelector(".button-label")!)
      expect(text.textContent).toBe(label)
      expect(getComputedStyle(text).whiteSpace).toBe("normal")
      expect(getComputedStyle(text).overflow).toBe("visible")
      expect(labelStyle.overflow).toBe("clip")
      expect(labelStyle.getPropertyValue("overflow-clip-margin")).toBe("0.2em")
      expect(labelStyle.lineHeight).toBe("1.1")
      expect(labelStyle.getPropertyValue("-webkit-line-clamp")).toBe("2")
    }
  })

  it("drags package, member, and saved snippet actions from expanded and collapsed ribbon items", async () => {
    expect(ribbonInsertionAction("package:@webwriter/demo")).toBe(true)
    expect(ribbonInsertionAction("package-member:@webwriter/demo:./widgets/demo")).toBe(true)
    expect(ribbonInsertionAction("user-snippet:snippet-1")).toBe(true)
    expect(ribbonInsertionAction("package:")).toBe(false)
    expect(ribbonInsertionAction("user-snippet:")).toBe(false)
    expect(ribbonInsertionAction("pin-snippet")).toBe(false)
    for(const action of ["list-style:ul:disc", "list-style:ol:decimal-leading-zero", "insert-graphic-shape:rectangle", "insert-math:frac"]) {
      expect(ribbonElementInsertionAction(action)).toBe(true)
    }
    for(const action of ["list-style:ul:decimal", "list-style:ol:disc", "insert-graphic-shape:unknown", "insert-math:unknown"]) {
      expect(ribbonElementInsertionAction(action)).toBe(false)
    }

    const expanded = new RibbonButton()
    expanded.variant = "package"
    expanded.label = "Demo"
    expanded.action = "package:@webwriter/demo"
    expanded.icon = "Package"
    expanded.iconUrl = "https://example.com/icon.svg"
    expanded.dragHTML = "<webwriter-demo></webwriter-demo>"
    document.body.append(expanded)
    await expanded.updateComplete
    const main = expanded.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    expect(main.getAttribute("draggable")).toBe("true")
    const down = new MouseEvent("mousedown", {bubbles: true, cancelable: true, composed: true})
    main.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(false)
    const packageData = dragData(main)
    expect(packageData.getData("text/html")).toBe("<webwriter-demo></webwriter-demo>")
    expect(packageData.getData(ribbonInsertionDragType)).toBe("package:@webwriter/demo")
    expect(packageData.effectAllowed).toBe("copy")
    expect(packageData.setDragImage).toHaveBeenCalledWith(main.querySelector(".button-icon"), 12, 12)
    const image = main.querySelector<HTMLImageElement>("img")!
    expect(image.getAttribute("draggable")).toBe("false")
    const iconData = dragData(image)
    expect(iconData.getData("text/html")).toBe("<webwriter-demo></webwriter-demo>")
    expect(iconData.getData(ribbonInsertionDragType)).toBe("package:@webwriter/demo")
    expect(iconData.effectAllowed).toBe("copy")
    expect(iconData.setDragImage).toHaveBeenCalledWith(main.querySelector(".button-icon"), 12, 12)

    const collapsed = new RibbonMenu()
    collapsed.groups = [{label: "Packages", buttons: [
      {label: "Demo", action: "package:@webwriter/demo", icon: "Package", iconUrl: "https://example.com/icon.svg"},
      {label: "Demo Widget", action: "package-member:@webwriter/demo:./widgets/demo", icon: "Puzzle", iconUrl: "https://example.com/widget.svg"},
      {label: "Saved snippet", action: "user-snippet:snippet-1", icon: "FileHorizontal"},
      {label: "Disc list", action: "list-style:ul:disc", icon: "ListDisc"},
      {label: "Rectangle", action: "insert-graphic-shape:rectangle", icon: "Rectangle"},
      {label: "Fraction", action: "insert-math:frac", icon: "Formula"},
      {label: "Invalid math", action: "insert-math:unknown", icon: "Formula"},
      {label: "Snippets", menuOnly: true, icon: "FileHorizontal", submenu: [
        {label: "Saved snippet", action: "user-snippet:snippet-1", icon: "FileHorizontal", iconUrl: "https://example.com/snippet.svg"},
      ]},
      {label: "Add snippet", iconAction: "pin-snippet", iconActionLabel: "Add snippet", icon: "FileHorizontal"},
    ]}]
    document.body.append(collapsed)
    await collapsed.updateComplete
    const getItem = (label: string) => collapsed.shadowRoot!.querySelector<HTMLButtonElement>(`.item[title="${label}"]`)!
    for(const [label, action] of [
      ["Demo", "package:@webwriter/demo"],
      ["Demo Widget", "package-member:@webwriter/demo:./widgets/demo"],
      ["Saved snippet", "user-snippet:snippet-1"],
      ["Disc list", "list-style:ul:disc"],
      ["Rectangle", "insert-graphic-shape:rectangle"],
      ["Fraction", "insert-math:frac"],
    ]) {
      const item = getItem(label)
      expect(item.getAttribute("draggable")).toBe("true")
      expect(dragData(item).getData(ribbonInsertionDragType)).toBe(action)
      const icon = (item.querySelector("img") ?? item.querySelector("svg"))!
      if(icon instanceof HTMLImageElement) expect(icon.getAttribute("draggable")).toBe("false")
      const iconData = dragData(icon)
      expect(iconData.getData(ribbonInsertionDragType)).toBe(action)
      expect(iconData.effectAllowed).toBe("copy")
      expect(iconData.setDragImage).toHaveBeenCalledWith(item.querySelector(".item-icon"), 12, 12)
    }
    expect(getItem("Invalid math").getAttribute("draggable")).toBe("false")
    expect(getItem("Snippets").getAttribute("draggable")).toBe("false")
    expect(collapsed.shadowRoot!.querySelector<HTMLButtonElement>('.icon-action-trigger[aria-label="Add snippet"]')!.hasAttribute("draggable")).toBe(false)
    getItem("Snippets").click()
    await collapsed.updateComplete
    const nestedSnippet = collapsed.shadowRoot!.querySelector<HTMLButtonElement>('.submenu .item[title="Saved snippet"]')!
    expect(nestedSnippet.getAttribute("draggable")).toBe("true")
    expect(dragData(nestedSnippet).getData(ribbonInsertionDragType)).toBe("user-snippet:snippet-1")
    const nestedImage = nestedSnippet.querySelector<HTMLImageElement>("img")!
    expect(nestedImage.getAttribute("draggable")).toBe("false")
    expect(dragData(nestedImage).getData(ribbonInsertionDragType)).toBe("user-snippet:snippet-1")
  })

  it("prepares HTML only for installed widget drags and saved snippets", async () => {
    const ribbon = new AppRibbon(), pkg = packageFixture()
    ribbon.packages = [pkg]
    ribbon.settings.userSnippets = [{id: "saved", label: "Saved", html: "<p><b>Saved</b></p>"}]
    document.body.append(ribbon)
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await button.updateComplete
    expect(button.dragHTML).toBeUndefined()
    ribbon.installedPackages = [pkg]
    await ribbon.updateComplete
    await button.updateComplete
    expect(button.dragHTML).toBe("<webwriter-demo></webwriter-demo>")
    expect(button.submenu[0]).toMatchObject({action: "package-member:" + pkg.members[1].id})
    expect(typeof button.submenu[0] === "string" ? undefined : button.submenu[0].dragHTML).toBeUndefined()
    const snippets = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Snippets"]')!
    await snippets.updateComplete
    expect(snippets.submenu.find(item => typeof item !== "string" && item.action === "user-snippet:saved"))
      .toMatchObject({dragHTML: "<p><b>Saved</b></p>"})
    ribbon.expanded = false
    ribbon.menuOpen = true
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
    await menu.updateComplete
    const packages = menu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    await packages.updateComplete
    expect(dragData(packages.shadowRoot!.querySelector<HTMLButtonElement>('[title="Demo"]')!).getData("text/html"))
      .toBe("<webwriter-demo></webwriter-demo>")
  })

  it("confirms inline names once, retains defaults for blank input, and lets composition finish", async () => {
    const menu = new RibbonMenu()
    menu.variant = "nested"
    menu.groups = [{label: "Snippets", buttons: [{label: "Default name", action: "user-snippet:first", editingLabel: true}]}]
    const names = vi.fn()
    menu.addEventListener("ribbon-label-change", names)
    document.body.append(menu)
    await menu.updateComplete
    const input = menu.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!
    input.value = "   "
    const composing = new KeyboardEvent("keydown", {key: "Enter", isComposing: true, cancelable: true, bubbles: true})
    input.dispatchEvent(composing)
    expect(composing.defaultPrevented).toBe(false)
    expect(names).not.toHaveBeenCalled()
    expect(menu.shadowRoot!.activeElement).toBe(input)
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", cancelable: true, bubbles: true}))
    expect(names).toHaveBeenCalledTimes(1)
    expect(names.mock.calls[0][0].detail).toEqual({action: "user-snippet:first", label: "Default name"})
    input.dispatchEvent(new FocusEvent("blur"))
    expect(names).toHaveBeenCalledTimes(1)
  })

  it.each([249, 250, 251])("limits snippet names to 250 characters on confirmation (length: %s)", async length => {
    const menu = new RibbonMenu()
    menu.variant = "nested"
    const defaultName = "Default ".repeat(40)
    menu.groups = [{label: "Snippets", buttons: [{label: defaultName, action: "user-snippet:first", editingLabel: true}]}]
    const names = vi.fn()
    menu.addEventListener("ribbon-label-change", names)
    document.body.append(menu)
    await menu.updateComplete
    const input = menu.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!
    expect(input.maxLength).toBe(250)
    expect(input.value).toBe(defaultName.slice(0, 250))
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 250])
    input.value = "x".repeat(length)
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", cancelable: true, bubbles: true}))
    expect(names.mock.calls[0][0].detail.label).toBe("x".repeat(Math.min(length, 250)))
  })

  it("preserves a typed name through updates and confirms it before editing the next snippet", async () => {
    const menu = new RibbonMenu()
    menu.variant = "nested"
    const first = {label: "First", action: "user-snippet:first", editingLabel: true}
    menu.groups = [{label: "Snippets", buttons: [first]}]
    const names = vi.fn()
    menu.addEventListener("ribbon-label-change", names)
    document.body.append(menu)
    await menu.updateComplete
    const input = menu.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!
    input.value = "First renamed"
    input.setSelectionRange(3, 5)
    menu.groups = [{label: "Snippets", buttons: [{...first}]}]
    await menu.updateComplete
    expect(input.value).toBe("First renamed")
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 5])
    expect(names).not.toHaveBeenCalled()

    menu.groups = [{label: "Snippets", buttons: [
      {label: "Second", action: "user-snippet:second", editingLabel: true},
      {...first, editingLabel: false},
    ]}]
    await menu.updateComplete
    expect(names.mock.calls[0][0].detail).toEqual({action: "user-snippet:first", label: "First renamed"})
    const next = menu.shadowRoot!.querySelector<HTMLTextAreaElement>("textarea")!
    expect(next.value).toBe("Second")
    expect([next.selectionStart, next.selectionEnd]).toEqual([0, 6])
    next.value = "Second renamed"
    menu.closeSubmenus()
    expect(names.mock.calls[1][0].detail).toEqual({action: "user-snippet:second", label: "Second renamed"})
  })

  it.each([true, false])("keeps the Snippets dropdown open through removal and the empty hint (expanded: %s)", async expanded => {
    const ribbon = new AppRibbon()
    ribbon.expanded = expanded
    ribbon.menuOpen = !expanded
    ribbon.settings.userSnippets = [
      {id: "new", label: "Newest", html: "<p>new</p>"},
      {id: "old", label: "Oldest", html: "<p>old</p>"},
    ]
    document.body.append(ribbon)
    await ribbon.updateComplete
    let snippets: RibbonButton | RibbonMenu
    if(expanded) {
      snippets = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Snippets"]')!
      await snippets.updateComplete
      snippets.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    }
    else {
      const root = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
      await root.updateComplete
      root.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
      await root.updateComplete
      snippets = root.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
      await snippets.updateComplete
      snippets.shadowRoot!.querySelector<HTMLButtonElement>('[title="Snippets"]')!.click()
    }
    ribbon.addEventListener("ribbon-button-click", event => {
      const action = (event as CustomEvent<{label: string}>).detail.label
      if(!action.startsWith("remove-user-snippet:")) return
      ribbon.settings = {...ribbon.settings, userSnippets: ribbon.settings.userSnippets.filter(item => `remove-user-snippet:${item.id}` !== action)}
    })
    for(const label of ["Newest", "Oldest"]) {
      await snippets.updateComplete
      const menu = snippets.shadowRoot!.querySelector<RibbonMenu>(expanded ? "ribbon-menu" : ".submenu ribbon-menu")!
      await menu.updateComplete
      menu.shadowRoot!.querySelector<HTMLButtonElement>(`[aria-label="Remove ${label}"]`)!.click()
      await ribbon.updateComplete
      await snippets.updateComplete
      const trigger = snippets.shadowRoot!.querySelector<HTMLButtonElement>(expanded ? ".main-button" : '[title="Snippets"]')!
      expect(trigger.getAttribute("aria-expanded")).toBe("true")
      if(!expanded) expect(ribbon.menuOpen).toBe(true)
    }
    expect(ribbon.settings.userSnippets).toEqual([])
    const emptyMenu = snippets.shadowRoot!.querySelector<RibbonMenu>(expanded ? "ribbon-menu" : ".submenu ribbon-menu")!
    await emptyMenu.updateComplete
    expect(emptyMenu.shadowRoot!.textContent).toContain("Select something and click to store it here as a snippet")
  })

  it("keeps Snippets first, saves from its icon, and lists newest snippets with removal actions", async () => {
    const ribbon = new AppRibbon()
    ribbon.settings.userSnippets = [
      {id: "new", label: "Newest", html: "<p>new</p>"},
      {id: "old", label: "Oldest", html: "<p>old</p>"},
    ]
    document.body.append(ribbon)
    await ribbon.updateComplete

    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const search = drawer.querySelector("package-search")!
    const snippets = drawer.querySelector<RibbonButton>('ribbon-button[label="Snippets"]')!
    expect(search).not.toBeNull()
    expect(drawer.children[0]).toBe(search)
    expect([...drawer.querySelectorAll("ribbon-button")][0]).toBe(snippets)
    expect(snippets.variant).toBe("package")
    expect(snippets.icon).toBe("FileHorizontal")
    expect(snippets.hoverIcon).toBe("Plus")
    expect(snippets.iconAction).toBe("pin-snippet")
    expect(snippets.iconActionLabel).toBe("Add snippet")
    expect(snippets.dropdownOnClick).toBe(true)
    expect(snippets.submenu.map(item => typeof item === "string" ? item : item.label)).toEqual(["Add snippet", "Newest", "Oldest"])
    expect(snippets.submenu.map(item => typeof item === "string" ? "" : item.action)).toEqual([
      "pin-snippet", "user-snippet:new", "user-snippet:old",
    ])
    expect(snippets.submenu.map(item => typeof item === "string" ? "" : item.removeAction)).toEqual([
      undefined, "remove-user-snippet:new", "remove-user-snippet:old",
    ])
    await snippets.updateComplete
    const main = snippets.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    const chevron = snippets.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!
    const iconAction = snippets.shadowRoot!.querySelector<HTMLButtonElement>('.icon-action-trigger[aria-label="Add snippet"]')!
    expect(iconAction.querySelector(".button-icon-default svg")).not.toBeNull()
    expect(iconAction.querySelector(".button-icon-hover svg")).not.toBeNull()
    expect(RibbonButton.styles.toString()).toContain(".button-row.has-icon-action:not([data-connected]):has(.main-button:hover, .submenu-trigger:hover")
    expect(RibbonButton.styles.toString()).toContain(".button-row.has-icon-action:not([data-connected]):has(.main-button:active, .submenu-trigger:active) .main-button")
    expect(RibbonButton.styles.toString()).not.toMatch(/\.button-row\.has-icon-action:not\(\[data-connected\]\):has\(\.main-button:active, \.submenu-trigger:active\)\s*\{[^}]*background:/)
    expect(RibbonButton.styles.toString()).toContain(':host([variant="package"][active]) .button-row:not(.has-icon-action):not([data-connected]):hover')
    expect(RibbonMenu.styles.toString()).toContain(".item-row.has-icon-action:has(> .item:hover, > .submenu-toggle:hover")
    expect(RibbonMenu.styles.toString()).toContain(".item-row.has-icon-action:has(> .item:active, > .submenu-toggle:active) > .item")
    expect(RibbonMenu.styles.toString()).not.toContain(".item-row.has-icon-action:has(> .item:active, > .submenu-toggle:active) {")
    const actions = vi.fn()
    ribbon.addEventListener("ribbon-button-click", actions)
    const hoverEvents = vi.fn()
    ribbon.addEventListener("snippet-hover-change", hoverEvents)
    iconAction.dispatchEvent(new MouseEvent("mouseenter", {bubbles: false}))
    expect(hoverEvents.mock.calls[0][0].detail).toEqual({hovered: true})
    iconAction.dispatchEvent(new MouseEvent("mouseleave", {bubbles: false}))
    expect(hoverEvents.mock.calls.at(-1)?.[0].detail).toEqual({hovered: false})
    iconAction.click()
    expect(actions.mock.calls[0][0].detail.label).toBe("pin-snippet")
    await snippets.updateComplete
    expect(main.getAttribute("aria-expanded")).toBe("true")
    iconAction.click()
    await snippets.updateComplete
    expect(main.getAttribute("aria-expanded")).toBe("true")
    expect(actions.mock.calls.filter(([event]) => event.detail.label === "pin-snippet")).toHaveLength(2)
    main.click()
    await snippets.updateComplete
    expect(main.getAttribute("aria-expanded")).toBe("false")
    chevron.click()
    await snippets.updateComplete
    expect(main.getAttribute("aria-expanded")).toBe("true")
    expect(snippets.shadowRoot!.querySelector("ribbon-menu")?.hasAttribute("hidden")).toBe(false)
    chevron.click()
    await snippets.updateComplete
    expect(main.getAttribute("aria-expanded")).toBe("false")
    main.click()
    await snippets.updateComplete
    const nested = snippets.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await nested.updateComplete
    const remove = nested.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Remove Newest"]')!
    remove.click()
    expect(actions.mock.calls.at(-1)?.[0].detail.label).toBe("remove-user-snippet:new")
  })

  it("keeps Snippets available when empty and shows the empty-state hint in its chevron dropdown", async () => {
    const ribbon = new AppRibbon()
    document.body.append(ribbon)
    await ribbon.updateComplete
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const snippets = drawer.querySelector<RibbonButton>('ribbon-button[label="Snippets"]')!
    expect(snippets).not.toBeNull()
    expect(snippets.iconAction).toBe("pin-snippet")
    expect(snippets.dropdownCompact).toBe(true)
    expect(snippets.submenu).toEqual([{label: "Add snippet", action: "pin-snippet", icon: "Plus"}])
    await snippets.updateComplete
    snippets.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!.click()
    await snippets.updateComplete
    const menu = snippets.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    expect(menu.shadowRoot!.textContent).toContain(
      "Select something and click to store it here as a snippet to use later",
    )

  })

  it.each([[true, false], [true, true], [false, false], [false, true]])(
    "shows Add snippet first and preserves the dropdown on click (expanded=%s, populated=%s)", async (expanded, populated) => {
      const ribbon = new AppRibbon()
      ribbon.expanded = expanded
      ribbon.menuOpen = !expanded
      if(populated) ribbon.settings.userSnippets = [{id: "saved", label: "Saved", html: "<p>Saved</p>"}]
      document.body.append(ribbon)
      await ribbon.updateComplete
      let controls: RibbonButton | RibbonMenu
      if(expanded) controls = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Snippets"]')!
      else {
        const root = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
        await root.updateComplete
        root.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
        await root.updateComplete
        controls = root.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
      }
      await controls.updateComplete
      const trigger = controls.shadowRoot!.querySelector<HTMLButtonElement>(expanded ? ".main-button" : '[title="Snippets"]')!
      trigger.click()
      await controls.updateComplete
      const menu = controls.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
      await menu.updateComplete
      const add = menu.shadowRoot!.querySelector<HTMLButtonElement>('[role="menuitem"]')!
      expect(add.title).toBe("Add snippet")
      expect(add.getAttribute("draggable")).toBe("false")
      const hint = menu.shadowRoot!.querySelector(".snippet-empty-hint")
      if(populated) {
        expect(hint).toBeNull()
        expect(menu.shadowRoot!.querySelector('[title="Saved"]')).not.toBeNull()
      }
      else {
        expect(hint).not.toBeNull()
        expect(add.compareDocumentPosition(hint!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      }
      const actions = vi.fn()
      ribbon.addEventListener("ribbon-button-click", actions)
      const previews = vi.fn()
      ribbon.addEventListener("snippet-hover-change", previews)
      for(const type of ["mouseenter", "mouseleave", "focus", "blur"]) add.dispatchEvent(new Event(type))
      expect(previews.mock.calls.map(([event]) => event.detail.hovered)).toEqual([true, false, true, false])
      if(populated) {
        menu.shadowRoot!.querySelector<HTMLElement>('[title="Saved"]')!.dispatchEvent(new Event("mouseenter"))
        expect(previews).toHaveBeenCalledTimes(4)
      }
      expect(actions).not.toHaveBeenCalled()
      add.click()
      await controls.updateComplete
      expect(actions).toHaveBeenCalledTimes(1)
      expect(actions.mock.calls[0][0].detail).toEqual({label: "pin-snippet", keepDrawerOpen: true})
      expect(trigger.getAttribute("aria-expanded")).toBe("true")
      if(!expanded) expect(ribbon.menuOpen).toBe(true)
    },
  )

  it("opens the expanded snippets dropdown after adding and keeps it open through an empty-to-populated update", async () => {
    const snippets = new RibbonButton()
    snippets.variant = "package"
    snippets.label = "Snippets"
    snippets.action = "snippets"
    snippets.icon = "FileHorizontal"
    snippets.iconAction = "pin-snippet"
    snippets.iconActionLabel = "Add snippet"
    snippets.hoverIcon = "Plus"
    snippets.dropdownOnClick = true
    snippets.dropdownCompact = true
    snippets.dropdown = html`<div class="snippet-empty-hint">Select something and click to store it here as a snippet to use later</div>`
    snippets.submenu = []
    document.body.append(snippets)
    await snippets.updateComplete

    snippets.addEventListener("ribbon-button-click", event => {
      if((event as CustomEvent).detail.label === "pin-snippet") {
        snippets.dropdown = null
        snippets.submenu = [{label: "New snippet", action: "user-snippet:new"}]
        snippets.requestUpdate()
      }
    })
    const iconAction = snippets.shadowRoot!.querySelector<HTMLButtonElement>('.icon-action-trigger[aria-label="Add snippet"]')!
    const actions = vi.fn()
    snippets.addEventListener("ribbon-button-click", actions)
    iconAction.click()
    await snippets.updateComplete
    let main = snippets.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    let menu = snippets.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    expect(main.getAttribute("aria-expanded")).toBe("true")
    expect(menu.shadowRoot!.querySelector('.item[title="New snippet"]')).not.toBeNull()
    iconAction.click()
    await snippets.updateComplete
    main = snippets.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    expect(main.getAttribute("aria-expanded")).toBe("true")
    expect(actions.mock.calls.filter(([event]) => event.detail.label === "pin-snippet")).toHaveLength(2)
    main.click()
    await snippets.updateComplete
    expect(main.getAttribute("aria-expanded")).toBe("false")
    snippets.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!.click()
    await snippets.updateComplete
    expect(snippets.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.getAttribute("aria-expanded")).toBe("true")
  })

  it("opens the collapsed snippets submenu from the add icon and preserves it on repeated adds", async () => {
    const menu = new RibbonMenu()
    const snippetEntry = (submenu: Array<{label: string, action: string}> = []) => ({
      label: "Snippets",
      menuOnly: true,
      iconAction: "pin-snippet",
      iconActionLabel: "Add snippet",
      icon: "FileHorizontal",
      hoverIcon: "Plus",
      submenu,
      ...(submenu.length ? {} : {submenuHeader: html`<div class="snippet-empty-hint">Select something and click to store it here as a snippet to use later</div>`}),
    })
    menu.groups = [{label: "Packages", buttons: [snippetEntry()]}]
    document.body.append(menu)
    await menu.updateComplete
    menu.addEventListener("ribbon-button-click", event => {
      if((event as CustomEvent).detail.label === "pin-snippet") {
        menu.groups = [{label: "Packages", buttons: [snippetEntry([{label: "New snippet", action: "user-snippet:new"}])]}]
        menu.requestUpdate()
      }
    })
    const actions = vi.fn()
    menu.addEventListener("ribbon-button-click", actions)
    const iconAction = menu.shadowRoot!.querySelector<HTMLButtonElement>('.icon-action-trigger[aria-label="Add snippet"]')!
    iconAction.click()
    await menu.updateComplete
    let main = menu.shadowRoot!.querySelector<HTMLButtonElement>('.item[title="Snippets"]')!
    expect(main.getAttribute("aria-expanded")).toBe("true")
    expect(menu.shadowRoot!.querySelector(".submenu")?.textContent).toContain("New snippet")
    iconAction.click()
    await menu.updateComplete
    main = menu.shadowRoot!.querySelector<HTMLButtonElement>('.item[title="Snippets"]')!
    expect(main.getAttribute("aria-expanded")).toBe("true")
    expect(actions.mock.calls.filter(([event]) => event.detail.label === "pin-snippet")).toHaveLength(2)
    main.click()
    await menu.updateComplete
    expect(main.getAttribute("aria-expanded")).toBe("false")
    menu.shadowRoot!.querySelector<HTMLButtonElement>(".item-row .submenu-toggle")!.click()
    await menu.updateComplete
    expect(menu.shadowRoot!.querySelector<HTMLButtonElement>('.item[title="Snippets"]')!.getAttribute("aria-expanded")).toBe("true")
  })

  it("keeps the actual collapsed package menu open after pinning a snippet", async () => {
    const ribbon = new AppRibbon()
    ribbon.expanded = false
    ribbon.menuOpen = true
    document.body.append(ribbon)
    await ribbon.updateComplete
    let rootMenu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await rootMenu.updateComplete
    rootMenu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
    await rootMenu.updateComplete
    let packages = rootMenu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    await packages.updateComplete
    const actions = vi.fn()
    ribbon.addEventListener("ribbon-button-click", event => {
      actions(event)
      if((event as CustomEvent).detail.label === "pin-snippet") {
        ribbon.settings.userSnippets = [{id: "saved", label: "Saved snippet", html: "<p>saved</p>"}]
        ribbon.requestUpdate()
      }
    })
    packages.shadowRoot!.querySelector<HTMLButtonElement>('.icon-action-trigger[aria-label="Add snippet"]')!.click()
    await ribbon.updateComplete
    expect(ribbon.menuOpen).toBe(true)
    rootMenu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await rootMenu.updateComplete
    packages = rootMenu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    await packages.updateComplete
    let main = packages.shadowRoot!.querySelector<HTMLButtonElement>('.item[title="Snippets"]')!
    expect(main.getAttribute("aria-expanded")).toBe("true")
    const savedSnippets = packages.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    await savedSnippets.updateComplete
    expect(savedSnippets.shadowRoot!.querySelector('.item[title="Saved snippet"]')).not.toBeNull()
    packages.shadowRoot!.querySelector<HTMLButtonElement>('.icon-action-trigger[aria-label="Add snippet"]')!.click()
    await ribbon.updateComplete
    expect(ribbon.menuOpen).toBe(true)
    expect(actions.mock.calls.filter(([event]) => (event as CustomEvent).detail.label === "pin-snippet")).toHaveLength(2)
    rootMenu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await rootMenu.updateComplete
    packages = rootMenu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    await packages.updateComplete
    main = packages.shadowRoot!.querySelector<HTMLButtonElement>('.item[title="Snippets"]')!
    expect(main.getAttribute("aria-expanded")).toBe("true")
    main.click()
    await packages.updateComplete
    expect(packages.shadowRoot!.querySelector<HTMLButtonElement>('.item[title="Snippets"]')!.getAttribute("aria-expanded")).toBe("false")
    packages.shadowRoot!.querySelector<HTMLButtonElement>(".item-row .submenu-toggle")!.click()
    await packages.updateComplete
    expect(packages.shadowRoot!.querySelector<HTMLButtonElement>('.item[title="Snippets"]')!.getAttribute("aria-expanded")).toBe("true")
  })

  it.each([true, false])("completely removes uninstalled developer entries from ribbon lists (expanded: %s)", async expanded => {
    const ribbon = new AppRibbon()
    const local = packageFixture("local")
    const git = {...packageFixture("git"), developerSource: {kind: "git" as const, repository: "https://example.test/repo.git", ref: "main", path: "", commit: "abc"}}
    const published = packageFixture("published")
    ribbon.localPackages = [local, git]
    ribbon.installedPackages = [local, git]
    ribbon.packages = [local, git, published]
    ribbon.expanded = expanded
    ribbon.menuOpen = true
    document.body.append(ribbon)
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    if(!expanded) {
      await menu.updateComplete
      menu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
    }
    const labels = async () => {
      await ribbon.updateComplete
      if(expanded) return [...ribbon.shadowRoot!.querySelectorAll<RibbonButton>('ribbon-drawer[label="Packages"] ribbon-button')].filter(button => button.label !== "Snippets").map(button => button.label)
      await menu.updateComplete
      const submenu = menu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
      await submenu.updateComplete
      return [...submenu.shadowRoot!.querySelectorAll<HTMLButtonElement>(".item:not(.remove)")].map(button => button.title).filter(label => label !== "Snippets")
    }
    expect(await labels()).toEqual(["Local", "Git", "Published"])
    ribbon.installedPackages = []
    expect(await labels()).toEqual(["Published"])
    ribbon.shadowRoot!.querySelector("package-search")!.dispatchEvent(new CustomEvent("package-search-change", {detail: {query: "local"}}))
    expect(await labels()).toEqual([])
    ribbon.shadowRoot!.querySelector("package-search")!.dispatchEvent(new CustomEvent("package-search-change", {detail: {query: ""}}))
    ribbon.installedPackages = [git]
    expect(await labels()).toEqual(["Git", "Published"])
    expect(ribbon.localPackages).toEqual([local, git])
  })

  it("places developer packages first, keeps their metadata and italicizes only their names", async () => {
    const ribbon = new AppRibbon()
    const local = {...packageFixture("local"), developerSource: {kind: "local" as const, path: "local-folder"}}
    const git = {...packageFixture("git"), developerSource: {kind: "git" as const, repository: "https://example.test/repo.git", ref: "main", path: "", commit: "abc"}}
    const installed = packageFixture("installed")
    ribbon.localPackages = [local, git]
    ribbon.installedPackages = [installed, {...local, label: "Old local"}, git]
    ribbon.packages = [packageFixture("catalog"), {...local, label: "Published local"}]
    document.body.append(ribbon)
    await ribbon.updateComplete
    const buttons = () => Array.from(ribbon.shadowRoot!.querySelectorAll<RibbonButton>('ribbon-drawer[label="Packages"] ribbon-button')).filter(button => button.label !== "Snippets")
    expect(buttons().map(button => button.label)).toEqual(["Local", "Git", "Installed", "Catalog"])
    await Promise.all(buttons().map(button => button.updateComplete))
    expect(buttons().map(button => button.hasAttribute("developer-package"))).toEqual([true, true, false, false])
    expect(getComputedStyle(buttons()[0].shadowRoot!.querySelector(".button-label-text")!).fontStyle).toBe("italic")
    expect(getComputedStyle(buttons()[2].shadowRoot!.querySelector(".button-label-text")!).fontStyle).not.toBe("italic")
    ribbon.shadowRoot!.querySelector("package-search")!.dispatchEvent(new CustomEvent("package-search-change", {detail: {query: "git"}}))
    await ribbon.updateComplete
    expect(buttons().map(button => button.label)).toEqual(["git Widget"])
  })

  it("puts developer packages first with italic labels in the collapsed package menu", async () => {
    const ribbon = new AppRibbon()
    const local = packageFixture("local")
    ribbon.localPackages = [local]
    ribbon.installedPackages = [packageFixture("installed"), local]
    ribbon.packages = [packageFixture("catalog")]
    ribbon.expanded = false
    ribbon.menuOpen = true
    document.body.append(ribbon)
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
    await menu.updateComplete
    const packages = menu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    await packages.updateComplete
    const items = Array.from(packages.shadowRoot!.querySelectorAll<HTMLButtonElement>(".item:not(.remove)")).filter(item => item.title !== "Snippets")
    expect(items.map(item => item.title)).toEqual(["Local", "Installed", "Catalog"])
    expect(getComputedStyle(items[0].querySelector(".item-label")!).fontStyle).toBe("italic")
    expect(getComputedStyle(items[1].querySelector(".item-label")!).fontStyle).not.toBe("italic")
  })

  it.each([true, false])("replaces the busy package icon with a spinner and restores it afterward (image: %s)", async image => {
    const ribbon = new AppRibbon()
    const pkg = packageFixture()
    if(!image) pkg.iconUrl = undefined
    ribbon.packages = [pkg, packageFixture("other")]
    document.body.append(ribbon)
    await ribbon.updateComplete
    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    const other = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Other"]')!

    ribbon.busyPackageNames = [pkg.name]
    await ribbon.updateComplete
    await Promise.all([button.updateComplete, other.updateComplete])
    expect(button.shadowRoot!.querySelector(".button-icon.icon-loading")).not.toBeNull()
    expect(button.shadowRoot!.querySelector(".button-icon svg")).toBeNull()
    expect(button.shadowRoot!.querySelector(".button-icon img")).toBeNull()
    expect(button.shadowRoot!.querySelector(".main-button")!.getAttribute("aria-busy")).toBe("true")
    expect(button.disabled).toBe(false)
    expect(other.shadowRoot!.querySelector(".icon-loading")).toBeNull()

    ribbon.busyPackageNames = []
    await ribbon.updateComplete
    await button.updateComplete
    expect(button.shadowRoot!.querySelector(".icon-loading")).toBeNull()
    expect(button.shadowRoot!.querySelector(".button-icon svg")).not.toBeNull()
    expect(Boolean(button.shadowRoot!.querySelector(".button-icon img"))).toBe(image)
    expect(button.shadowRoot!.querySelector(".main-button")!.hasAttribute("aria-busy")).toBe(false)
    expect(button.disabled).toBe(false)
  })

  it("requests a catalog refresh without changing the search query", async () => {
    const ribbon = new AppRibbon()
    document.body.append(ribbon)
    await ribbon.updateComplete
    const search = ribbon.shadowRoot!.querySelector("package-search")!
    search.query = "physics"
    await search.updateComplete
    const request = vi.fn()
    ribbon.addEventListener("package-catalog-request", request)
    const refresh = search.shadowRoot!.querySelector<HTMLButtonElement>(".refresh")!
    expect(refresh.title).toBe("Refresh list")
    expect(refresh.getAttribute("aria-label")).toBe("Refresh list")
    expect(refresh.querySelector(".icon-tabler-refresh")).not.toBeNull()
    refresh.click()
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0].detail).toEqual({refresh: true})
    expect(search.query).toBe("physics")

    search.loading = true
    await search.updateComplete
    expect(refresh.disabled).toBe(true)
    refresh.click()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it("keeps dependency refresh out of package controls", async () => {
    const ribbon = new AppRibbon()
    const pkg = packageFixture()
    pkg.manifest = {name: pkg.name, version: pkg.version}
    ribbon.installedPackages = [pkg]
    document.body.append(ribbon)
    await ribbon.updateComplete
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    expect(drawer.hasAttribute("expandable")).toBe(false)
    expect(drawer.textContent).not.toContain("Refresh dependencies")

    ribbon.expanded = false
    ribbon.menuOpen = true
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    expect(menu.textContent).not.toContain("Refresh dependencies")
  })

  it("replaces the search icon with a spinner while fetching packages", async () => {
    const ribbon = new AppRibbon()
    document.body.append(ribbon)
    await ribbon.updateComplete
    const search = ribbon.shadowRoot!.querySelector("package-search")!
    await search.updateComplete
    expect(search.shadowRoot!.querySelector(".icon-tabler-search")).not.toBeNull()

    ribbon.packagesLoading = true
    await ribbon.updateComplete
    await search.updateComplete
    expect(search.shadowRoot!.querySelector(".icon-tabler-search")).toBeNull()
    expect(search.shadowRoot!.querySelector(".icon.loading")).not.toBeNull()
    expect(search.shadowRoot!.querySelector("input")!.getAttribute("aria-busy")).toBe("true")

    ribbon.packagesLoading = false
    ribbon.packageError = "Catalog unavailable"
    await ribbon.updateComplete
    await search.updateComplete
    expect(search.shadowRoot!.querySelector(".loading")).toBeNull()
    expect(search.shadowRoot!.querySelector(".icon-tabler-search")).not.toBeNull()
    expect(search.shadowRoot!.querySelector("input")!.getAttribute("aria-busy")).toBe("false")
  })

  it("preserves installed package order and metadata when the catalog arrives", async () => {
    const ribbon = new AppRibbon()
    const beta = packageFixture("beta")
    const alpha = packageFixture("alpha")
    const missing = packageFixture("missing")
    ribbon.installedPackages = [beta, missing, alpha]
    ribbon.packagesLoading = true
    document.body.append(ribbon)
    await ribbon.updateComplete
    const labels = () => Array.from(
      ribbon.shadowRoot!.querySelectorAll<RibbonButton>('ribbon-drawer[label="Packages"] ribbon-button'),
      button => button.label,
    ).filter(label => label !== "Snippets")
    expect(labels()).toEqual(["Beta", "Missing", "Alpha"])

    ribbon.packages = [packageFixture("available"), {...alpha, label: "New Alpha"}, {...beta, label: "New Beta"}]
    ribbon.packagesLoading = false
    await ribbon.updateComplete
    expect(labels()).toEqual(["Beta", "Missing", "Alpha", "Available"])
  })

  it("fills the remaining space after the insertion drawers on Start", async () => {
    const ribbon = new AppRibbon()
    document.body.append(ribbon)
    await ribbon.updateComplete

    const drawerLabels = () => Array.from(
      ribbon.shadowRoot!.querySelectorAll<RibbonDrawer>(".ribbon-content > ribbon-drawer"),
      drawer => drawer.label,
    )
    const packageDrawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!

    expect(drawerLabels()).toEqual(["Formatting", "Elements", "Packages"])
    expect(getComputedStyle(packageDrawer).flexGrow).toBe("1")
    expect(getComputedStyle(packageDrawer).flexShrink).toBe("1")
    expect(packageDrawer.layoutWidths.minimum).toBe(128)
  })

  it("uses full-column horizontal package buttons, search, and member menus", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const demoPackage = packageFixture()
    ribbon.packages = [demoPackage]
    ribbon.installedPackages = [demoPackage]
    document.body.append(ribbon)
    await ribbon.updateComplete
    await ribbon.updateComplete

    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const search = drawer.querySelector("package-search")!
    const button = drawer.querySelector<RibbonButton>('ribbon-button[label="Demo"]')!
    await Promise.all([search.updateComplete, button.updateComplete])

    expect(search.shadowRoot!.querySelector(".icon-tabler-search")).not.toBeNull()
    expect(getComputedStyle(search).width).toBe("100%")
    expect(button.variant).toBe("package")
    expect(button.muted).toBe(false)
    const mainStyle = getComputedStyle(button.shadowRoot!.querySelector(".main-button")!)
    expect(mainStyle.flexDirection).toBe("row")
    expect(Number.parseFloat(mainStyle.minHeight)).toBe(0)
    expect(button.shadowRoot!.querySelector('button[aria-label="Show more Demo options"]')).not.toBeNull()

    const controls = drawer.shadowRoot!.querySelector<HTMLElement>(".controls")!
    expect(getComputedStyle(controls).gridTemplateColumns).toContain("minmax(min(8rem, 100%), 1fr)")
    expect(getComputedStyle(controls).gap).toBe("0")
    expect(getComputedStyle(controls).paddingBottom).toBe("4px")
    expect(RibbonDrawer.styles.toString()).toMatch(/::slotted\(ribbon-button\)\s*\{\s*grid-column: auto;/)
    expect(getComputedStyle(controls).gridTemplateRows).toBe("repeat(3, calc(100% / 3))")
    expect(getComputedStyle(search).height).toBe("calc(100% - 4px)")
    expect(getComputedStyle(button.shadowRoot!.querySelector(".button-row")!).height).toBe("100%")
    expect(getComputedStyle(search.shadowRoot!.querySelector(".field")!).backgroundColor).toBe("transparent")
    expect(getComputedStyle(button.shadowRoot!.querySelector(".button-label")!).fontSize).toContain("calc")
    expect(getComputedStyle(button.shadowRoot!.querySelector(".button-label-text")!).whiteSpace).toBe("normal")
    expect(RibbonButton.styles.toString()).toMatch(/\.submenu-trigger\s*\{[\s\S]*?height:\s*100%/)
    expect(RibbonButton.styles.toString()).toMatch(/\.submenu-trigger\s*\{[\s\S]*?aspect-ratio:\s*1\s*\/\s*1/)

    button.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Show more Demo options"]')!.click()
    await button.updateComplete
    const menu = button.shadowRoot!.querySelector("ribbon-menu")!
    await menu.updateComplete
    expect(menu.getAttribute("popover")).toBe("manual")
    const menuItem = menu.shadowRoot!.querySelector('button[title="demo Snippet"]')!
    expect(menuItem).not.toBeNull()
    expect(menuItem.querySelector('img[src="https://example.com/icon.svg"]')).not.toBeNull()
    expect(button.shadowRoot!.querySelector(".details")?.getAttribute("popover")).toBe("manual")
  })

  it("does not highlight installed packages outside management hover", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const installed = packageFixture("installed")
    ribbon.packages = [installed]
    ribbon.installedPackages = [installed]
    document.body.append(ribbon)
    await ribbon.updateComplete

    const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Installed"]')!
    await button.updateComplete
    const row = button.shadowRoot!.querySelector<HTMLElement>(".button-row")!
    const style = getComputedStyle(row)

    expect(button.active).toBe(true)
    expect(style.backgroundColor).toBe("transparent")
    expect(style.borderColor).toBe("transparent")
    expect(style.boxShadow).toBe("none")
  })

  it("only gives installed packages a member chevron", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const installed = packageFixture("installed")
    ribbon.packages = [installed, packageFixture("available")]
    ribbon.installedPackages = [installed]
    document.body.append(ribbon)
    await ribbon.updateComplete

    const installedButton = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Installed"]')!
    const availableButton = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Available"]')!
    await Promise.all([installedButton.updateComplete, availableButton.updateComplete])

    expect(installedButton.shadowRoot!.querySelector(".submenu-chevron")).not.toBeNull()
    expect(availableButton.shadowRoot!.querySelector(".submenu-chevron")).toBeNull()
  })

  it("opens package details with the widget icon beside the heading and grouped metadata below", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const pkg = packageFixture("details")
    pkg.authors = ["Ada", "Grace"]
    ribbon.documentLanguage = "de"
    pkg.keywords = [
      "webwriter-widget", "widget-practical", "widget-lang-de-AT", "widget-lang-gd-GB", "widget-online-use",
      "isced2011-1", "isced2011-2", "isced2011-3", "iscedf2013-05", "iscedf2013-0612",
      "historical-map", "local-history", "teacher-made", "widget-themeable", "WIDGET-ALLOWS-KEYBOARD-INPUT",
      "widget-responsive", "widget-printable",
      "widget-stateful", "widget-configurable", "widget-reactive", "widget-testable", "widget-supports-dynamic-loading",
      "widget-supports-shared-dependencies", "widget-standalone", "widget-has-content", "widget-migrates-from-1.0.0",
      "widget-convertible-to-image/png", "widget-convertible-from-.csv",
    ]
    ribbon.packages = [pkg]
    ribbon.installedPackages = [pkg]
    document.body.append(ribbon)
    await ribbon.updateComplete

    const button = ribbon.shadowRoot!.querySelector<RibbonButton>(
      'ribbon-drawer[label="Packages"] ribbon-button[label="Details"]',
    )!
    await button.updateComplete
    Object.defineProperty(button, "getBoundingClientRect", {
      value: () => ({left: 400, top: 72, right: 528, bottom: 112, width: 128, height: 40}),
      configurable: true,
    })
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
      .dispatchEvent(new FocusEvent("focus"))
    await button.updateComplete
    await Promise.resolve()

    const details = button.shadowRoot!.querySelector<HTMLElement>(".details")!
    expect(details.getAttribute("part")).toMatch(/anchor-control-/)
    const detailsStyle = getComputedStyle(details)
    expect(detailsStyle.backgroundColor).toBe("#fff")
    expect(detailsStyle.border).toBe("1px solid #a8a8a8")
    expect(hasAnchorTarget(button)).toBe(true)
    const heading = details.querySelector(".details-heading")!
    const icon = heading.querySelector(".details-heading-icon")!
    const image = icon.querySelector("img")!
    expect(image.getAttribute("src")).toBe(pkg.iconUrl)
    expect(getComputedStyle(icon).filter).toBe("grayscale(1)")
    expect(heading.querySelector("h3")?.textContent).toBe("Details")
    expect(heading.querySelector(".details-subheading")?.textContent).toBe("@webwriter/details@1.0.0")
    expect(heading.querySelector(".details-authors")?.textContent).toBe("By Ada, Grace")
    expect(heading.nextElementSibling?.className).toBe("details-description")
    image.dispatchEvent(new Event("error"))
    expect(icon.classList.contains("image-icon")).toBe(false)
    expect(icon.querySelector("img")).toBeNull()
    expect(icon.querySelector(".icon-tabler-package")).not.toBeNull()
    expect(getComputedStyle(icon).filter).toBe("grayscale(1)")
    expect(details.textContent).toContain("Primary school")
    expect(details.textContent).toContain("Secondary ed.")
    expect(details.textContent).toContain("Natural sciences")
    expect(details.textContent).not.toContain("License")
    expect(details.textContent).not.toContain("Contents")
    const badges = Array.from(details.querySelectorAll<HTMLElement>(".details-keyword"))
    expect(badges.map(badge => badge.dataset.kind)).toEqual([
      "type", "field", "field", "level", "level", "language", "online", "display", "display", "display",
      "editing", "input", "input", "custom", "custom", "custom",
    ])
    const displayBadges = badges.filter(badge => badge.dataset.kind === "display")
    expect(displayBadges.map(badge => badge.textContent?.trim())).toEqual(["Printable", "Responsive", "Themeable"])
    expect(displayBadges[2].querySelector(".icon-tabler-palette")).not.toBeNull()
    const limitations = badges.filter(badge => badge.matches('[data-kind="editing"], [data-kind="input"]'))
    expect(limitations.map(badge => badge.textContent?.trim())).toEqual(["Not editable", "No pointer input", "No touch input"])
    for(const [index, icon] of ["pencil-off", "mouse-off", "hand-click-off"].entries()) {
      expect(limitations[index].querySelector(`[aria-hidden="true"] .icon-tabler-${icon}`)).not.toBeNull()
    }
    expect(badges[5].textContent).toContain("German")
    const languageCount = badges[5].querySelector("span[title]")
    expect(languageCount?.textContent).toBe("+1")
    expect(languageCount?.getAttribute("title")).toBe("Scottish Gaelic")
    expect(badges.at(-1)?.textContent?.trim()).toBe("teacher-made")
    expect(badges.at(-1)?.querySelector("svg")).toBeNull()
    for(const icon of ["backpack", "microscope", "cpu", "help-square", "language", "wifi"]) {
      expect(details.querySelector(`.icon-tabler-${icon}`)).not.toBeNull()
    }
  })

  it("delays widget details and cancels pending tooltips while moving between packages", async () => {
    vi.useFakeTimers()
    try {
      const buttons = [new RibbonButton(), new RibbonButton()]
      for(const [index, button] of buttons.entries()) {
        button.details = {heading: `Widget ${index}`}
        document.body.append(button)
        await button.updateComplete
      }
      const [first, second] = buttons
      const rows = buttons.map(button => button.shadowRoot!.querySelector<HTMLElement>(".button-row")!)
      rows[0].dispatchEvent(new MouseEvent("mouseenter"))
      vi.advanceTimersByTime(300)
      await first.updateComplete
      expect(first.hasAttribute("details-open")).toBe(false)
      rows[0].dispatchEvent(new MouseEvent("mouseleave", {relatedTarget: second}))
      rows[1].dispatchEvent(new MouseEvent("mouseenter", {relatedTarget: first}))
      vi.advanceTimersByTime(499)
      await Promise.all(buttons.map(button => button.updateComplete))
      expect(buttons.every(button => !button.hasAttribute("details-open"))).toBe(true)
      vi.advanceTimersByTime(1)
      await second.updateComplete
      expect(first.hasAttribute("details-open")).toBe(false)
      expect(second.hasAttribute("details-open")).toBe(true)

      rows[1].dispatchEvent(new MouseEvent("mouseleave", {relatedTarget: first}))
      rows[0].dispatchEvent(new MouseEvent("mouseenter", {relatedTarget: second}))
      vi.advanceTimersByTime(120)
      await Promise.all(buttons.map(button => button.updateComplete))
      expect(buttons.every(button => !button.hasAttribute("details-open"))).toBe(true)
      vi.advanceTimersByTime(380)
      await first.updateComplete
      expect(first.hasAttribute("details-open")).toBe(true)
      expect(second.hasAttribute("details-open")).toBe(false)
    }
    finally {vi.useRealTimers()}
  })

  it("cancels pending widget details on removal and opens immediately on keyboard focus", async () => {
    vi.useFakeTimers()
    try {
      const button = new RibbonButton()
      button.details = {heading: "Widget information"}
      document.body.append(button)
      await button.updateComplete
      const row = button.shadowRoot!.querySelector<HTMLElement>(".button-row")!
      const main = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
      row.dispatchEvent(new MouseEvent("mouseenter"))
      vi.advanceTimersByTime(300)
      button.remove()
      expect(vi.getTimerCount()).toBe(0)
      document.body.append(button)
      vi.advanceTimersByTime(500)
      await button.updateComplete
      expect(button.hasAttribute("details-open")).toBe(false)

      row.dispatchEvent(new MouseEvent("mouseenter"))
      main.dispatchEvent(new FocusEvent("focus"))
      await button.updateComplete
      expect(button.hasAttribute("details-open")).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
      main.dispatchEvent(new FocusEvent("blur"))
      vi.advanceTimersByTime(500)
      await button.updateComplete
      expect(button.hasAttribute("details-open")).toBe(false)
    }
    finally {vi.useRealTimers()}
  })

  it("keeps widget details open across the trigger, popup and gap, then cleans up on exit", async () => {
    vi.useFakeTimers()
    try {
      const button = new RibbonButton()
      button.details = {heading: "Widget information"}
      document.body.append(button)
      await button.updateComplete
      const row = button.shadowRoot!.querySelector<HTMLElement>(".button-row")!
      const popup = button.shadowRoot!.querySelector<HTMLElement>(".details")!
      row.dispatchEvent(new MouseEvent("mouseenter"))
      vi.advanceTimersByTime(500)
      await button.updateComplete
      await Promise.resolve()
      const position = popup.style.cssText
      row.dispatchEvent(new MouseEvent("mouseleave", {relatedTarget: popup}))
      popup.dispatchEvent(new MouseEvent("mouseenter", {relatedTarget: row}))
      vi.advanceTimersByTime(200)
      expect(button.hasAttribute("details-open")).toBe(true)
      popup.dispatchEvent(new MouseEvent("mouseleave", {relatedTarget: row}))
      row.dispatchEvent(new MouseEvent("mouseenter", {relatedTarget: popup}))
      await button.updateComplete
      expect(popup.style.cssText).toBe(position)
      row.dispatchEvent(new MouseEvent("mouseleave"))
      vi.advanceTimersByTime(60)
      popup.dispatchEvent(new MouseEvent("mouseenter"))
      vi.advanceTimersByTime(200)
      expect(button.hasAttribute("details-open")).toBe(true)
      popup.dispatchEvent(new MouseEvent("mouseleave"))
      vi.advanceTimersByTime(120)
      await button.updateComplete
      expect(button.hasAttribute("details-open")).toBe(false)
      row.dispatchEvent(new MouseEvent("mouseenter"))
      await button.updateComplete
      row.dispatchEvent(new MouseEvent("mouseleave"))
      button.remove()
      expect(vi.getTimerCount()).toBe(0)
    }
    finally {vi.useRealTimers()}
  })

  it("loads and reuses the preview for an uninstalled catalog package", async () => {
    const ribbon = new AppRibbon()
    const pkg = packageFixture("preview")
    pkg.manifest = {name: pkg.name, version: pkg.version, exports: {
      "./preview": "./still.webp",
      "./preview/de": "./de.mp4",
      "./preview/de-CH": "./de-CH.mp4",
    }}
    ribbon.interfaceLanguage = "de-CH"
    ribbon.packages = [pkg]
    const element = document.createElement("video")
    const play = vi.spyOn(element, "play").mockResolvedValue()
    const pause = vi.spyOn(element, "pause").mockImplementation(() => {})
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    type Preview = Awaited<ReturnType<typeof packagePreviews.loadPackagePreview>>
    let resolve!: (preview: Preview) => void
    const promise = new Promise<Preview>(done => { resolve = done })
    const load = vi.spyOn(packagePreviews, "loadPackagePreview").mockReturnValueOnce(promise).mockResolvedValue(undefined)
    vi.useFakeTimers()
    try {
      document.body.append(ribbon)
      await ribbon.updateComplete
      const button = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Preview"]')!
      await button.updateComplete
      expect(ribbon.installedPackages).toEqual([])
      expect(button.active).toBe(false)
      const popup = button.shadowRoot!.querySelector(".package-details")!
      const row = button.shadowRoot!.querySelector(".button-row")!
      expect(load).not.toHaveBeenCalled()
      row.dispatchEvent(new MouseEvent("mouseenter"))
      expect(load.mock.calls[0][0]).toEqual([
        {kind: "video", url: "https://cdn.jsdelivr.net/npm/@webwriter/preview@1.0.0/de-CH.mp4"},
        {kind: "video", url: "https://cdn.jsdelivr.net/npm/@webwriter/preview@1.0.0/de.mp4"},
        {kind: "image", url: "https://cdn.jsdelivr.net/npm/@webwriter/preview@1.0.0/still.webp"},
      ])
      expect(button.hasAttribute("details-open")).toBe(false)
      expect(popup.querySelector(".details-preview")).toBeNull()
      await vi.advanceTimersByTimeAsync(500)
      const preview = popup.querySelector(".details-preview.icon-loading")
      expect(preview).not.toBeNull()
      expect(popup.classList.contains("with-preview")).toBe(true)
      expect(load).toHaveBeenCalledOnce()
      expect(play).not.toHaveBeenCalled()
      resolve({element, url: "blob:preview"})
      await vi.advanceTimersByTimeAsync(0)
      expect(popup.querySelector(".details-preview")).toBe(preview)
      expect(popup.querySelector(".details-preview.icon-loading")).toBeNull()
      expect(popup.querySelector(".details-preview video")).toBe(element)
      expect(popup.querySelector(".details-copy")?.textContent).toContain("The preview package")
      expect(play).toHaveBeenCalledOnce()

      element.currentTime = 2
      row.dispatchEvent(new MouseEvent("mouseleave"))
      await vi.advanceTimersByTimeAsync(120)
      expect(load.mock.calls[0][1].aborted).toBe(true)
      expect(pause).toHaveBeenCalledOnce()
      expect(element.currentTime).toBe(0)
      expect(revoke).not.toHaveBeenCalledWith("blob:preview")
      row.dispatchEvent(new MouseEvent("mouseenter"))
      await vi.advanceTimersByTimeAsync(500)
      expect(popup.querySelector(".details-preview video")).toBe(element)
      expect(popup.querySelector(".details-preview.icon-loading")).toBeNull()
      expect(load).toHaveBeenCalledOnce()
      expect(play).toHaveBeenCalledTimes(2)

      row.dispatchEvent(new MouseEvent("mouseleave"))
      await vi.advanceTimersByTimeAsync(120)
      pkg.manifest!.exports = {"./preview": "./unavailable.webp"}
      ribbon.requestUpdate()
      await ribbon.updateComplete
      await button.updateComplete
      row.dispatchEvent(new MouseEvent("mouseenter"))
      await vi.advanceTimersByTimeAsync(500)
      expect(load).toHaveBeenCalledTimes(2)
      expect(button.hasAttribute("details-open")).toBe(true)
      expect(popup.querySelector(".details-preview")).toBeNull()
      expect(popup.classList.contains("with-preview")).toBe(false)
    }
    finally {
      ribbon.remove()
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it("reuses a preview across button remounts and releases the oldest cached preview", async () => {
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const load = vi.spyOn(packagePreviews, "loadPackagePreview").mockImplementation(async ([candidate]) => ({
      element: document.createElement("img"), url: `blob:${candidate.url}`,
    }))
    vi.useFakeTimers()
    try {
      const openPreview = async (index: number) => {
        const button = new RibbonButton()
        button.variant = "package"
        button.details = {heading: "Cached package", previewCandidates: [{kind: "image", url: `/cached-${index}.webp`}]}
        document.body.append(button)
        await button.updateComplete
        button.shadowRoot!.querySelector(".button-row")!.dispatchEvent(new MouseEvent("mouseenter"))
        await vi.advanceTimersByTimeAsync(500)
        expect(button.shadowRoot!.querySelector(".details-preview img")).not.toBeNull()
        button.remove()
      }
      for(let index = 0; index < 5; index++) await openPreview(index)
      expect(revoke).toHaveBeenCalledWith("blob:/cached-0.webp")
      await openPreview(4)
      expect(load).toHaveBeenCalledTimes(5)
      await openPreview(0)
      expect(load).toHaveBeenCalledTimes(6)
    }
    finally {
      document.body.replaceChildren()
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it("cancels a preview when hover ends early and plays a preloaded video only when details open", async () => {
    const button = new RibbonButton()
    button.variant = "package"
    button.details = {heading: "Preview", previewCandidates: [{kind: "video", url: "/preview.mp4"}]}
    type Preview = NonNullable<Awaited<ReturnType<typeof packagePreviews.loadPackagePreview>>>
    let resolve!: (preview: Preview) => void
    const pending = new Promise<Preview>(done => { resolve = done })
    const element = document.createElement("video")
    const play = vi.spyOn(element, "play").mockResolvedValue()
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const load = vi.spyOn(packagePreviews, "loadPackagePreview").mockReturnValueOnce(pending)
      .mockResolvedValueOnce({element, url: "blob:preloaded"})
    vi.useFakeTimers()
    try {
      document.body.append(button)
      await button.updateComplete
      const row = button.shadowRoot!.querySelector(".button-row")!
      row.dispatchEvent(new MouseEvent("mouseenter"))
      row.dispatchEvent(new MouseEvent("mouseleave"))
      expect(load.mock.calls[0][1].aborted).toBe(true)
      row.dispatchEvent(new MouseEvent("mouseenter"))
      resolve({element: document.createElement("video"), url: "blob:cancelled"})
      await vi.advanceTimersByTimeAsync(100)
      expect(revoke).toHaveBeenCalledWith("blob:cancelled")
      expect(play).not.toHaveBeenCalled()
      expect(button.shadowRoot!.querySelector(".details-preview")).toBeNull()
      await vi.advanceTimersByTimeAsync(400)
      expect(button.shadowRoot!.querySelector(".details-preview video")).toBe(element)
      expect(button.shadowRoot!.querySelector(".details-preview.icon-loading")).toBeNull()
      expect(play).toHaveBeenCalledOnce()
      expect(load).toHaveBeenCalledTimes(2)
    }
    finally {
      button.remove()
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it("anchors package details with a placement fallback", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const pkg = packageFixture("right")
    ribbon.packages = [pkg]
    document.body.append(ribbon)
    await ribbon.updateComplete

    const button = ribbon.shadowRoot!.querySelector<RibbonButton>(
      'ribbon-drawer[label="Packages"] ribbon-button[label="Right"]',
    )!
    await button.updateComplete
    Object.defineProperty(button, "getBoundingClientRect", {
      value: () => ({left: 8, top: 72, right: 136, bottom: 112, width: 128, height: 40}),
      configurable: true,
    })
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
      .dispatchEvent(new FocusEvent("focus"))
    await button.updateComplete
    await Promise.resolve()

    const details = button.shadowRoot!.querySelector<HTMLElement>(".details")!
    expect(details.getAttribute("part")).toMatch(/anchor-control-/)
    expect(hasAnchorTarget(button)).toBe(true)
  })

  it("configures package details to fit narrow viewports", async () => {
    const previousWidth = window.innerWidth
    const previousHeight = window.innerHeight
    Object.defineProperty(window, "innerWidth", {value: 320, configurable: true})
    Object.defineProperty(window, "innerHeight", {value: 300, configurable: true})
    try {
      const ribbon = new AppRibbon()
      ribbon.activeMenu = "Start"
      const pkg = packageFixture("viewport")
      ribbon.packages = [pkg]
      document.body.append(ribbon)
      await ribbon.updateComplete

      const button = ribbon.shadowRoot!.querySelector<RibbonButton>(
        'ribbon-drawer[label="Packages"] ribbon-button[label="Viewport"]',
      )!
      await button.updateComplete
      Object.defineProperty(button, "getBoundingClientRect", {
        value: () => ({left: 150, top: 250, right: 178, bottom: 278, width: 28, height: 28}),
        configurable: true,
      })
      const details = button.shadowRoot!.querySelector<HTMLElement>(".details")!
      Object.defineProperty(details, "getBoundingClientRect", {
        value: () => ({left: 0, top: 0, right: 272, bottom: 100, width: 272, height: 100}),
        configurable: true,
      })
      button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
        .dispatchEvent(new FocusEvent("focus"))
      await button.updateComplete
      await Promise.resolve()
      await button.updateComplete

      expect(details.getAttribute("part")).toMatch(/anchor-control-/)
      const state = (document as any)[Symbol.for("webwriter.anchor-positioning")]
      const css = Array.from(state.sheets.values(), (entry: any) => entry.source as string).join("\n")
      expect(css).toContain("position-try-fallbacks")
      expect(css).toContain("max-width:calc(100vw - 16px)")
      expect(css).toContain("max-height:calc(100dvh - 16px)")
    }
    finally {
      Object.defineProperty(window, "innerWidth", {value: previousWidth, configurable: true})
      Object.defineProperty(window, "innerHeight", {value: previousHeight, configurable: true})
    }
  })

  it("keeps installed packages first whether the drawer is open or closed", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const available = packageFixture("available")
    const installed = packageFixture("installed")
    ribbon.packages = [available, installed, packageFixture("another")]
    ribbon.installedPackages = [installed]
    document.body.append(ribbon)
    await ribbon.updateComplete

    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const labels = () => Array.from(drawer.querySelectorAll<RibbonButton>("ribbon-button"), button => button.label).filter(label => label !== "Snippets")
    expect(labels()).toEqual(["Installed", "Available", "Another"])

    drawer.openDrawer(true)
    await drawer.updateComplete
    await ribbon.updateComplete
    expect(labels()).toEqual(["Installed", "Available", "Another"])
  })

  it("raises an open Packages drawer above the toolbox", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    ribbon.packages = [packageFixture("one"), packageFixture("two"), packageFixture("three")]
    document.body.append(ribbon)
    await ribbon.updateComplete

    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    drawer.dispatchEvent(new CustomEvent("ribbon-drawer-state-change", {
      detail: {label: "Packages", open: true}, bubbles: true, composed: true,
    }))
    await ribbon.updateComplete

    expect(ribbon.hasAttribute("package-drawer-open")).toBe(true)
    drawer.dispatchEvent(new CustomEvent("ribbon-drawer-state-change", {
      detail: {label: "Packages", open: false}, bubbles: true, composed: true,
    }))
    await ribbon.updateComplete
    expect(ribbon.hasAttribute("package-drawer-open")).toBe(true)
    drawer.dispatchEvent(new CustomEvent("ribbon-drawer-close-complete", {
      detail: {label: "Packages"}, bubbles: true, composed: true,
    }))
    await ribbon.updateComplete
    expect(ribbon.hasAttribute("package-drawer-open")).toBe(false)
    expect(getComputedStyle(ribbon).zIndex).toBe("3")
  })

  it.each([
    [110, 2], [240, 2], [255, 2], [256, 5], [383, 5], [384, 8], [462.4, 8], [512, 11],
  ])("keeps three rows at %s pixels with %s visible packages", async (width, count) => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    ribbon.packages = Array.from({length: 15}, (_, index) => packageFixture(`package-${index + 1}`))
    document.body.append(ribbon)
    await ribbon.updateComplete

    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const controls = drawer.shadowRoot!.querySelector<HTMLElement>(".controls")!
    Object.defineProperty(controls, "getBoundingClientRect", {
      value: () => ({width}),
      configurable: true,
    })
    ;(ribbon as unknown as {updatePackageCapacity(): void}).updatePackageCapacity()
    await ribbon.updateComplete

    expect(drawer.querySelectorAll('ribbon-button:not([slot="more"])')).toHaveLength(count)
    expect(drawer.querySelectorAll('ribbon-button[slot="more"]')).toHaveLength(16 - count)
    expect(getComputedStyle(controls).gridTemplateRows).toBe("repeat(3, calc(100% / 3))")
  })

  it.each([[256, 5], [384, 8], [512, 11]])("keeps snippets within the three-row package capacity at %s pixels", async (width, count) => {
    const ribbon = new AppRibbon()
    ribbon.settings.userSnippets = [{id: "saved", label: "Saved", html: "<p>Saved</p>"}]
    ribbon.packages = Array.from({length: 15}, (_, index) => packageFixture(`package-${index + 1}`))
    document.body.append(ribbon)
    await ribbon.updateComplete
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const controls = drawer.shadowRoot!.querySelector<HTMLElement>(".controls")!
    vi.spyOn(controls, "getBoundingClientRect").mockReturnValue({width} as DOMRect)
    ;(ribbon as unknown as {updatePackageCapacity(): void}).updatePackageCapacity()
    await ribbon.updateComplete
    expect(drawer.querySelectorAll('ribbon-button:not([slot="more"])')).toHaveLength(count)
    expect(drawer.querySelectorAll('ribbon-button[slot="more"]')).toHaveLength(16 - count)
  })

  it("uses the full drawer width when only one package-button column fits", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    ribbon.packages = [
      packageFixture("long-package-name"),
      packageFixture("second-package"),
      packageFixture("third-package"),
    ]
    document.body.append(ribbon)
    await ribbon.updateComplete

    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const controls = drawer.shadowRoot!.querySelector<HTMLElement>(".controls")!
    Object.defineProperty(controls, "getBoundingClientRect", {
      value: () => ({width: 240}),
      configurable: true,
    })
    ;(ribbon as unknown as {updatePackageCapacity(): void}).updatePackageCapacity()
    await ribbon.updateComplete
    await drawer.updateComplete

    expect(drawer.packageColumnCount).toBe(1)
    expect(drawer.querySelectorAll('ribbon-button:not([slot="more"])')).toHaveLength(2)
    expect(drawer.querySelectorAll('ribbon-button[slot="more"]')).toHaveLength(2)
    expect(getComputedStyle(controls).gridTemplateRows).toBe("repeat(3, calc(100% / 3))")
    expect(RibbonDrawer.styles.toString()).toMatch(/::slotted\(package-search\)\s*\{\s*grid-column: auto;/)
    expect(RibbonDrawer.styles.toString()).toMatch(/::slotted\(ribbon-button\)\s*\{\s*grid-column: auto;/)
  })

  it("opens management mode on search focus with remove and member controls for installed packages", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const alphaPackage = packageFixture("alpha")
    ribbon.packages = [alphaPackage, packageFixture("beta"), packageFixture("gamma")]
    ribbon.installedPackages = [alphaPackage]
    ;(ribbon as unknown as {packageVisibleCount: number}).packageVisibleCount = 1
    document.body.append(ribbon)
    await ribbon.updateComplete

    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const search = drawer.querySelector("package-search")!
    await search.updateComplete
    const input = search.shadowRoot!.querySelector<HTMLInputElement>("input")!
    input.focus()
    await drawer.updateComplete
    await ribbon.updateComplete

    let alpha = drawer.querySelector<RibbonButton>('ribbon-button[label="Alpha"]')!
    const beta = drawer.querySelector<RibbonButton>('ribbon-button[label="Beta"]')!
    await alpha.updateComplete
    await beta.updateComplete
    expect(drawer.hasAttribute("drawer-open")).toBe(true)
    alpha = drawer.querySelector<RibbonButton>('ribbon-button[label="Alpha"]')!
    await alpha.updateComplete
    expect(alpha.action).toBe("package:@webwriter/alpha")
    expect(alpha.cornerAction).toBe("package-toggle:@webwriter/alpha")
    expect(alpha.keepDrawerOpen).toBe(true)
    expect(alpha.shadowRoot!.querySelector(".corner-icon .icon-tabler-x")).not.toBeNull()
    expect(alpha.shadowRoot!.querySelector(".submenu-chevron")).not.toBeNull()
    expect(beta.shadowRoot!.querySelector(".corner-icon")).toBeNull()
    expect(beta.muted).toBe(true)

    input.value = "alpha"
    input.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    await ribbon.updateComplete
    alpha = drawer.querySelector<RibbonButton>('ribbon-button[label="alpha Widget"]')!
    await alpha.updateComplete

    expect(search.shadowRoot!.querySelector('button[aria-label="Clear package search"]')).not.toBeNull()
    expect(alpha.shadowRoot!.querySelector(".corner-icon .icon-tabler-x")).not.toBeNull()

    search.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Clear package search"]')!.click()
    await search.updateComplete
    await ribbon.updateComplete
    expect(search.shadowRoot!.querySelector<HTMLInputElement>("input")!.value).toBe("")
    expect(drawer.hasAttribute("drawer-open")).toBe(true)
  })

  it.each([true, false])("promotes the best matching package member and ranks the remaining choices (expanded: %s)", async expanded => {
    const ribbon = new AppRibbon()
    const pkg = packageFixture("phet-simulation")
    pkg.label = "PhET Simulation"
    pkg.members[0].label = pkg.label
    const snippets = ["Overdensity", "Liquid Density", "Density", "Dens"].map(label => {
      const exportName = `./snippets/${label.toLowerCase().replaceAll(" ", "-")}.html`
      return {...pkg.members[1], id: `${pkg.name}@${pkg.version}:${exportName}`, exportName, label, insertable: label !== "Dens"}
    })
    pkg.members.splice(1, 1, ...snippets)
    ribbon.packages = [pkg, packageFixture("other")]
    ribbon.expanded = expanded
    ribbon.menuOpen = true
    document.body.append(ribbon)
    await ribbon.updateComplete
    const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    if(!expanded) {
      await menu.updateComplete
      menu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
      await menu.updateComplete
    }
    const packages = expanded ? undefined : menu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    const search = (expanded ? drawer : menu.shadowRoot!).querySelector("package-search")!
    await search.updateComplete
    const input = search.shadowRoot!.querySelector<HTMLInputElement>("input")!
    const searchFor = async (query: string) => {
      input.value = query
      input.dispatchEvent(new Event("input", {bubbles: true}))
      await ribbon.updateComplete
      await menu.updateComplete
      await packages?.updateComplete
    }
    const controls = async (label: string) => {
      if(packages) return packages.shadowRoot!
      const button = drawer.querySelector<RibbonButton>(`ribbon-button[label="${label}"]`)!
      await button.updateComplete
      return button.shadowRoot!
    }

    await searchFor("  DeNs  ")
    const available = await controls("Density")
    const main = available.querySelector<HTMLButtonElement>('[title="Density"]')!
    const action = `package-member:${snippets[2].id}`
    expect(dragData(main).getData(ribbonInsertionDragType)).toBe(action)
    expect(available.querySelector('[aria-label="Show more Density options"]')).toBeNull()
    await searchFor("webwriter-widget")
    const fallback = await controls(pkg.label)
    expect(fallback.querySelector('[title="PhET Simulation"]')).not.toBeNull()
    const commands = vi.fn()
    ribbon.addEventListener("ribbon-button-click", commands)

    ribbon.installedPackages = [pkg]
    await searchFor("phet dens")
    const installed = await controls("Density")
    expect(installed.querySelector('[aria-label="Remove PhET Simulation"]')).not.toBeNull()
    installed.querySelector<HTMLButtonElement>('[aria-label="Show more Density options"]')!.click()
    const button = drawer?.querySelector<RibbonButton>('ribbon-button[label="Density"]')
    await button?.updateComplete
    await packages?.updateComplete
    const dropdown = installed.querySelector<RibbonMenu>("ribbon-menu")
    await dropdown?.updateComplete
    const items = (dropdown?.shadowRoot ?? installed.querySelector(".submenu")!).querySelectorAll(".item[data-action]")
    expect(Array.from(items, item => item.getAttribute("title"))).toEqual(["Liquid Density", "Overdensity", "PhET Simulation"])
    installed.querySelector<HTMLButtonElement>('[title="Density"]')!.click()
    expect(commands.mock.lastCall?.[0].detail.label).toBe(action)
    expect(pkg.members.map(member => member.label)).toEqual(["PhET Simulation", "Overdensity", "Liquid Density", "Density", "Dens"])
  })

  it("focuses package search and requests the catalog when expanding the drawer", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    ribbon.packages = [packageFixture("alpha"), packageFixture("beta"), packageFixture("gamma")]
    ;(ribbon as unknown as {packageVisibleCount: number}).packageVisibleCount = 1
    document.body.append(ribbon)
    await ribbon.updateComplete
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    await drawer.updateComplete
    const search = drawer.querySelector("package-search")!
    await search.updateComplete
    const input = search.shadowRoot!.querySelector<HTMLInputElement>("input")!
    const toggle = drawer.shadowRoot!.querySelector<HTMLButtonElement>(".drawer-toggle")!
    const requests = vi.fn()
    ribbon.addEventListener("package-catalog-request", requests)
    toggle.focus()
    toggle.click()
    await drawer.updateComplete
    await ribbon.updateComplete

    expect(drawer.hasAttribute("drawer-open")).toBe(true)
    expect(search.shadowRoot!.activeElement).toBe(input)
    expect(requests).toHaveBeenCalledTimes(1)

    toggle.focus()
    toggle.click()
    await drawer.updateComplete
    expect(drawer.hasAttribute("drawer-open")).toBe(false)
    expect(drawer.shadowRoot!.activeElement).toBe(toggle)
  })

  it("inserts from the package body and removes only from its corner control", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const alphaPackage = packageFixture("alpha")
    ribbon.packages = [alphaPackage, packageFixture("beta"), packageFixture("gamma")]
    ribbon.installedPackages = [alphaPackage]
    ;(ribbon as unknown as {packageVisibleCount: number}).packageVisibleCount = 1
    document.body.append(ribbon)
    await ribbon.updateComplete
    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    drawer.shadowRoot!.querySelector<HTMLButtonElement>(".drawer-toggle")!.click()
    await drawer.updateComplete
    await ribbon.updateComplete
    const action = vi.fn()
    ribbon.addEventListener("ribbon-button-click", action)
    const button = drawer.querySelector<RibbonButton>('ribbon-button[label="Alpha"]')!
    await button.updateComplete
    button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    await drawer.updateComplete
    const currentButton = drawer.querySelector<RibbonButton>('ribbon-button[label="Alpha"]')!
    await currentButton.updateComplete

    expect(action.mock.calls[0][0].detail).toEqual({label: "package:@webwriter/alpha", keepDrawerOpen: true})
    expect(drawer.hasAttribute("drawer-open")).toBe(true)

    const remove = currentButton.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Remove Alpha"]')!
    const chevron = currentButton.shadowRoot!.querySelector<HTMLButtonElement>('.submenu-trigger')!
    const row = getComputedStyle(remove.parentElement!)
    expect(row.display).toBe("grid")
    expect(row.gridTemplateRows).toBe("repeat(2, minmax(0, 1fr))")
    expect(getComputedStyle(remove).gridColumn).toBe("2")
    expect(getComputedStyle(chevron).gridColumn).toBe("2")
    expect(getComputedStyle(remove).gridRow).toBe("1")
    expect(getComputedStyle(chevron).gridRow).toBe("2")
    expect(currentButton.submenu.map(member => typeof member === "string" ? member : member.label)).toEqual(["alpha Snippet"])
    chevron.click()
    await currentButton.updateComplete
    expect(chevron.getAttribute("aria-expanded")).toBe("true")

    remove.click()
    expect(action.mock.calls.at(-1)?.[0].detail).toEqual({label: "package-toggle:@webwriter/alpha", keepDrawerOpen: true})
  })

  it("keeps the remove control in the same position without a member chevron", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const pkg = packageFixture("single")
    pkg.members = pkg.members.slice(0, 1)
    ribbon.packages = [pkg]
    ribbon.installedPackages = [pkg]
    document.body.append(ribbon)
    await ribbon.updateComplete

    const drawer = ribbon.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[label="Packages"]')!
    drawer.openDrawer(true)
    await ribbon.updateComplete
    const button = drawer.querySelector<RibbonButton>('ribbon-button[label="Single"]')!
    await button.updateComplete

    const remove = button.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Remove Single"]')!
    expect(getComputedStyle(remove).gridRow).toBe("1")
    expect(getComputedStyle(remove.parentElement!).gridTemplateColumns).toBe("minmax(0, 1fr) 1.2rem")
    expect(button.shadowRoot!.querySelector(".submenu-trigger")).toBeNull()
  })
})


it("keeps loading packages clickable in the collapsed menu without offering member insertion", async () => {
  const ribbon = new AppRibbon()
  const pkg = packageFixture()
  ribbon.packages = [pkg]
  ribbon.busyPackageNames = [pkg.name]
  ribbon.expanded = false
  ribbon.menuOpen = true
  document.body.append(ribbon)
  await ribbon.updateComplete
  const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
  await menu.updateComplete
  menu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
  await menu.updateComplete
  const packages = menu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
  await packages.updateComplete
  const button = packages.shadowRoot!.querySelector<HTMLButtonElement>('[title="Demo"]')!
  expect(button.disabled).toBe(false)
  expect(packages.shadowRoot!.querySelector('[aria-label="Show more Demo options"]')).toBeNull()
  const commands = vi.fn()
  ribbon.addEventListener("ribbon-button-click", commands)
  button.click()
  expect(commands.mock.calls[0][0].detail.label).toBe("package:@webwriter/demo")
})

it("keeps package search, refresh, removal and member insertion available in the collapsed menu", async () => {
  const ribbon = new AppRibbon()
  const pkg = packageFixture()
  ribbon.packages = [pkg, packageFixture("other")]
  ribbon.installedPackages = [pkg]
  ribbon.expanded = false
  ribbon.menuOpen = true
  document.body.append(ribbon)
  await ribbon.updateComplete
  const menu = ribbon.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
  await menu.updateComplete
  const requests = vi.fn()
  ribbon.addEventListener("package-catalog-request", requests)
  menu.shadowRoot!.querySelector<HTMLButtonElement>('[title="Packages"]')!.click()
  expect(requests).toHaveBeenCalledTimes(1)
  requests.mockClear()
  await menu.updateComplete
  const packages = menu.shadowRoot!.querySelector<RibbonMenu>(".submenu ribbon-menu")!
  await packages.updateComplete
  const remove = packages.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Remove Demo"]')!
  const chevron = packages.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show more Demo options"]')!
  expect(getComputedStyle(remove.parentElement!).gridTemplateRows).toBe("repeat(2, minmax(0, 1fr))")
  expect(getComputedStyle(remove).gridArea).toBe("1 / 2")
  expect(getComputedStyle(chevron).gridArea).toBe("2 / 2")
  expect(packages.shadowRoot!.querySelector('[aria-label="Remove Other"]')).toBeNull()
  const search = menu.shadowRoot!.querySelector("package-search")!
  await search.updateComplete
  const input = search.shadowRoot!.querySelector<HTMLInputElement>("input")!
  input.value = "demo"
  input.dispatchEvent(new Event("input", {bubbles: true}))
  await ribbon.updateComplete
  await menu.updateComplete
  await packages.updateComplete
  expect(packages.shadowRoot!.querySelector('[title="Other"]')).toBeNull()
  await search.updateComplete
  search.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Refresh list"]')!.click()
  expect(requests.mock.calls[0][0].detail).toEqual({refresh: true})
  expect(search.query).toBe("demo")
  packages.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Show more demo Widget options"]')!.click()
  await packages.updateComplete
  expect(packages.shadowRoot!.querySelector(".submenu")?.textContent).toContain("demo Snippet")
  const commands = vi.fn()
  ribbon.addEventListener("ribbon-button-click", commands)
  remove.click()
  expect(commands.mock.calls[0][0].detail.label).toBe("package-toggle:@webwriter/demo")
})
