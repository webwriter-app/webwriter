// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {RibbonButton} from "./ribbon-button"
import type {RibbonMenu} from "./ribbon-menu"
import {hasAnchorTarget} from "../anchor-positioning.test-utils"
import {setLanguage} from "../site-language"

afterEach(() => {
  document.body.replaceChildren()
  setLanguage("en-US", false)
  vi.restoreAllMocks()
})

it("updates the visible action label while keeping its command identifier", async () => {
  const button = new RibbonButton()
  button.label = "Save"
  button.action = "Save"
  const commands: string[] = []
  button.addEventListener("ribbon-button-click", event => commands.push((event as CustomEvent<{label: string}>).detail.label))
  document.body.append(button)
  await button.updateComplete
  const main = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!

  setLanguage("de-CH", false)
  await button.updateComplete
  expect(main.getAttribute("aria-label")).toBe("Speichern")
  main.click()
  expect(commands).toEqual(["Save"])
})

it("shows a disabled reason on focus and clears the tooltip when the action becomes available", async () => {
  const button = new RibbonButton()
  Object.assign(button, {disabled: true, disabledReason: "Add a state first"})
  document.body.append(button)
  await button.updateComplete
  const main = button.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
  main.focus()
  await button.updateComplete
  expect(button.shadowRoot!.activeElement).toBe(main)
  expect(button.hasAttribute("details-open")).toBe(true)

  const escape = new KeyboardEvent("keydown", {key: "Escape", bubbles: true, composed: true, cancelable: true})
  main.dispatchEvent(escape)
  await button.updateComplete
  expect(escape.defaultPrevented).toBe(true)
  expect(button.hasAttribute("details-open")).toBe(false)

  main.click()
  await button.updateComplete
  expect(button.hasAttribute("details-open")).toBe(true)
  button.disabled = false
  await button.updateComplete
  expect(button.hasAttribute("details-open")).toBe(false)
  expect(button.shadowRoot!.querySelector('[role="tooltip"]')).toBeNull()
  expect(main.hasAttribute("aria-describedby")).toBe(false)
})

describe("ribbon button dropdown positioning", () => {
  it("converts the fixed CSS inset for root gutters while keeping the join in client coordinates", async () => {
    const root = document.documentElement
    const viewportWidth = window.innerWidth
    const leadingGutter = 15
    const clientViewportWidth = viewportWidth - leadingGutter
    const clientWidth = vi.spyOn(root, "clientWidth", "get").mockReturnValue(clientViewportWidth)
    const originalGetComputedStyle = window.getComputedStyle.bind(window)
    const getComputedStyle = vi.spyOn(window, "getComputedStyle")
    getComputedStyle.mockImplementation(element => element === root
      ? {scrollbarGutter: "stable both-edges"} as CSSStyleDeclaration
      : originalGetComputedStyle(element))

    const button = new RibbonButton()
    Object.assign(button, {label: "Paragraph", action: "element:p", submenu: ["Heading 1"]})
    document.body.append(button)
    await button.updateComplete
    const row = button.shadowRoot!.querySelector<HTMLElement>(".button-row")!
    row.getBoundingClientRect = () => new DOMRect(120, 100, 90, 28)
    const trigger = button.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!
    const menu = button.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    menu.getBoundingClientRect = () => new DOMRect(120, 127, 200, 80)

    trigger.click()
    await button.updateComplete
    await menu.updateComplete
    await Promise.resolve()

    expect(menu.style.left).toBe("")
    expect(menu.style.top).toBe("")
    expect(hasAnchorTarget(row)).toBe(true)
    expect(menu.style.getPropertyValue("--ribbon-menu-join-left")).toBe("1px")
    expect(menu.style.getPropertyValue("--ribbon-menu-join-width")).toBe("88px")
    button.closeSubmenu()
  })

  it("clamps against the root client width and converts only the fixed inset at the right edge", async () => {
    const root = document.documentElement
    const viewportWidth = window.innerWidth
    const leadingGutter = 15
    const clientViewportWidth = viewportWidth - leadingGutter
    const clientWidth = vi.spyOn(root, "clientWidth", "get").mockReturnValue(clientViewportWidth)
    const originalGetComputedStyle = window.getComputedStyle.bind(window)
    const getComputedStyle = vi.spyOn(window, "getComputedStyle")
    getComputedStyle.mockImplementation(element => element === root
      ? {scrollbarGutter: "stable both-edges"} as CSSStyleDeclaration
      : originalGetComputedStyle(element))

    const button = new RibbonButton()
    Object.assign(button, {label: "Paragraph", action: "element:p", submenu: ["Heading 1"]})
    document.body.append(button)
    await button.updateComplete
    const row = button.shadowRoot!.querySelector<HTMLElement>(".button-row")!
    const triggerLeft = clientViewportWidth - 70
    const triggerWidth = 60
    row.getBoundingClientRect = () => new DOMRect(triggerLeft, 100, triggerWidth, 28)
    const trigger = button.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-trigger")!
    const menu = button.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    const menuWidth = 200
    const clientLeft = Math.max(8, clientViewportWidth - menuWidth - 8)
    menu.getBoundingClientRect = () => new DOMRect(clientLeft, 127, menuWidth, 80)

    trigger.click()
    await button.updateComplete
    await menu.updateComplete
    await Promise.resolve()

    expect(menu.style.minWidth).toBe("")
    expect(menu.style.left).toBe("")
    expect(menu.style.top).toBe("")
    expect(menu.style.getPropertyValue("--ribbon-menu-join-left")).toBe(`${triggerLeft - clientLeft + 1}px`)
    expect(clientLeft + parseFloat(menu.style.getPropertyValue("--ribbon-menu-join-left"))).toBe(triggerLeft + 1)
    button.closeSubmenu()
  })
})
