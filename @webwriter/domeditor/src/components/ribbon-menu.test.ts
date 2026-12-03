// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {loadInterfaceTranslations, setLanguage} from "../site-language"
import {RibbonMenu} from "./ribbon-menu"
import {insertMathStructureButtons} from "./ribbon-menu-config"
import {graphicShapeOptions} from "../graphic"
import {insertSubmenuClickGrace, insertSubmenuHoverDelay} from "../insertion"

const opened = new Set<HTMLElement>()
const showPopover = vi.fn(function(this: HTMLElement) {opened.add(this)})
const hidePopover = vi.fn(function(this: HTMLElement) {opened.delete(this)})
const originalShow = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover")
const originalHide = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "hidePopover")

beforeEach(() => {
  Object.defineProperties(HTMLElement.prototype, {
    showPopover: {value: showPopover, configurable: true},
    hidePopover: {value: hidePopover, configurable: true},
  })
})
afterEach(() => {
  document.body.replaceChildren()
  setLanguage("en-US", false)
  if(originalShow) Object.defineProperty(HTMLElement.prototype, "showPopover", originalShow)
  else delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover
  if(originalHide) Object.defineProperty(HTMLElement.prototype, "hidePopover", originalHide)
  else delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover
  opened.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mount() {
  const menu = new RibbonMenu()
  menu.groups = [{label: "Elements", buttons: [{label: "List", submenu: [
    {label: "Enumeration", submenu: [{label: "Decimal", action: "list-style:ol:decimal"}]},
    {label: "Disc", action: "list-style:ul:disc"},
  ]}]}]
  document.body.append(menu)
  await menu.updateComplete
  return menu
}

async function open(menu: RibbonMenu, label: string) {
  menu.shadowRoot!.querySelector<HTMLButtonElement>(`[aria-label="Show more ${label} options"]`)!.click()
  await menu.updateComplete
  await Promise.resolve()
  return menu.shadowRoot!.querySelector<HTMLElement>(".submenu")!
}

describe("nested ribbon menus", () => {
  it("translates named commands in top-level and nested menus without changing their actions", async () => {
    const menu = new RibbonMenu()
    menu.groups = [{label: "Elements", buttons: [
      {label: "Paragraph", action: "element:p"},
      {label: "Heading", action: "element:h1", submenu: Array.from({length: 6}, (_, i) => ({
        label: `Heading ${i + 1}`, action: `element:h${i + 1}`,
      }))},
      {label: "Paragraph", action: "package:paragraph", literalLabel: true},
    ]}]
    document.body.append(menu)
    await menu.updateComplete
    const submenu = await open(menu, "Heading")

    setLanguage("de-DE", false)
    await loadInterfaceTranslations("de-DE")
    await menu.updateComplete
    expect(menu.shadowRoot!.querySelector('[data-action="element:p"] .item-label')?.textContent).toBe("Absatz")
    expect(menu.shadowRoot!.querySelector('[data-action="package:paragraph"] .item-label')?.textContent).toBe("Paragraph")
    expect(Array.from(submenu.querySelectorAll("[data-action]"), button => button.getAttribute("aria-label")))
      .toEqual(Array.from({length: 6}, (_, i) => `Überschrift ${i + 1}`))
    const action = vi.fn()
    menu.addEventListener("ribbon-button-click", action)
    submenu.querySelector<HTMLButtonElement>('[data-action="element:h6"]')!.click()
    expect(action).toHaveBeenCalledWith(expect.objectContaining({detail: expect.objectContaining({label: "element:h6"})}))
  })

  it("clears insertion hover when the active menu row is removed", async () => {
    const menu = await mount()
    menu.groups = [{label: "Elements", buttons: [{label: "Paragraph", action: "element:p"}]}]
    await menu.updateComplete
    const states: object[] = []
    menu.addEventListener("insertion-hover-change", event => states.push((event as CustomEvent).detail))
    menu.shadowRoot!.querySelector('[data-action="element:p"]')!.dispatchEvent(new MouseEvent("mouseenter"))
    menu.groups = []
    await menu.updateComplete
    expect(states).toEqual([{hovered: true, tag: "p"}, {hovered: false}])
  })

  it("opens insertion submenus after a sustained hover and guards against an immediate click", async () => {
    const menu = await mount()
    menu.hoverSubmenus = true
    await menu.updateComplete
    const trigger = menu.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-toggle")!
    const row = trigger.closest(".item-row")!
    const enter = (pointerType: string) => row.dispatchEvent(new PointerEvent("pointerenter", {pointerType}))
    const leave = () => row.dispatchEvent(new PointerEvent("pointerleave", {pointerType: "mouse"}))
    const click = () => trigger.dispatchEvent(new MouseEvent("click", {bubbles: true, detail: 1}))
    vi.useFakeTimers()
    try {
      enter("touch")
      await vi.advanceTimersByTimeAsync(insertSubmenuHoverDelay)
      expect(opened.size).toBe(0)
      enter("mouse")
      await vi.advanceTimersByTimeAsync(insertSubmenuHoverDelay - 1)
      expect(opened.size).toBe(0)
      leave()
      await vi.advanceTimersByTimeAsync(insertSubmenuHoverDelay)
      expect(opened.size).toBe(0)

      enter("mouse")
      await vi.advanceTimersByTimeAsync(insertSubmenuHoverDelay)
      expect(opened.size).toBe(1)
      expect(menu.shadowRoot!.activeElement).toBeNull()
      leave()
      click()
      await menu.updateComplete
      expect(opened.size).toBe(1)
      await vi.advanceTimersByTimeAsync(insertSubmenuClickGrace)
      click()
      await menu.updateComplete
      expect(opened.size).toBe(0)
    }
    finally { vi.useRealTimers() }
  })

  it.each(["shapes", "media"])("keeps a closed %s gallery menu hidden", async kind => {
    const shapes = graphicShapeOptions.map(shape => ({label: shape.label, category: shape.category, path: shape.path}))
    const menu = new RibbonMenu()
    menu.variant = "button"
    menu.hidden = true
    menu.groups = [{label: "Options", buttons: kind === "shapes" ? shapes : [
      {label: "Image"}, {label: "Graphic", submenu: shapes},
    ]}]
    document.body.append(menu)
    await menu.updateComplete

    expect(menu.gallery).toBe(true)
    expect(getComputedStyle(menu).display).toBe("none")
    menu.hidden = false
    expect(getComputedStyle(menu).display).toBe("flex")
    menu.hidden = true
    expect(getComputedStyle(menu).display).toBe("none")
  })

  it("lets button galleries shrink to their anchor area while nested galleries use the viewport", async () => {
    const buttons=graphicShapeOptions.map(shape=>({label:shape.label,category:shape.category,path:shape.path}))
    const menu=new RibbonMenu()
    menu.groups=[{label:"Shapes",buttons}]
    document.body.append(menu)
    await menu.updateComplete
    const surface=menu.shadowRoot!.querySelector<HTMLElement>(".menu")!
    expect(getComputedStyle(menu).display).toBe("flex")
    expect(getComputedStyle(surface).maxHeight).toBe("none")
    expect(getComputedStyle(surface).flexGrow).toBe("1")
    expect(getComputedStyle(surface).minHeight).toBe("0")
    expect(getComputedStyle(surface).boxSizing).toBe("border-box")
    expect(getComputedStyle(surface).overflow).toBe("auto")
    menu.groups=[{label:"Elements",buttons:[{label:"Shapes",submenu:buttons}]}]
    await menu.updateComplete
    const submenu=await open(menu,"Shapes")
    expect(getComputedStyle(submenu).maxHeight).toBe(`calc(${window.innerHeight}px - 16px)`)
    expect(getComputedStyle(submenu).boxSizing).toBe("border-box")
    expect(getComputedStyle(submenu).overflow).toBe("auto")
  })

  it("lets formula menus use the viewport height instead of the standard menu cap", async () => {
    const menu = new RibbonMenu()
    menu.groups = [{label: "Formula options", buttons: insertMathStructureButtons}]
    document.body.append(menu)
    await menu.updateComplete
    const surface = menu.shadowRoot!.querySelector<HTMLElement>(".menu")!
    expect(getComputedStyle(surface).maxHeight).toBe(`calc(${window.innerHeight}px - 48px)`)
    expect(getComputedStyle(surface).overflow).toBe("auto")

    menu.groups = [{label: "Elements", buttons: [{label: "Formula", submenu: insertMathStructureButtons}]}]
    await menu.updateComplete
    const submenu = await open(menu, "Formula")
    expect(getComputedStyle(submenu).maxHeight).toBe(`calc(${window.innerHeight}px - 48px)`)
    expect(getComputedStyle(submenu).overflow).toBe("auto")
  })

  it("promotes every submenu to the top layer and closes only the innermost menu on Escape", async () => {
    const menu = await mount()
    const parent = await open(menu, "List")
    const nested = parent.querySelector<RibbonMenu>("ribbon-menu")!
    await nested.updateComplete
    const child = await open(nested, "Enumeration")
    expect(parent.getAttribute("popover")).toBe("manual")
    expect(child.getAttribute("popover")).toBe("manual")
    expect(opened.has(parent)).toBe(true)
    expect(opened.has(child)).toBe(true)
    child.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, composed: true}))
    await nested.updateComplete
    expect(opened.has(child)).toBe(false)
    expect(opened.has(parent)).toBe(true)
    expect(nested.shadowRoot!.activeElement?.getAttribute("aria-label")).toBe("Show more Enumeration options")
    menu.closeSubmenus()
    expect(opened.size).toBe(0)
  })

  it("keeps the fallback menu inside the viewport when CSS anchors are unavailable", async () => {
    vi.stubGlobal("CSS", {supports: vi.fn(() => false), escape: CSS.escape})
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return this.classList.contains("submenu") ? new DOMRect(0, 0, 200, 300)
        : new DOMRect(window.innerWidth - 60, window.innerHeight - 10, 40, 10)
    })
    const menu = await mount()
    const popup = await open(menu, "List")
    expect(popup.style.position).toBe("fixed")
    expect(popup.style.left).toBe(`${window.innerWidth - 264}px`)
    expect(popup.style.top).toBe(`${window.innerHeight - 308}px`)
  })

  it("closes the whole popup tree on removal and ignores pending opens after disconnection", async () => {
    const menu = await mount()
    const parent = await open(menu, "List")
    const nested = parent.querySelector<RibbonMenu>("ribbon-menu")!
    await nested.updateComplete
    await open(nested, "Enumeration")
    menu.remove()
    expect(opened.size).toBe(0)
    const pending = await mount()
    pending.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-toggle")!.click()
    pending.remove()
    await pending.updateComplete
    expect(opened.size).toBe(0)
  })

  it("opens the submenu belonging to the clicked action when labels repeat", async () => {
    const menu = new RibbonMenu()
    menu.groups = [{label: "Outline", buttons: [
      {label: "Repeated", action: "outline:0", submenu: [{label: "First child", action: "outline:0,0"}]},
      {label: "Repeated", action: "outline:1", submenu: [{label: "Second child", action: "outline:1,0"}]},
    ]}]
    document.body.append(menu)
    await menu.updateComplete
    const expanders = menu.shadowRoot!.querySelectorAll<HTMLButtonElement>(".submenu-toggle")
    expanders[1].click()
    await menu.updateComplete
    const submenu = menu.shadowRoot!.querySelector<HTMLElement>('.submenu[data-submenu-key="outline:1"]')!
    expect(submenu.querySelector<HTMLButtonElement>('[aria-label="Second child"]')?.textContent?.trim()).toBe("Second child")
    expect(submenu.querySelector('[aria-label="First child"]')).toBeNull()
  })

})
