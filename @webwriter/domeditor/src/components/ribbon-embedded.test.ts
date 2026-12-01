// @vitest-environment happy-dom
import {afterEach, describe, expect, it} from "vitest"
import {AppRibbon, embeddedFileButtons} from "./ribbon"
import {menuGroups} from "./ribbon-menu-config"

afterEach(() => {
  document.body.replaceChildren()
})

const labels = (buttons: (string | {label: string, submenu?: unknown[]})[]) =>
  buttons.map(button => typeof button === "string" ? button : button.label)

describe("the ribbon of an editor another page embeds", () => {
  it("lets File only save, without format choices, and print", () => {
    const file = menuGroups.File.find(group => group.label === "File")!
    const buttons = embeddedFileButtons(file.buttons)
    expect(labels(buttons)).toEqual(["Save", "Print"])
    expect((buttons[0] as {submenu?: unknown[]}).submenu).toEqual([])
  })

  it("leaves new, open, save as and the storage to the page", async () => {
    const ribbon = new AppRibbon()
    ribbon.embedded = true
    ribbon.fileName = "Neues Material"
    document.body.append(ribbon)
    await ribbon.updateComplete

    const groups = (ribbon as any).fileMenuGroups() as {label: string, buttons: (string | {label: string})[]}[]
    expect(labels(groups[0]!.buttons)).toEqual(["Save", "Print"])
    expect(groups.at(-1)!.label).toBe("Application")

    const drawer = (ribbon as any).renderFileDrawer({label: "File", buttons: menuGroups.File[0]!.buttons})
    const host = document.createElement("div")
    const {render} = await import("lit")
    render(drawer, host)
    expect(host.querySelector(".storage-location")).toBeNull()
    expect(host.querySelector<HTMLInputElement>("input.file-name")!.readOnly).toBe(true)
    expect([...host.querySelectorAll("ribbon-button.file-action")].map(button => button.getAttribute("label"))).toEqual(["Save", "Print"])
  })

  it("offers no live session or sharing in the preview", async () => {
    const ribbon = new AppRibbon()
    ribbon.embedded = true
    ribbon.previewActive = true
    document.body.append(ribbon)
    await ribbon.updateComplete
    const drawers = (ribbon as any).renderDrawers() as unknown[]
    const host = document.createElement("div")
    const {render} = await import("lit")
    render(drawers, host)
    expect(host.querySelector("[layout='learners'], [layout='sharing-preview']")).toBeNull()
  })

  it("starts the top row with a back button before WebWriter's icon, which asks the page to close the editor", async () => {
    const ribbon = new AppRibbon()
    ribbon.embedded = true
    ribbon.closeLabel = "Back to Edumix"
    document.body.append(ribbon)
    await ribbon.updateComplete
    const close = ribbon.shadowRoot!.querySelector<HTMLButtonElement>(".embedded-back")!
    expect(close.getAttribute("part")).toBe("embedded-back")
    expect(close.textContent?.trim()).toBe("Back to Edumix")
    expect(close.previousElementSibling).toBeNull()
    expect(close.nextElementSibling?.classList).toContain("brand")
    // In the page's colour where it names one.
    expect(String((ribbon.constructor as typeof AppRibbon & {styles: unknown}).styles)).toContain("--embedded-back-background")
    // The row knows it has one (the AI bar gives it room), and no × ends it.
    expect(ribbon.shadowRoot!.querySelector(".ribbon-top")!.hasAttribute("data-embedded-back")).toBe(true)
    expect(ribbon.shadowRoot!.querySelector(".embedded-close")).toBeNull()

    const heard: Event[] = []
    document.body.addEventListener("close", event => heard.push(event))
    close.click()
    expect(heard).toHaveLength(1)
    expect(heard[0]!.composed).toBe(true)
  })

  it("has no Preview button in a locked preview (a document to read only)", async () => {
    const ribbon = new AppRibbon()
    ribbon.embedded = true
    document.body.append(ribbon)
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector(".preview-button")).not.toBeNull()
    ribbon.previewLocked = true
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector(".preview-button")).toBeNull()
    ribbon.remove()
  })

  it("has no back button without a close label, or outside a page that embeds it", async () => {
    for(const [embedded, closeLabel] of [[true, ""], [false, "Close"]] as const) {
      const ribbon = new AppRibbon()
      ribbon.embedded = embedded
      ribbon.closeLabel = closeLabel
      document.body.append(ribbon)
      await ribbon.updateComplete
      expect(ribbon.shadowRoot!.querySelector(".embedded-back")).toBeNull()
      expect(ribbon.shadowRoot!.querySelector(".ribbon-top")!.hasAttribute("data-embedded-back")).toBe(false)
      ribbon.remove()
    }
  })
})
