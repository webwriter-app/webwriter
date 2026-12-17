// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest"
import type { DistributionConfig, DistributionItem } from "../distribution.js"
import { InsertionMenu, ribbonInsertionDragType, nodeDragType } from "./insertion-menu"
import { DistributionControls, type DistributionSelectionState } from "./distribution-controls"
import {setLanguage} from "../site-language"

const inheritedConfig: DistributionConfig = {
  version: 1,
  scope: "group",
  permissions: ["edit", "style", "insert"],
  add: ["user-snippet:quote"],
  items: [{ id: "user-snippet:quote", label: "Quote snippet", html: "<blockquote>hello</blockquote>" }],
}

const choices: DistributionItem[] = [
  { id: "element:section", label: "Section", html: "<section></section>" },
  { id: "element:paragraph", label: "Paragraph", html: "<p></p>" },
  { id: "user-snippet:quote", label: "Quote snippet", html: "<blockquote>hello</blockquote>" },
  { id: "package-member:sample/widget", label: "Sample widget", html: "<sample-widget></sample-widget>" },
]

const makeState = (overrides: Partial<DistributionSelectionState> = {}): DistributionSelectionState => ({
  identity: "selection-1",
  local: null,
  effective: null,
  ...overrides,
})

type DistributionChangeDetail = {
  target: string
  config: DistributionConfig | null
  general?: boolean
}

const mount = async (state: DistributionSelectionState | null, items = choices) => {
  const control = new DistributionControls()
  control.state = state
  control.items = items
  document.body.append(control)
  await control.updateComplete
  return control
}

const changes = (control: DistributionControls) => {
  const received: DistributionChangeDetail[] = []
  control.addEventListener("distribution-config-change", (event) => {
    received.push((event as CustomEvent<DistributionChangeDetail>).detail)
  })
  return received
}

const dragEvent = (type: string, dataTransfer: DataTransfer) =>
  Object.assign(new Event(type, {bubbles: true, cancelable: true}), {dataTransfer})

const addButton = (control: DistributionControls) =>
  control.shadowRoot!.querySelector<HTMLButtonElement>('button[data-permission="add"]')!

// happy-dom exposes popoverTargetElement but doesn't open the target on click.
const openPicker = (control: DistributionControls) => {
  addButton(control).click()
  if(!control.pickerOpen) control.shadowRoot!.querySelector("#add")!
    .dispatchEvent(Object.assign(new Event("beforetoggle"), {newState: "open"}))
}

const chooseFromPicker = async (control: DistributionControls, label: string) => {
  if(!control.pickerOpen) openPicker(control)
  await control.updateComplete
  const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
  await menu.updateComplete
  const option = [...menu.shadowRoot!.querySelectorAll<HTMLButtonElement>(".item")]
    .find((button) => button.querySelector(".item-name")?.textContent === label)!
  option.click()
  await control.updateComplete
}

afterEach(() => {
  document.body.replaceChildren()
  setLanguage("en-US", false)
})

describe("distribution controls", () => {
  it("updates German permission sentences, grouping options and tooltips when the language changes", async () => {
    const control = await mount(makeState())
    control.elementName = "paragraph"
    const root = control.shadowRoot!
    const summary = () => root.querySelector("#access-summary")!.textContent
    setLanguage("de-DE", false)
    await control.updateComplete
    expect(summary()).toBe("Jeder Leser kann diesen Absatz ansehen.")
    expect([...root.querySelectorAll(".permission")].map(button => button.getAttribute("aria-label")))
      .toEqual(["Ansehen", "Bearbeiten", "Verschieben", "Löschen", "Hinzufügen"])
    expect(root.querySelector('[data-permission="edit"]')!.getAttribute("aria-description")).toContain("Gestaltung")
    expect(root.querySelector(".grouping")!.getAttribute("title")).toContain("Gruppierung")
    expect([...root.querySelectorAll(".option-name")].map(option => option.textContent))
      .toEqual(["Einzeln", "Paar", "3er-Gruppe", "4er-Gruppe", "5er-Gruppe", "Alle"])
    control.elementName = "table cell"
    control.state = makeState({effective: inheritedConfig})
    await control.updateComplete
    expect(summary()).toBe("Jede 3er-Gruppe kann diese Tabellenzelle ansehen, bearbeiten und ergänzen.")
    control.elementName = "image"
    control.state = makeState({hiddenByAncestor: true})
    await control.updateComplete
    expect(summary()).toBe("Nur Autoren können dieses Bild ansehen.")
    expect(root.querySelector('[data-permission="view"]')!.getAttribute("title")).toContain("übergeordnete Element")
    control.general = true
    control.state = makeState({local: {...inheritedConfig, scope: "all", permissions: ["edit"]}})
    await control.updateComplete
    expect(summary()).toBe("Alle können dieses Dokument ansehen und bearbeiten.")
    setLanguage("en-US", false)
    await control.updateComplete
    expect(summary()).toBe("Everyone can view and edit this document.")
  })

  it.each(["de-AT", "de-CH"])("localizes selections and standard additions in %s without renaming custom content", async locale => {
    setLanguage(locale, false)
    const items = [choices[1], {...choices[2], label: "Paragraph"}]
    const state = makeState({local: {...inheritedConfig, items, add: items.map(item => item.id)}})
    const control = await mount(state, items)
    control.elementName = "paragraph"
    control.additionalStates = [{...state, identity: "second"}]
    await control.updateComplete
    const root = control.shadowRoot!
    expect(root.querySelector("#access-summary")!.textContent).toBe("Jede 3er-Gruppe kann jeden ausgewählten Absatz ansehen, bearbeiten und ergänzen.")
    openPicker(control)
    await control.updateComplete
    const menu = root.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    await menu.updateComplete
    expect(root.querySelector<HTMLInputElement>(".picker-search")!.placeholder).not.toContain("+")
    expect([...menu.shadowRoot!.querySelectorAll('[aria-checked=true] .item-name')].map(label => label.textContent)).toEqual(["Absatz", "Paragraph"])
    control.additionalStates = []
    control.elementName = "GeoGebra Quiz"
    await control.updateComplete
    expect(root.querySelector("#access-summary")!.textContent).toContain("das Element „GeoGebra Quiz“")
  })

  it("disables Add and rejects palette drops for elements without a content model in both layouts", async () => {
    const leaf = makeState({effective: inheritedConfig, canHaveContent: false})
    const control = await mount(leaf)
    const received = changes(control)
    const drops: Event[] = []
    control.addEventListener("distribution-insert-drop", event => drops.push(event))
    control.insertDragActive = true
    await control.updateComplete
    const root = control.shadowRoot!
    const add = () => root.querySelector<HTMLButtonElement>('[data-permission="add"]')!
    expect(add().disabled).toBe(true)
    expect(add().title).toContain("cannot contain")
    expect(add().getAttribute("aria-pressed")).toBe("false")
    expect(root.querySelector("#access-summary")?.textContent).not.toContain("add to")
    expect(root.querySelector(".drop-active, .insert-options")).toBeNull()
    expect(root.querySelector<HTMLButtonElement>('[data-permission="edit"]')!.disabled).toBe(false)
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, "element:p")
    for(const name of ["dragover", "drop"]) {
      const event = dragEvent(name, data)
      add().dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(drops).toEqual([])
    control.state = makeState({identity: "container"})
    control.additionalStates = [leaf]
    await control.updateComplete
    expect(add().disabled).toBe(true)
    control.vertical = true
    await control.updateComplete
    expect(add().getAttribute("aria-disabled")).toBe("true")
    add().click()
    expect(received).toEqual([])
    control.additionalStates = []
    await control.updateComplete
    expect(add().hasAttribute("aria-disabled")).toBe(false)
    openPicker(control)
    expect(received).toEqual([])
    expect(control.pickerOpen).toBe(true)
  })

  it("highlights the inactive Add icon for the whole ribbon drag and clears it on dragend", async () => {
    const control = await mount(makeState())
    control.general = true
    control.insertDragActive = true
    await control.updateComplete
    expect(control.shadowRoot!.querySelectorAll(".drop-active")).toHaveLength(1)
    const card = control.shadowRoot!.querySelector('[popovertarget="add"]')!
    expect(card.classList.contains("drop-active")).toBe(true)
    expect(card.getAttribute("aria-pressed")).toBe("false")
    control.pending = true
    await control.updateComplete
    expect(card.classList.contains("drop-active")).toBe(true)
    control.insertDragActive = false
    await control.updateComplete
    expect(card.classList.contains("drop-active")).toBe(false)
    control.insertDragActive = true
    control.disabled = true
    await control.updateComplete
    expect(card.classList.contains("drop-active")).toBe(false)
  })

  it.each([ribbonInsertionDragType, nodeDragType])("accepts %s on the inactive Add icon and highlights only that icon", async type => {
    const control = await mount(makeState())
    control.general = true
    await control.updateComplete
    const card = control.shadowRoot!.querySelector('[popovertarget="add"]')!
    const data = new DataTransfer()
    data.setData(type, type === nodeDragType ? "drag-token" : "element:p")
    const over = dragEvent("dragover", data)
    card.dispatchEvent(over)
    await control.updateComplete
    expect(over.defaultPrevented).toBe(true)
    expect(data.dropEffect).toBe("copy")
    expect(card.classList.contains("drop-active")).toBe(true)
    const received: unknown[] = []
    control.addEventListener("distribution-insert-drop", event => received.push((event as CustomEvent).detail))
    const drop = dragEvent("drop", data)
    card.dispatchEvent(drop)
    await control.updateComplete
    expect(drop.defaultPrevented).toBe(true)
    expect(received).toEqual([{target: "selection-1", general: true, ...(type === nodeDragType ? {token: "drag-token"} : {action: "element:p"})}])
    expect(card.classList.contains("drop-active")).toBe(false)
  })

  it("ignores arbitrary HTML drops and locked controls", async () => {
    const control = await mount(makeState())
    control.general = true
    await control.updateComplete
    const card = control.shadowRoot!.querySelector('[popovertarget="add"]')!
    const data = new DataTransfer()
    data.setData("text/html", "<p>foreign</p>")
    const received: unknown[] = []
    control.addEventListener("distribution-insert-drop", event => received.push(event))
    card.dispatchEvent(dragEvent("drop", data))
    data.setData(ribbonInsertionDragType, "element:p")
    control.disabled = true
    await control.updateComplete
    const drop = dragEvent("drop", data)
    card.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(false)
    expect(received).toEqual([])
  })

  it("clears the drop highlight on exit and when its target changes", async () => {
    const control = await mount(makeState())
    control.general = true
    await control.updateComplete
    const card = control.shadowRoot!.querySelector('[popovertarget="add"]')!
    const data = new DataTransfer()
    data.setData(nodeDragType, "token")
    const over = () => card.dispatchEvent(dragEvent("dragover", data))
    over()
    await control.updateComplete
    card.dispatchEvent(new DragEvent("dragleave"))
    await control.updateComplete
    expect(card.classList.contains("drop-active")).toBe(false)
    over()
    await control.updateComplete
    control.state = makeState({identity: "another"})
    await control.updateComplete
    await control.updateComplete
    expect(card.classList.contains("drop-active")).toBe(false)
  })

  it("keeps the existing default insertion choices when no supplied list is given", () => {
    const menu = new InsertionMenu()
    expect(menu.items).toBeNull()
    expect(menu.filteredItems.some((item) => item.tag === "p")).toBe(true)
  })

  it("distinguishes active defaults and inherited permissions from local grants", async () => {
    const control = await mount(makeState())
    const root = control.shadowRoot!
    const defaults = () => [...root.querySelectorAll<HTMLButtonElement>(".bar button[data-default]")]
      .map(button => button.dataset.permission ?? button.getAttribute("popovertarget"))
    expect(defaults()).toEqual(["grouping", "view"])
    const policy = {...inheritedConfig, permissions: ["edit", "move", "delete", "insert"]} satisfies DistributionConfig
    control.state = makeState({effective: policy})
    await control.updateComplete
    expect(defaults()).toEqual(["grouping", "view", "edit", "move", "delete", "add"])
    control.state = makeState({local: policy, effective: policy})
    await control.updateComplete
    expect(defaults()).toEqual(["view"])
    control.state = makeState({local: {...policy, view: false}})
    await control.updateComplete
    expect(defaults()).toEqual([])
  })

  it("places the grouping dropdown before five labeled hexagons in one outlined row", async () => {
    const control = await mount(makeState({local: {...inheritedConfig}}))
    const root = control.shadowRoot!
    expect(getComputedStyle(control).borderTopStyle).toBe("solid")
    expect(getComputedStyle(control).backgroundColor).toMatch(/^(transparent|rgba\(0, 0, 0, 0\))?$/)
    expect(root.querySelector("#access-summary")!.textContent).toBe("Each group of 3 can view, edit, and add to this element.")
    expect(getComputedStyle(root.querySelector("#access-summary")!).whiteSpace).toBe("normal")
    expect(root.querySelector(".bar")?.getAttribute("aria-labelledby")).toBe("access-summary")
    expect(root.querySelector(".bar")?.firstElementChild?.getAttribute("popovertarget")).toBe("grouping")
    const icons = [...root.querySelectorAll<HTMLButtonElement>(".permissions > .permission")]
    expect(icons.map(icon => icon.getAttribute("aria-label"))).toEqual(["View", "Edit", "Move", "Delete", "Add to"])
    expect(icons.map(icon => icon.getAttribute("popovertarget"))).toEqual([null, null, null, null, "add"])
    for(const icon of icons) {
      expect(icon.querySelector(".permission-icon")?.getAttribute("aria-hidden")).toBe("true")
      expect(icon.querySelector(".permission-icon > path.hexagon")).not.toBeNull()
      expect(icon.querySelector(".permission-icon svg.icon-tabler")).not.toBeNull()
    }
    expect(root.querySelector('#edit, input[type="checkbox"]')).toBeNull()
    expect(icons[1].getAttribute("aria-pressed")).toBe("true")
    expect(icons[4].getAttribute("aria-pressed")).toBe("true")
    expect(icons[2].getAttribute("aria-pressed")).toBe("false")
    expect(getComputedStyle(root.querySelector(".bar")!).display).toBe("flex")
  })

  it("only exposes a title on hover when the summary exceeds its two reserved lines", async () => {
    const control = await mount(makeState({local: inheritedConfig}))
    const summary = control.shadowRoot!.querySelector<HTMLElement>("#access-summary")!
    const text = summary.querySelector("span")!
    let height = 10
    Object.defineProperty(summary, "clientHeight", {value: 26})
    Object.defineProperty(text, "scrollHeight", {get: () => height})
    for(height of [10, 26, 39, 26]) {
      summary.dispatchEvent(new MouseEvent("mouseenter"))
      expect(summary.getAttribute("title")).toBe(height > 26 ? summary.textContent : null)
      summary.dispatchEvent(new MouseEvent("mouseleave"))
      expect(summary.hasAttribute("title")).toBe(false)
    }
  })

  it("updates one sentence in button order as grouping and permission choices change", async () => {
    const control = await mount(makeState())
    control.elementName = "paragraph"
    await control.updateComplete
    const root = control.shadowRoot!
    const summary = root.querySelector("#access-summary")!
    control.addEventListener("distribution-config-change", event => {
      control.state = makeState({local: (event as CustomEvent<DistributionChangeDetail>).detail.config})
    })
    const click = async (selector: string) => {
      root.querySelector<HTMLButtonElement>(selector)!.click()
      await control.updateComplete
    }
    expect(summary.textContent).toBe("Each reader can view this paragraph.")
    await chooseFromPicker(control, "Paragraph")
    expect(summary.textContent).toBe("Each reader can view and add to this paragraph.")
    await click('[data-permission="delete"]')
    await click('[data-permission="move"]')
    await click('[data-permission="edit"]')
    expect(summary.textContent).toBe("Each reader can view, edit, move, delete, and add to this paragraph.")
    await click(".grouping-options > button:nth-child(2)")
    expect(summary.textContent).toBe("Each group of 2 can view, edit, move, delete, and add to this paragraph.")
    await click(".grouping-options > button:nth-child(6)")
    expect(summary.textContent).toBe("Everyone can view, edit, move, delete, and add to this paragraph.")
    await click('[data-permission="view"]')
    expect(summary.textContent).toBe("Only authors can view this paragraph.")
    await click('[data-permission="view"]')
    expect(summary.textContent).toBe("Everyone can view, edit, move, delete, and add to this paragraph.")
  })

  it("summarizes inherited and grouped permissions without claiming mixed or hidden access", async () => {
    const control = await mount(makeState({effective: {...inheritedConfig, groupSize: 12, permissions: ["style", "duplicate"]}}))
    control.elementName = "table cell"
    await control.updateComplete
    const summary = control.shadowRoot!.querySelector("#access-summary")!
    expect(summary.textContent).toBe("Each group of 12 can view, edit, and add to this table cell.")
    control.additionalStates = [makeState({identity: "second", local: {...inheritedConfig, groupSize: 12, permissions: ["edit"]}})]
    await control.updateComplete
    expect(summary.textContent).toBe("Access varies for each selected table cell.")
    control.additionalStates = []
    control.state = makeState({hiddenByAncestor: true, local: inheritedConfig})
    await control.updateComplete
    expect(summary.textContent).toBe("Only authors can view this table cell.")
    control.elementName = "Quiz"
    control.state = makeState({widgetPermissions: [{name: "retry", label: "Retry", value: true}]})
    await control.updateComplete
    expect(summary.textContent).toBe("Each reader can view and edit this Quiz.")
  })

  it("toggles View without changing other permissions", async () => {
    const local: DistributionConfig = {...inheritedConfig, scope: "individual", permissions: ["move"]}
    const control = await mount(makeState({local}))
    const root = control.shadowRoot!
    const summary = root.querySelector("#access-summary")!
    const button = root.querySelector<HTMLButtonElement>('[data-permission="view"]')!
    const received = changes(control)
    expect(summary.textContent).toBe("Each reader can view and move this element.")
    button.click()
    expect(received).toEqual([{target: "selection-1", config: {...local, view: false}}])
    control.state = makeState({local: received[0].config})
    await control.updateComplete
    expect(summary.textContent).toBe("Only authors can view this element.")
    expect(button.getAttribute("aria-pressed")).toBe("false")
    button.click()
    expect(received[1].config).toEqual(local)
  })

  it("explains each permission on hover and makes the same help available to screen readers", async () => {
    const control = await mount(makeState())
    const root = control.shadowRoot!
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".permission")]
    const meanings = ["see this element", "edit content", "drag elements", "remove entire elements", "can insert"]
    buttons.forEach((button, index) => {
      expect(button.title).toContain(meanings[index])
      expect(button.title).toContain(button.getAttribute("aria-description"))
    })
    control.state = makeState({hiddenByAncestor: true})
    await control.updateComplete
    expect(buttons[0].title).toContain("Show the container first")
  })

  it("closes a permission dropdown when focus moves to the next button in the same bar", async () => {
    const control = await mount(makeState({local: inheritedConfig}))
    const root = control.shadowRoot!
    const popup = root.querySelector<HTMLElement>("#add")!
    popup.dispatchEvent(Object.assign(new Event("beforetoggle"), {newState: "open"}))
    openPicker(control)
    await control.updateComplete
    const search = root.querySelector<HTMLInputElement>(".picker-search")!
    search.dispatchEvent(new FocusEvent("focusout", {bubbles: true, relatedTarget: addButton(control)}))
    expect(control.pickerOpen).toBe(true)
    addButton(control).dispatchEvent(new FocusEvent("focusout", {bubbles: true, relatedTarget: root.querySelector('[data-permission="delete"]')}))
    expect(control.pickerOpen).toBe(false)
  })

  it("keeps ordinary Edit a direct toggle", async () => {
    const group = "edit"
    const permissions = ["edit", "style"]
    const initial: DistributionConfig = {...inheritedConfig, permissions: ["move"]}
    const control = await mount(makeState({effective: initial}))
    const received = changes(control)
    control.addEventListener("distribution-config-change", event => {
      control.state = makeState({local: (event as CustomEvent<DistributionChangeDetail>).detail.config})
    })
    const root = control.shadowRoot!
    const trigger = root.querySelector<HTMLButtonElement>(`[data-permission="${group}"]`)!
    expect(trigger.hasAttribute("popovertarget")).toBe(false)
    expect(trigger.querySelector(".asterisk")).toBeNull()
    trigger.click()
    await control.updateComplete
    expect(received).toEqual([{target: "selection-1", config: {...initial, permissions: ["move", ...permissions]}}])
    expect(trigger.getAttribute("aria-pressed")).toBe("true")
    trigger.click()
    await control.updateComplete
    expect(received).toHaveLength(2)
    expect(received[1].config).toEqual(initial)
    expect(trigger.getAttribute("aria-pressed")).toBe("false")
  })

  it.each([true, false])("chooses widget permissions independently of Edit (vertical %s)", async vertical => {
    const control = await mount(makeState({widgetPermissions: [
      {name: "retry", label: "Retry", value: false},
      {name: "locked", label: "Locked", value: true, disabled: true},
      {name: "readonly", label: "Read-only", value: false, readOnly: true},
    ]}))
    const received = changes(control)
    const widgetChanges: unknown[] = []
    control.addEventListener("widget-permission-change", event => widgetChanges.push((event as CustomEvent).detail))
    control.vertical = vertical
    await control.updateComplete
    const trigger = control.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="edit"]')!
    expect(trigger.querySelector(".asterisk")).not.toBeNull()
    expect(trigger.getAttribute("popovertarget")).toBe("edit")
    trigger.click()
    expect(received).toEqual([])
    expect(widgetChanges).toEqual([])
    const [edit, retry, locked, readOnly] = control.shadowRoot!.querySelectorAll<HTMLButtonElement>("#edit button")
    expect(locked.disabled && readOnly.disabled).toBe(true)
    edit.click()
    expect(received[0].config?.permissions).toEqual(["edit", "style"])
    expect(widgetChanges).toEqual([])
    retry.click()
    expect(received).toHaveLength(1)
    expect(widgetChanges).toEqual([{target: "selection-1", name: "retry", value: true}])
  })

  it.each([
    ["edit", "style"], ["add", "duplicate"], ["add", "insert"],
  ] as const)("shows %s for an older %s grant without rewriting it on an unrelated change", async (button, key) => {
    const control = await mount(makeState({local: {...inheritedConfig, permissions: [key]}}))
    const received = changes(control)
    const trigger = control.shadowRoot!.querySelector<HTMLButtonElement>(`[data-permission="${button}"]`)!
    expect(trigger.getAttribute("aria-pressed")).toBe("true")
    control.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="move"]')!.click()
    expect(received[0].config?.permissions).toEqual([key, "move"])
    trigger.click()
    if(button === "add") expect(received).toHaveLength(1)
    else expect(received[1].config?.permissions).toEqual([])
  })

  it("defaults View to on and restores nested permissions when it is turned back on", async () => {
    const control = await mount(makeState())
    const root = control.shadowRoot!
    const view = root.querySelector<HTMLButtonElement>('[data-permission="view"]')!
    const nested = root.querySelector(".permissions")!
    expect(view.getAttribute("aria-pressed")).toBe("true")
    expect(nested.querySelectorAll(".permission")).toHaveLength(5)

    const local = {...inheritedConfig}
    control.state = makeState({local})
    await control.updateComplete
    const received = changes(control)
    control.addEventListener("distribution-config-change", event => {
      control.state = makeState({local: (event as CustomEvent<DistributionChangeDetail>).detail.config})
    })
    openPicker(control)
    await control.updateComplete
    view.click()
    await control.updateComplete
    expect(received[0].config).toEqual({...local, view: false})
    expect(view.disabled).toBe(false)
    expect([...nested.querySelectorAll('input, button:not([data-permission="view"])')].every(control => (control as HTMLInputElement).disabled)).toBe(true)
    expect(nested.querySelector(".picker")).toBeNull()
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, "element:p")
    const drop = dragEvent("drop", data)
    nested.querySelector('[popovertarget="add"]')!.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(false)

    view.click()
    await control.updateComplete
    expect(received[1].config).toEqual(local)
    expect(nested.querySelectorAll('.permission[aria-pressed=true]')).toHaveLength(3)
    expect(addButton(control).disabled).toBe(false)

    control.state = makeState({local, hiddenByAncestor: true})
    await control.updateComplete
    expect(view.getAttribute("aria-pressed")).toBe("false")
    expect(view.disabled).toBe(true)
    expect(nested.querySelectorAll(".permission:disabled")).toHaveLength(5)
  })

  it.each([true, false])("opens Add to without writing and keeps the checklist open through removal (vertical %s)", async vertical => {
    const control = await mount(makeState({local: {...inheritedConfig, permissions: []}}))
    control.vertical = vertical
    await control.updateComplete
    const received = changes(control)
    control.addEventListener("distribution-config-change", event => {
      control.state = makeState({local: (event as CustomEvent<DistributionChangeDetail>).detail.config})
    })
    openPicker(control)
    await control.updateComplete
    expect(received).toEqual([])
    await chooseFromPicker(control, "Paragraph")
    expect(received[0].config).toMatchObject({permissions: ["duplicate", "insert"], add: [choices[1].id], items: [choices[1]]})
    await chooseFromPicker(control, "Section")
    expect(received[1].config?.add).toEqual([choices[1].id, choices[0].id])
    await chooseFromPicker(control, "Paragraph")
    await chooseFromPicker(control, "Section")
    expect(received[3].config).toMatchObject({permissions: [], add: [], items: []})
    expect(control.pickerOpen).toBe(true)
  })

  it("edits inherited permissions directly, copying the complete effective policy without inheritance controls", async () => {
    const control = await mount(makeState({ effective: inheritedConfig }))
    const received = changes(control)
    expect(control.shadowRoot!.textContent).not.toContain("Inherited from")
    expect(control.shadowRoot!.textContent).not.toContain("configuration")
    control.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="move"]')!.click()
    expect(received).toEqual([{ target: "selection-1", config: { ...inheritedConfig, permissions: ["edit", "style", "insert", "move"], add: ["user-snippet:quote"], items: [{ ...inheritedConfig.items[0] }] } }])
  })

  it("enables Edit for a new local policy when no configuration is effective", async () => {
    const control = await mount(makeState())
    const received = changes(control)
    expect(control.shadowRoot!.querySelectorAll("ul li")).toHaveLength(0)
    control.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="edit"]')!.click()
    expect(received[0]).toEqual({
      target: "selection-1",
      config: { version: 1, scope: "individual", permissions: ["edit", "style"], add: [], items: [] },
    })
  })

  it("edits a selection without an authored id using its transient identity", async () => {
    const control = await mount(makeState({identity: "selection-without-authored-id"}))
    const received = changes(control)
    control.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="edit"]')!.click()
    expect(received[0].target).toBe("selection-without-authored-id")
    expect(received[0].config).not.toHaveProperty("target")
  })

  it("keeps document View on and locked while editing the other permissions", async () => {
    const state = makeState({ effective: inheritedConfig })
    const control = await mount(state)
    control.general = true
    await control.updateComplete
    const received = changes(control)
    const view = control.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="view"]')!
    expect(view.getAttribute("aria-pressed")).toBe("true")
    expect(view.disabled).toBe(true)
    expect(view.title).toContain("always view the document")
    view.click()
    expect(received).toHaveLength(0)
    expect(control.shadowRoot!.querySelector("#access-summary")!.textContent).toBe("Each reader can view this document.")
    expect(control.shadowRoot!.querySelector("select")).toBeNull()
    expect(control.shadowRoot!.querySelectorAll(".permission")).toHaveLength(5)
    expect([...control.shadowRoot!.querySelectorAll<HTMLButtonElement>(".permission")].map(button => button.disabled))
      .toEqual([true, false, false, false, false])

    control.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="edit"]')!.click()
    expect(received[0]).toEqual({
      target: "selection-1",
      general: true,
      config: { version: 1, scope: "individual", permissions: ["edit", "style"], add: [], items: [] },
    })

    control.state = { ...state, local: received[0].config }
    await control.updateComplete
    openPicker(control)
    await control.updateComplete
    const search = control.shadowRoot!.querySelector<HTMLInputElement>(".picker-search")!
    expect(search.placeholder).toBe("Search elements")
    expect(search.getAttribute("aria-label")).toBe("Search elements to allow")
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    await menu.updateComplete
    expect(menu.inline).toBe(true)
    expect(search.parentElement).toBe(menu)
    expect(search.slot).toBe("search")
    expect(menu.shadowRoot!.querySelector('slot[name="search"] + .close')).not.toBeNull()
    expect(menu.items?.map((item) => item.id)).toEqual(["element:*", ...choices.map((item) => item.id)])
    expect(menu.filteredItems.some((item) => item.tag === "p")).toBe(false)
    const snippet = [...menu.shadowRoot!.querySelectorAll<HTMLButtonElement>(".item")].find((button) => button.textContent?.includes("Quote snippet"))!
    snippet.click()
    expect(received[1].general).toBe(true)
    expect(received[1].config?.permissions).toEqual(["edit", "style", "duplicate", "insert"])
    expect(received[1].config?.add).toEqual(["user-snippet:quote"])
    expect(received[1].config?.items).toEqual([choices[2]])
  })

  it("omits inheritance and override controls for local configurations", async () => {
    const local = { ...inheritedConfig }
    const control = await mount(makeState({ local }))
    const received = changes(control)
    expect(control.shadowRoot!.textContent).not.toMatch(/Inherited from|Inherit configuration|Override|Create configuration/)
    expect(received).toEqual([])
  })

  it("places grouping first in the floating toolbar and skips its closed picker during arrow navigation", async () => {
    const control = await mount(makeState())
    control.vertical = true
    await control.updateComplete
    const root = control.shadowRoot!
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".permissions > button")]
    expect(buttons.map(button => button.dataset.permission ?? button.className))
      .toEqual(["grouping", "view", "edit", "move", "delete", "add"])
    const grouping = buttons[0]
    expect(grouping.hasAttribute("data-default")).toBe(true)
    expect(grouping.querySelector(".hexagon")).not.toBeNull()
    expect(grouping.querySelector(".strike")).toBeNull()
    expect(grouping.hasAttribute("aria-pressed")).toBe(false)
    grouping.focus()
    grouping.dispatchEvent(new KeyboardEvent("keydown", {key: "End", bubbles: true}))
    expect(root.activeElement).toBe(buttons[5])
    buttons[5].dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true}))
    expect(root.activeElement).toBe(grouping)
    grouping.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true}))
    expect(root.activeElement).toBe(buttons[1])
    control.state = makeState({effective: {...inheritedConfig, groupSize: 123}})
    await control.updateComplete
    expect(grouping.hasAttribute("data-default")).toBe(false)
    expect(grouping.textContent).toContain("×123")
    expect(grouping.title).toContain("Group of 123")
  })

  it("offers the presets in order and preserves permissions and additions when switching groups", async () => {
    const control = await mount(makeState({local: inheritedConfig}))
    const root = control.shadowRoot!
    const received = changes(control)
    control.addEventListener("distribution-config-change", event => {
      control.state = makeState({local: (event as CustomEvent<DistributionChangeDetail>).detail.config})
    })
    const trigger = root.querySelector<HTMLButtonElement>(".grouping")!
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".grouping-options > button")]
    expect(buttons.map(button => button.querySelector(".option-name")?.textContent ?? button.textContent?.trim()))
      .toEqual(["Single", "Pair", "Group of 3", "Group of 4", "Group of 5", "Everyone", "Custom…"])
    expect(root.querySelector("#size")).toBeNull()
    const [single, pair, three, four, five, everyone] = buttons
    expect(trigger.textContent).toContain("×3")
    expect(three.getAttribute("aria-pressed")).toBe("true")
    for(const [button, groupSize] of [[four, 4], [five, 5], [three, 3]] as const) {
      button.click()
      await control.updateComplete
      expect(control.state!.local).toEqual({...inheritedConfig, groupSize})
      expect(trigger.textContent).toContain(`×${groupSize}`)
      expect(button.getAttribute("aria-pressed")).toBe("true")
    }
    everyone.click()
    await control.updateComplete
    expect(control.state!.local).toEqual({...inheritedConfig, scope: "all"})
    expect(trigger.querySelector(".icon-tabler-users-group")).not.toBeNull()
    expect(trigger.title).toContain("Everyone")
    everyone.click()
    expect(received).toHaveLength(4)
    pair.click()
    await control.updateComplete
    expect(control.state!.local).toEqual({...inheritedConfig, groupSize: 2})
    expect(trigger.querySelectorAll("svg")).toHaveLength(2)
    single.click()
    await control.updateComplete
    expect(control.state!.local).toEqual({...inheritedConfig, scope: "individual"})
    expect(trigger.title).toContain("single")
    expect(received).toHaveLength(6)
  })

  it("only reveals the size field on Custom and saves valid whole numbers on submit", async () => {
    const control = await mount(makeState({local: inheritedConfig}))
    const root = control.shadowRoot!
    const received = changes(control)
    control.addEventListener("distribution-config-change", event => {
      control.state = makeState({local: (event as CustomEvent<DistributionChangeDetail>).detail.config})
    })
    const custom = root.querySelector<HTMLButtonElement>(".grouping-options > button:last-of-type")!
    expect(custom.getAttribute("aria-expanded")).toBe("false")
    custom.click()
    await control.updateComplete
    const input = root.querySelector<HTMLInputElement>("#size")!
    expect(root.activeElement).toBe(input)
    expect(custom.getAttribute("aria-expanded")).toBe("true")
    for(const value of ["", "0", "1", "3.5", "1000"]) {
      input.value = value
      input.form!.dispatchEvent(new Event("submit", {cancelable: true}))
    }
    expect(received).toHaveLength(0)
    input.value = "7"
    input.form!.dispatchEvent(new Event("submit", {cancelable: true}))
    await control.updateComplete
    expect(received).toEqual([{target: "selection-1", config: {...inheritedConfig, groupSize: 7}}])
    expect(root.querySelector(".grouping")!.textContent).toContain("×7")
    expect(custom.getAttribute("aria-pressed")).toBe("true")
    expect(root.querySelector("#size")).toBeNull()
    custom.click()
    await control.updateComplete
    expect(root.querySelector<HTMLInputElement>("#size")!.value).toBe("7")
    control.closePopup()
    await control.updateComplete
    expect(root.querySelector("#size")).toBeNull()
    expect(received).toHaveLength(1)
  })

  it("applies a mixed selection toggle to each target while preserving its own policy", async () => {
    const control = await mount(makeState({effective: inheritedConfig}))
    control.additionalStates = [makeState({identity: "second", local: {...inheritedConfig, scope: "all", permissions: ["move"]}})]
    await control.updateComplete
    const received = changes(control)
    const root = control.shadowRoot!
    expect(root.querySelector<HTMLButtonElement>(".grouping")!.title).toContain("Mixed")
    expect(root.querySelector("#access-summary")!.textContent).toBe("Access varies across selected elements.")
    expect(root.querySelector('[data-permission="edit"]')!.getAttribute("aria-pressed")).toBe("mixed")
    const move = root.querySelector<HTMLButtonElement>('[data-permission="move"]')!
    expect(move.getAttribute("aria-pressed")).toBe("mixed")
    move.click()
    expect(received).toEqual([
      {target: "selection-1", config: {...inheritedConfig, permissions: [...inheritedConfig.permissions, "move"]}},
      {target: "second", config: {...inheritedConfig, scope: "all", permissions: ["move"]}},
    ])
  })

  it("shows additions from every target and only changes targets missing a chosen item", async () => {
    const control = await mount(makeState({effective: inheritedConfig}))
    const second: DistributionConfig = {...inheritedConfig, add: [choices[3].id], items: [choices[3]]}
    control.additionalStates = [makeState({identity: "second", local: second})]
    await control.updateComplete
    const received = changes(control)
    await chooseFromPicker(control, "Quote snippet")
    expect(received).toEqual([{target: "second", config: {...second, permissions: [...second.permissions, "duplicate"],
      add: [choices[3].id, choices[2].id], items: [choices[3], choices[2]],
    }}])
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    expect(menu.shadowRoot!.querySelectorAll('[aria-checked="mixed"]')).toHaveLength(2)
  })

  it.each([true, false])("shows the Widgets heading and icon without saving artwork (vertical %s)", async vertical => {
    const control = await mount(makeState())
    control.vertical = vertical
    control.items = [choices[2], {...choices[3], iconUrl: "https://example.test/quiz.svg"}]
    await control.updateComplete
    const received = changes(control)
    await chooseFromPicker(control, "Sample widget")
    const root = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!.shadowRoot!
    expect(root.querySelector('[aria-label="Widgets"] .item-icon img')?.getAttribute("src")).toBe("https://example.test/quiz.svg")
    expect(root.querySelector('[aria-label="Snippets"] .item-name')?.textContent).toBe("Quote snippet")
    expect(root.querySelector('[aria-label="Packages"]')).toBeNull()
    expect(received[0].config?.items).toEqual([choices[3]])
  })

  it("adds exact widget and snippet choices, then removes them without showing action ids", async () => {
    const initialState = makeState({ local: { version: 1, scope: "individual", permissions: ["insert"], add: [], items: [] } })
    const control = await mount(initialState)
    const received = changes(control)
    await chooseFromPicker(control, "Sample widget")
    expect(received[0].config?.add).toEqual(["package-member:sample/widget"])
    expect(received[0].config?.items).toEqual([choices[3]])
    control.state = { ...initialState, local: received[0].config }
    await control.updateComplete
    await chooseFromPicker(control, "Quote snippet")
    expect(received[1].config?.add).toEqual(["package-member:sample/widget", "user-snippet:quote"])
    expect(received[1].config?.items).toEqual([choices[3], choices[2]])
    control.state = { ...initialState, local: received[1].config }
    await control.updateComplete
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    expect(menu.shadowRoot!.textContent).not.toContain("package-member:")
    await chooseFromPicker(control, "Sample widget")
    expect(received[2].config?.add).toEqual(["user-snippet:quote"])
    expect(received[2].config?.items).toEqual([choices[2]])
  })

  it.each(["text", "container", "general"])("defaults Formula on and remembers an explicit restriction for %s", async kind => {
    const state = makeState({canHaveMarks: kind === "text"})
    const control = await mount(state, [{id: "element:math", label: "Formula", html: "<math></math>"}])
    control.general = kind === "general"
    const received = changes(control)
    await chooseFromPicker(control, "Formula")
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    expect(menu.checked?.get("mark:math")).toBe("true")
    expect(received[0].config?.marks).not.toContain("math")
    control.state = {...state, local: received[0].config}
    await chooseFromPicker(control, "Formula")
    expect(menu.checked?.get("mark:math")).toBe("false")
    expect(received[1].config).toMatchObject({permissions: [], add: [], items: []})
    expect(received[1].config?.marks).toBeUndefined()
  })

  it("shows a single Formula choice for existing formula presets and removes them together", async () => {
    const formula = {id: "element:math", label: "Formula", html: "<math></math>"}
    const preset = {id: "insert-math:fraction", label: "Fraction", html: "<math><mfrac/></math>"}
    const local = {...inheritedConfig, add: [preset.id], items: [preset]}
    const control = await mount(makeState({local}), [preset, formula])
    const received = changes(control)
    await chooseFromPicker(control, "Formula")
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    expect(menu.filteredItems.map(item => item.id)).toEqual(["element:*", "mark:math"])
    expect(menu.shadowRoot!.querySelector('[aria-label="Formatting"] .item-name')?.textContent).toBe("Formula")
    expect(received).toHaveLength(1)
    expect(received[0].config).toMatchObject({add: [], items: [], permissions: ["edit", "style"]})
  })

  it.each([true, false])("shows Formula only in Formatting on text containers (vertical %s)", async vertical => {
    const formula = {id: "element:math", label: "Formula", html: "<math></math>"}
    const preset = {id: "insert-math:fraction", label: "Fraction", html: "<math><mfrac/></math>"}
    const local = {...inheritedConfig, marks: ["b"], add: [...inheritedConfig.add, preset.id], items: [...inheritedConfig.items, preset]}
    const control = await mount(makeState({canHaveMarks: true, local}), [formula, preset])
    control.vertical = vertical
    const received = changes(control)
    await chooseFromPicker(control, "Formula")
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    expect(menu.filteredItems.filter(item => /formula/i.test(item.name)))
      .toMatchObject([{id: "mark:math", name: "Formula", kind: "mark"}])
    expect(menu.shadowRoot!.querySelector('[aria-label="Elements"] .item')).toBeNull()
    expect(received[0].config).toEqual({...inheritedConfig, marks: ["b"]})
    control.state = makeState({canHaveMarks: true, local: received[0].config})
    await chooseFromPicker(control, "Formula")
    expect(received[1].config).toEqual({...inheritedConfig, marks: ["b", "math"]})
  })

  it("keeps List and Enumeration distinct while folding their styles into the corresponding element", async () => {
    const list = {id: "element:ul", label: "List", html: "<ul></ul>"}
    const enumeration = {id: "element:ol", label: "Enumeration", html: "<ol></ol>"}
    const saved = {id: "list-style:ul:circle", label: "Circle", html: '<ul style="list-style-type:circle"></ul>'}
    const control = await mount(makeState({local: {...inheritedConfig, add: [saved.id], items: [saved]}}),
      [list, enumeration, saved, {...enumeration, id: "list-style:ol:decimal"}])
    const received = changes(control)
    await chooseFromPicker(control, "Enumeration")
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    expect(menu.filteredItems.map(item => item.id)).toEqual(["element:*", "group:lists", "element:ul", "element:ol"])
    expect(received[0].config?.items).toEqual([saved, enumeration])
    control.state = makeState({local: received[0].config})
    await control.updateComplete
    await chooseFromPicker(control, "List")
    expect(received[1].config?.items).toEqual([enumeration])
  })

  it.each([true, false])("changes all or individual marks independently of additions (vertical %s)", async vertical => {
    const control = await mount(makeState({canHaveMarks: true, effective: inheritedConfig}))
    control.vertical = vertical
    const received = changes(control)
    await chooseFromPicker(control, "Formatting")
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    expect(menu.checked?.get("mark:math")).toBe("true")
    expect(menu.checked?.get("mark:cross-reference")).toBe("true")
    expect(received[0].config).toEqual({...inheritedConfig, marks: []})
    control.state = makeState({canHaveMarks: true, local: received[0].config})
    await chooseFromPicker(control, "Bold")
    expect(received[1].config).toEqual({...inheritedConfig, marks: ["b"]})
    control.state = makeState({canHaveMarks: true, local: received[1].config})
    await chooseFromPicker(control, "Citation")
    expect(menu.checked?.get("mark:*")).toBe("mixed")
    expect(received[2].config?.marks).toEqual(["b", "citation"])
    await chooseFromPicker(control, "Formatting")
    expect(received[3].config).toEqual(inheritedConfig)
  })

  it("shows one Heading for all permitted levels and omits individual shapes", async () => {
    const items = [
      {id: "element:h2", label: "Heading 2", html: "<h2></h2>"},
      {id: "element:h3", label: "Heading 3", html: "<h3></h3>"},
      {id: "insert-graphic-shape:rectangle", label: "Rectangle", html: "<svg></svg>"},
    ]
    const control = await mount(makeState(), items)
    const received = changes(control)
    await chooseFromPicker(control, "Heading")
    expect(received[0].config?.items).toEqual(items.slice(0, 2))
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    expect(menu.filteredItems.map(item => item.name)).toEqual(["All allowed content", "Text", "Heading"])
    control.state = makeState({local: received[0].config})
    await control.updateComplete
    await chooseFromPicker(control, "Heading")
    expect(received[1].config?.items).toEqual([])
    control.state = makeState({local: {...inheritedConfig, add: [items[0].id], items: [items[0]]}})
    await control.updateComplete
    expect(menu.checked?.get("group:headings")).toBe("mixed")
    await chooseFromPicker(control, "Heading")
    expect(received[2].config?.items).toEqual(items.slice(0, 2))
  })

  it("filters the supplied choices and supports arrow, Enter, and Escape keys", async () => {
    const local: DistributionConfig = { version: 1, scope: "individual", permissions: ["insert"], add: [], items: [] }
    const control = await mount(makeState({ local }))
    const received = changes(control)
    openPicker(control)
    await control.updateComplete
    const search = control.shadowRoot!.querySelector<HTMLInputElement>(".picker-search")!
    search.value = "sample"
    search.dispatchEvent(new Event("input", { bubbles: true }))
    await control.updateComplete
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    await menu.updateComplete
    expect(menu.filteredItems.map((item) => item.id)).toEqual(["package-member:sample/widget"])
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    await menu.updateComplete
    expect(menu.activeItem?.id).toBe("package-member:sample/widget")
    search.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    expect(received[0].config?.add).toEqual(["package-member:sample/widget"])
    openPicker(control)
    await control.updateComplete
    control.shadowRoot!.querySelector<HTMLInputElement>(".picker-search")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    await control.updateComplete
    expect(control.shadowRoot!.querySelector("domeditor-insertion-menu")).toBeNull()
    openPicker(control)
    await control.updateComplete
    control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
      .shadowRoot!.querySelector<HTMLButtonElement>(".close")!.click()
    await control.updateComplete
    expect(control.shadowRoot!.querySelector("domeditor-insertion-menu")).toBeNull()
  })

  it("makes All allowed content exclusive in both directions", async () => {
    const initialState = makeState({ local: { version: 1, scope: "individual", permissions: ["insert"], add: ["user-snippet:quote"], items: [choices[2]] } })
    const control = await mount(initialState)
    const received = changes(control)
    await chooseFromPicker(control, "All allowed content")
    expect(received[0].config?.add).toEqual(["element:*"])
    expect(received[0].config?.items).toEqual([choices[0], choices[1]])
    control.state = { ...initialState, local: received[0].config }
    await control.updateComplete
    const menu = control.shadowRoot!.querySelector<InsertionMenu>("domeditor-insertion-menu")!
    expect(menu.filteredItems[0].id).toBe("element:*")
    expect(menu.shadowRoot!.querySelector(".item .icon-tabler-asterisk")).not.toBeNull()
    expect(menu.shadowRoot!.querySelectorAll('[aria-checked="true"]')).toHaveLength(1)
    await chooseFromPicker(control, "Sample widget")
    expect(received[1].config?.add).toEqual(["package-member:sample/widget"])
    expect(received[1].config?.items).toContainEqual(choices[3])
    expect(received[1].config?.add).not.toContain("package-member:*")
  })

  it("keeps inherited fields editable and disables all controls while locked", async () => {
    const inherited = await mount(makeState({ effective: inheritedConfig }))
    expect([...inherited.shadowRoot!.querySelectorAll<HTMLButtonElement>(".permission")].every((field) => !field.disabled)).toBe(true)
    inherited.remove()

    const local = await mount(makeState({ local: { ...inheritedConfig } }))
    local.disabled = true
    await local.updateComplete
    expect([...local.shadowRoot!.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>("input, select, button")].every((field) => field.disabled)).toBe(true)
  })

  it("disables the whole row without a supported target", async () => {
    const control = await mount(null)
    expect(control.shadowRoot!.querySelector("#access-summary")!.textContent).toBe("Access settings unavailable.")
    const received = changes(control)
    const buttons = [...control.shadowRoot!.querySelectorAll<HTMLButtonElement>("button")]
    expect(buttons.length).toBeGreaterThan(5)
    expect(buttons.every(button => button.disabled)).toBe(true)
    buttons.forEach(button => button.click())
    expect(received).toEqual([])
  })
})
