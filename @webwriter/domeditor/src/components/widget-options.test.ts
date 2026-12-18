// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {DomEditorToolbox} from "./toolbox"
import {RibbonDrawer} from "./ribbon-drawer"
import type {StyleCombobox} from "./style-combobox"
import type {RibbonButton} from "./ribbon-button"
import {isWidgetOptionsState, type WidgetActionState, type WidgetOptionGroupState, type WidgetOptionState, type WidgetOptionsState} from "../widget-options"

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals() })

async function mountToolbox() {
  const toolbox = new DomEditorToolbox()
  toolbox.showStyleToolbox = false
  document.body.append(toolbox)
  await toolbox.updateComplete
  toolbox.selectTool("Edit")
  return toolbox
}

const drawerFor = (toolbox: DomEditorToolbox) => toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[data-specialized="demo-controls"]')!
const settleChildren = async (root: ParentNode) => {
  await Promise.all(Array.from(root.querySelectorAll<HTMLElement>("style-combobox, ribbon-combobox, ribbon-button"), element =>
    (element as HTMLElement & {updateComplete?: Promise<unknown>}).updateComplete ?? Promise.resolve()))
}
const comboOption = (element: HTMLElement, selector = ".option") => element.shadowRoot!.querySelector<HTMLButtonElement>(selector)!
const widgetState = (options: Omit<WidgetOptionState, "attribute">[], actions: (Omit<WidgetActionState, "type"> & {type?: WidgetActionState["type"]})[] = [], groups?: WidgetOptionGroupState[]): WidgetOptionsState => ({
  path: [0], localName: "demo-controls", options: options.map(option => ({attribute: option.name, ...option})), actions: actions.map(action => ({type: "button", ...action})), ...(groups ? {groups} : {}),
})

describe("rich widget options drawer", () => {
  it("keeps all ungrouped fields in declaration order without a second disclosure", async () => {
    const toolbox = await mountToolbox()
    const names = ["width", "height", "x", "y", "angle"]
    toolbox.widgetOptions = widgetState(names.map(name => ({name, label: name, type: "number", value: 1})))
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    const inputs = drawer.querySelectorAll<HTMLInputElement>('.specialized-widget-primary input[type="number"]')
    expect(Array.from(inputs, input => input.getAttribute("aria-label"))).toEqual(names)
    expect(drawer.querySelector('[slot="more"] .widget-options')).toBeNull()
  })

  it("renders grouped controls, preserves typed values, and omits hidden options", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {name: "enabled", label: "Enabled", type: "switch", value: true, group: "general"},
      {name: "layout", label: "Layout", type: "radio", value: "wide", group: "general",
        choices: [{value: "wide", label: "Wide"}, {value: "compact", label: "Compact"}]},
      {name: "secret", label: "Secret", type: "text", value: "hidden", hidden: true, group: "general"},
    ], [], [{name: "general", label: "General", description: "Primary settings"}])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    const group = drawer.querySelector<HTMLElement>(".widget-option-group")!
    expect(group.textContent).toContain("Primary settings")
    expect(group.querySelector("details")).toBeNull()
    expect(group.querySelector<HTMLInputElement>('input[type="checkbox"][role="switch"]')?.checked).toBe(true)
    expect(group.querySelector('input[type="radio"]')).not.toBeNull()
    expect(drawer.textContent).not.toContain("Secret")

    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    const enabled = group.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    enabled.checked = false
    enabled.dispatchEvent(new Event("change", {bubbles: true}))
    const compact = group.querySelector<HTMLInputElement>('input[type="radio"][value="compact"]')!
    compact.checked = true
    compact.dispatchEvent(new Event("change", {bubbles: true}))
    expect(changes.mock.calls.map(([event]) => (event as CustomEvent).detail)).toEqual([
      {name: "enabled", value: false}, {name: "layout", value: "compact"},
    ])
  })

  it("uses sorted discrete values for ranges and shows the value unit", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {name: "spacing", label: "Spacing", type: "range", value: 5, steps: [10, 1, 5], unit: "px"},
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    const range = drawer.querySelector<HTMLInputElement>('input[type="range"]')!
    expect(range.min).toBe("0")
    expect(range.max).toBe("2")
    expect(range.value).toBe("1")
    expect(drawer.querySelector(".widget-option-unit")?.textContent).toContain("px")
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    range.value = "2"
    range.dispatchEvent(new Event("input", {bubbles: true}))
    expect(changes.mock.calls[0][0].detail).toEqual({name: "spacing", value: 10})
  })

  it("locks unavailable controls and renders group and action states", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {name: "locked", label: "Locked", type: "checkbox", value: true, disabled: true},
      {name: "fixed", label: "Fixed", type: "text", value: "initial", readOnly: true},
      {name: "invisible", label: "Invisible", type: "text", value: "x", hidden: true},
    ], [
      {name: "dangerous", label: "Dangerous", intent: "danger", confirm: "Really?"},
      {name: "pending", label: "Pending", busy: true, error: "Try again"},
      {name: "hidden-action", label: "Hidden action", hidden: true},
    ], [{name: "advanced", label: "Advanced", open: false}])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    expect(drawer.querySelector(".widget-option-group details[open]")).toBeNull()
    expect(drawer.querySelector<HTMLInputElement>('input[type="checkbox"]')?.disabled).toBe(true)
    expect(drawer.querySelector('input[readonly]')).not.toBeNull()
    expect(drawer.textContent).not.toContain("Invisible")
    expect(drawer.textContent).not.toContain("Hidden action")
    expect(drawer.querySelector('.widget-action-error[role="alert"]')?.textContent).toContain("Try again")
    expect(drawer.querySelector<HTMLButtonElement>('.widget-action[data-intent="danger"]')?.disabled).toBe(false)
    expect(drawer.querySelector<HTMLElement>('.widget-action[loading]')?.shadowRoot?.querySelector<HTMLButtonElement>(".main-button")?.disabled).toBe(true)

    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    drawer.querySelector<HTMLInputElement>('input[type="checkbox"]')!.dispatchEvent(new Event("change", {bubbles: true}))
    drawer.querySelector<HTMLInputElement>("input[readonly]")!.dispatchEvent(new Event("input", {bubbles: true}))
    expect(changes).not.toHaveBeenCalled()
    expect(drawer.querySelectorAll(".widget-action")).toHaveLength(2)
  })

  it("joins adjacent visible widget actions and shows icons only when requested", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([], [
      {name: "complete", label: "Complete DFA with sink", group: "editing", disabled: "Add a state first"},
      {name: "dfa", label: "Switch to DFA", group: "editing", buttonGroup: "type", hidden: true},
      {name: "nfa", label: "Switch to NFA", group: "editing", buttonGroup: "type"},
      {name: "pda", label: "Switch to PDA", group: "editing", buttonGroup: "type", icon: "Settings"},
      {name: "reset", label: "Reset", group: "editing"},
      {name: "separate", label: "Separate", group: "editing", buttonGroup: "type"},
      {name: "other", label: "Other", group: "advanced", buttonGroup: "type"},
    ], [{name: "editing", label: "Editing"}, {name: "advanced", label: "Advanced"}])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    await settleChildren(drawer)
    const buttons = Array.from(drawer.querySelectorAll<RibbonButton>(".widget-action"))
    expect(buttons.map(button => button.label)).toEqual(["Complete DFA with sink", "Switch to NFA", "Switch to PDA", "Reset", "Separate", "Other"])
    expect(buttons[0].shadowRoot!.querySelector(".button-icon")).toBeNull()
    expect(buttons[2].shadowRoot!.querySelector(".button-icon svg")).not.toBeNull()
    expect(drawer.querySelectorAll(".widget-action-group")).toHaveLength(1)
    const group = drawer.querySelector('.widget-action-group[role="group"]')!
    expect(Array.from(group.querySelectorAll(".widget-action"))).toEqual(buttons.slice(1, 3))
    expect(drawer.textContent).not.toContain("Add a state first")
    const complete = buttons[0].shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    const reason = buttons[0].shadowRoot!.querySelector('[role="tooltip"]')!
    expect(complete.getAttribute("aria-disabled")).toBe("true")
    expect(complete.getAttribute("aria-describedby")).toBe(reason.id)
    expect(reason.textContent).toBe("Add a state first")

    const changes = vi.fn()
    toolbox.addEventListener("widget-action", changes)
    complete.click()
    buttons[1].shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    expect(changes.mock.calls.map(([event]) => event.detail)).toEqual([{name: "nfa"}])
  })

  it("keeps interleaved fields, groups and actions in declaration order", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {order: 1, name: "x", label: "X", type: "text", value: "First"},
      {order: 4, name: "y", label: "Y", type: "text", value: "Second", group: "settings"},
      {order: 6, name: "z", label: "Z", type: "text", value: "Last"},
    ], [
      {order: 0, name: "start", label: "Start"},
      {order: 3, name: "add", label: "Add", group: "settings", buttonGroup: "items"},
      {order: 5, name: "remove", label: "Remove", group: "settings", buttonGroup: "items"},
      {order: 7, name: "finish", label: "Finish"},
    ], [{order: 2, name: "settings", label: "Settings", open: true}])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    await settleChildren(drawer)
    const primary = drawer.querySelector(".specialized-widget-primary")!
    const controls = Array.from(primary.querySelectorAll<HTMLInputElement | RibbonButton>("input, .widget-action"),
      item => item instanceof HTMLInputElement ? item.value : item.label)
    expect(controls).toEqual(["Start", "First", "Add", "Second", "Remove", "Last", "Finish"])
    expect(primary.querySelector(".widget-action-group")).toBeNull()
    const disclosure = primary.querySelector("details")!
    expect(disclosure.open).toBe(true)
    disclosure.open = false
    toolbox.widgetOptions = {...toolbox.widgetOptions!}
    await toolbox.updateComplete
    expect(drawerFor(toolbox).querySelector("details")!.open).toBe(false)
  })

  it("omits Advanced when a widget only has a primary option and grouped actions", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {name: "view", label: "View", type: "select", value: "tabs", choices: [{value: "tabs", label: "Tabs"}]},
    ], [
      {name: "add", label: "Add", buttonGroup: "items"},
      {name: "remove", label: "Remove", buttonGroup: "items"},
      {name: "duplicate", label: "Duplicate", buttonGroup: "items"},
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    expect(drawer.expandable).toBe(false)
    expect(drawer.querySelector('[slot="more"]')).toBeNull()
    expect(drawer.querySelectorAll(".specialized-widget-primary .widget-action")).toHaveLength(3)
  })

  it("confirms metadata actions and emits no event when confirmation is declined", async () => {
    const confirm = vi.fn()
    vi.stubGlobal("confirm", confirm)
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([], [
      {name: "dangerous", label: "Dangerous", intent: "danger", confirm: "Really?"},
      {name: "ordinary", label: "Ordinary"},
    ])
    await toolbox.updateComplete
    const actions = vi.fn()
    toolbox.addEventListener("widget-action", actions)
    confirm.mockReturnValueOnce(false).mockReturnValueOnce(true)
    const dangerous = () => drawerFor(toolbox).querySelector<HTMLElement>('.widget-action[data-intent="danger"]')!
    dangerous().shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    expect(confirm).toHaveBeenCalledWith("Really?")
    expect(actions).not.toHaveBeenCalled()
    dangerous().shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    drawerFor(toolbox).querySelector<HTMLElement>('.widget-action:not([data-intent])')!.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    expect(actions.mock.calls.map(([event]) => (event as CustomEvent).detail)).toEqual([
      {name: "dangerous", confirmed: true}, {name: "ordinary"},
    ])
  })

  it("keeps complete groups together and preserves a user's expanded state across refreshes", async () => {
    const toolbox = await mountToolbox()
    const groups = [{name: "advanced", label: "Advanced", open: false}]
    toolbox.widgetOptions = widgetState(
      Array.from({length: 5}, (_, i) => ({name: `field${i}`, label: `Field ${i}`, type: "text" as const, value: "value", group: "advanced"})),
      [{name: "reset", label: "Reset", group: "advanced", buttonGroup: "editing"},
        {name: "clear", label: "Clear", group: "advanced", buttonGroup: "editing"}], groups,
    )
    await toolbox.updateComplete
    const group = drawerFor(toolbox).querySelector(".widget-option-group")!
    const details = group.querySelector("details")!
    expect(details.open).toBe(false)
    expect(group.querySelectorAll("input")).toHaveLength(5)
    expect(group.querySelector<RibbonButton>(".widget-action")?.label).toBe("Reset")
    expect(group.querySelectorAll('.widget-action-group[role="group"] .widget-action')).toHaveLength(2)
    details.open = true
    toolbox.widgetOptions = {...toolbox.widgetOptions!, options: toolbox.widgetOptions!.options.map(option => ({...option, value: "updated"}))}
    await toolbox.updateComplete
    expect(drawerFor(toolbox).querySelector("details")).toBe(details)
    expect(details.open).toBe(true)
  })

  it("honors explicit segmented, input, and select hints instead of toolbox heuristics", async () => {
    const toolbox = await mountToolbox()
    const choices = [{value: "a", label: "A"}, {value: "b", label: "B"}]
    toolbox.widgetOptions = widgetState([
      {name: "alignment", label: "Alignment", type: "segmented", choices, value: "a"},
      {name: "count", label: "Count", type: "number", value: 3, min: 1, max: 10, unit: "px"},
      {name: "mode", label: "Mode", type: "select", choices, value: "a", disabled: true},
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    const buttons = drawer.querySelectorAll<HTMLButtonElement>(".widget-option-segmented button")
    expect(buttons[0].getAttribute("aria-pressed")).toBe("true")
    buttons[1].click()
    const input = drawer.querySelector<HTMLInputElement>('input[type="number"]')!
    input.value = "7"
    input.dispatchEvent(new Event("change"))
    const select = drawer.querySelector<StyleCombobox>("style-combobox")!
    await settleChildren(drawer)
    expect(select.disabled).toBe(true)
    expect(select.options.slice(1)).toEqual(choices)
    expect(changes.mock.calls.map(([event]) => event.detail)).toEqual([
      {name: "alignment", value: "b"}, {name: "count", value: 7},
    ])
  })

  it("formats duration values and validates edits as seconds", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {name: "duration", label: "Duration", type: "duration", value: 65.25, min: 0, max: 7200, step: 0.25} as WidgetOptionState,
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    const input = drawer.querySelector<HTMLInputElement>("input[data-duration]")!
    expect(input.value).toBe("1:05.25")
    expect(input.min).toBe("0")
    expect(input.max).toBe("7200")
    expect(input.step).toBe("0.25")
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)

    input.value = "2:03.5"
    input.dispatchEvent(new Event("change", {bubbles: true}))
    input.value = "1:02:03"
    input.dispatchEvent(new Event("change", {bubbles: true}))
    input.value = ""
    input.dispatchEvent(new Event("change", {bubbles: true}))
    expect(changes.mock.calls.map(([event]) => event.detail.value)).toEqual([123.5, 3723, null])

    for(const invalid of ["not a time", "-0:01"]) {
      input.value = invalid
      input.dispatchEvent(new Event("change", {bubbles: true}))
      expect(input.validity.valid).toBe(false)
    }
    expect(changes).toHaveBeenCalledTimes(3)

    input.value = "2:00:01"
    input.dispatchEvent(new Event("change", {bubbles: true}))
    expect(input.validity.valid).toBe(false)
    expect(changes).toHaveBeenCalledTimes(3)
  })

  it("renders a selectable tree from leaf choices and toggles only known descendants", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {name: "tree", label: "Tree", type: "tree", value: ["a", "unknown"], multiple: true,
        choices: [{value: "a", label: "A"}, {value: "b", label: "B"}],
        tree: [{label: "Group", children: [{label: "A", value: "a"}, {label: "Nested", children: [{label: "B", value: "b"}]}]}]} as WidgetOptionState,
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    const tree = drawer.querySelector(".widget-option-tree")!
    const branches = Array.from(tree.querySelectorAll("details"))
    expect(branches.map(details => details.open)).toEqual([false, false])
    const branch = tree.querySelector<HTMLInputElement>('input[data-tree-group="Group"]')!
    expect(branch.indeterminate).toBe(true)
    expect(tree.querySelector<HTMLInputElement>('input[data-value="a"]')?.checked).toBe(true)

    branch.checked = true
    branch.dispatchEvent(new Event("change", {bubbles: true}))
    expect(changes.mock.calls.at(-1)?.[0].detail).toEqual({name: "tree", value: ["a", "unknown", "b"]})
    const selectAll = tree.querySelector<HTMLInputElement>('input[data-tree-select-all]')!
    selectAll.checked = false
    selectAll.dispatchEvent(new Event("change", {bubbles: true}))
    expect(changes.mock.calls.at(-1)?.[0].detail).toEqual({name: "tree", value: ["unknown"]})

    branches[0].open = true
    const state = toolbox.widgetOptions!
    toolbox.widgetOptions = {...state, options: [{...state.options[0], value: ["unknown"]}]}
    await toolbox.updateComplete
    expect(Array.from(tree.querySelectorAll("details"), details => details.open)).toEqual([true, false])
  })

  it("shows missing references without silently changing the stored value", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {name: "source", label: "Source", type: "reference", value: "gone", referenceMissing: true,
        choices: [{value: "live", label: "Source #live"}]} as WidgetOptionState,
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    const select = drawer.querySelector<StyleCombobox>("style-combobox")!
    await settleChildren(drawer)
    expect(select.disabled).toBe(false)
    expect(select.options.map(option => option.value)).toEqual(["", "gone", "live"])
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    expect(changes).not.toHaveBeenCalled()
    select.shadowRoot!.querySelector<HTMLButtonElement>(".toggle")!.click()
    await select.updateComplete
    const missing = select.shadowRoot!.querySelector<HTMLButtonElement>('.option:disabled')
    expect(missing?.textContent).toContain("Missing reference: #gone")
    Array.from(select.shadowRoot!.querySelectorAll<HTMLButtonElement>(".option")).find(option => option.textContent?.includes("Source #live"))!.click()
    expect(changes.mock.calls.map(([event]) => event.detail)).toEqual([{name: "source", value: "live"}])
    select.shadowRoot!.querySelector<HTMLButtonElement>(".toggle")!.click()
    await select.updateComplete
    Array.from(select.shadowRoot!.querySelectorAll<HTMLButtonElement>(".option")).find(option => option.textContent?.includes("Default"))!.click()
    expect(changes.mock.calls.at(-1)?.[0].detail).toEqual({name: "source", value: null})
  })

  it("uses shared pickers with lock guards, multiple values, and validated numeric presets", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {name: "locked", label: "Locked", type: "select", value: "a", choices: [{value: "a", label: "A"}], readOnly: true},
      {name: "many", label: "Many", type: "select", value: ["a", "removed"], multiple: true, choices: [{value: "a", label: "A"}, {value: "b", label: "B"}]},
      {name: "size", label: "Size", type: "number", value: 2, min: 1, max: 4, steps: [1, 2, 4], unit: "px"},
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    await settleChildren(drawer)
    const combos = Array.from(drawer.querySelectorAll<StyleCombobox>("style-combobox"))
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    expect(combos[0].disabled).toBe(true)
    combos[0].dispatchEvent(new CustomEvent("combobox-change", {detail: {value: "x"}, bubbles: true, composed: true}))
    expect(drawer.querySelector(".widget-option-unit")?.textContent).toBe("px")
    combos[1].dispatchEvent(new CustomEvent("combobox-change", {detail: {value: "b", values: ["a", "removed", "b"]}, bubbles: true, composed: true}))
    expect(changes.mock.calls.map(([event]) => (event as CustomEvent).detail)).toEqual([{name: "many", value: ["a", "b"]}])
    await toolbox.updateComplete
    const size = drawerFor(toolbox).querySelector<HTMLInputElement>('input[type="number"]')!
    size.value = "99"
    size.dispatchEvent(new Event("change"))
    expect(changes).toHaveBeenCalledTimes(1)
    expect(changes.mock.calls[0][0].detail).toEqual({name: "many", value: ["a", "b"]})
  })

  it("shows removable tags and keeps the multiselect open while changing choices", async () => {
    const toolbox = await mountToolbox()
    const choices = [
      {value: "a", label: "Alpha"},
      {value: "b", label: "Beta"},
      {value: "c", label: "Gamma"},
      {value: "d", label: "Delta"},
      {value: "e", label: "Epsilon", disabled: true},
    ]
    toolbox.widgetOptions = widgetState([
      {name: "many", label: "Many", type: "select", value: ["a", "b", "c", "d"], multiple: true, choices},
      {name: "locked", label: "Locked", type: "select", value: ["a"], multiple: true, choices, readOnly: true},
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    await settleChildren(drawer)
    const [combo, locked] = drawer.querySelectorAll("style-combobox")
    const root = combo.shadowRoot!
    const input = root.querySelector("input")!
    const labels = () => [...root.querySelectorAll(".selection-tag-label")].map(tag => tag.textContent!.trim())
    const press = (key: string) => input.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, composed: true}))
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)

    expect(labels()).toEqual(["Alpha", "Beta", "Gamma", "Delta"])
    expect(drawer.querySelector('.field-clear[aria-label="Clear Many"]')).toBeNull()
    expect(locked.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Remove Alpha"]')!.disabled).toBe(true)
    root.querySelector<HTMLButtonElement>('[aria-label="Remove Alpha"]')!.click()
    await combo.updateComplete
    expect(labels()).toEqual(["Beta", "Gamma", "Delta"])
    expect(input.getAttribute("aria-expanded")).toBe("false")

    press("Enter")
    await combo.updateComplete
    expect(root.querySelector(".option[data-active]")?.textContent).toContain("Beta")
    press("End")
    await combo.updateComplete
    expect(root.querySelector(".option[data-active]")?.textContent).toContain("Delta")
    press(" ")
    await combo.updateComplete
    expect(labels()).toEqual(["Beta", "Gamma"])
    expect(root.querySelector(".option[data-active]")?.getAttribute("aria-selected")).toBe("false")
    const alpha = [...root.querySelectorAll<HTMLButtonElement>(".option")].find(option => option.textContent!.includes("Alpha"))!
    alpha.click()
    await combo.updateComplete
    expect(alpha.getAttribute("aria-selected")).toBe("true")
    expect(input.getAttribute("aria-expanded")).toBe("true")
    press("Escape")
    await combo.updateComplete
    expect(root.querySelector('[role="listbox"]')).toBeNull()
    expect(changes.mock.calls.map(([event]) => event.detail)).toEqual([
      {name: "many", value: ["b", "c", "d"]},
      {name: "many", value: ["b", "c"]},
      {name: "many", value: ["b", "c", "a"]},
    ])
  })

  it("routes color picks only through widget-option-change", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([{name: "tone", label: "Tone", type: "color", value: "#112233", swatches: ["#445566"]}])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    await settleChildren(drawer)
    const color = drawer.querySelector<HTMLElement>('ribbon-combobox[variant="color"]')!
    const widgetChanges = vi.fn()
    const ribbonChanges = vi.fn()
    toolbox.addEventListener("widget-option-change", widgetChanges)
    toolbox.addEventListener("ribbon-combobox-change", ribbonChanges)
    color.dispatchEvent(new CustomEvent("ribbon-combobox-change", {detail: {value: "#445566"}, bubbles: true, composed: true}))
    expect(widgetChanges.mock.calls[0][0].detail).toEqual({name: "tone", value: "#445566"})
    expect(ribbonChanges).not.toHaveBeenCalled()
  })

  it("checks native bounds and steps on number inputs", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([{name: "size", label: "Size", type: "number", value: 1, min: 0, max: 3, step: .25, unit: "px"}])
    await toolbox.updateComplete
    const input = drawerFor(toolbox).querySelector<HTMLInputElement>('input[type="number"]')!
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    for(const value of [".6", "-1", "4"]) {
      input.value = value
      input.dispatchEvent(new Event("change"))
    }
    expect(changes).not.toHaveBeenCalled()
    input.value = ".75"
    input.dispatchEvent(new Event("change"))
    expect(changes.mock.calls[0][0].detail).toEqual({name: "size", value: .75})
  })

  it("closes an open widget picker when menus are dismissed", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([{name: "layout", label: "Layout", type: "select", value: "a", choices: [{value: "a", label: "A"}]}])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    await settleChildren(drawer)
    const combo = drawerFor(toolbox).querySelector<StyleCombobox>("style-combobox")!
    combo.shadowRoot!.querySelector<HTMLButtonElement>(".toggle")!.click()
    await combo.updateComplete
    expect(combo.hasAttribute("popup-open")).toBe(true)
    toolbox.dismissMenus()
    await combo.updateComplete
    expect(combo.hasAttribute("popup-open")).toBe(false)
  })

  it("clears number and reference widget values while guarding locked fields", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([
      {name: "size", label: "Size", type: "number", value: 3, min: 1, max: 5},
      {name: "source", label: "Source", type: "reference", value: "live", choices: [{value: "live", label: "Live"}]},
      {name: "fixed", label: "Fixed", type: "text", value: "keep", readOnly: true},
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    const clear = (label: string) => drawer.querySelector<HTMLButtonElement>(`.field-clear[aria-label="Clear ${label}"]`)!
    expect(clear("Size").disabled).toBe(false)
    clear("Size").click()
    clear("Source").click()
    expect(clear("Fixed").disabled).toBe(true)
    clear("Fixed").click()
    expect(changes.mock.calls.map(([event]) => (event as CustomEvent).detail)).toEqual([
      {name: "size", value: null}, {name: "source", value: null},
    ])
  })

  it("keeps file action metadata in the action button and emits only the method name", async () => {
    const toolbox = await mountToolbox()
    toolbox.widgetOptions = widgetState([], [
      {name: "import", label: "Import", type: "file", accept: ".ggb", multiple: true},
    ])
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    expect(drawer.querySelector('input[type="file"]')).toBeNull()
    const action = drawer.querySelector<HTMLElement>("ribbon-button.widget-action")!
    const events = vi.fn()
    toolbox.addEventListener("widget-action", events)
    await settleChildren(drawer)
    action.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    expect(events.mock.calls[0][0].detail).toEqual({name: "import"})
    expect(events.mock.calls[0][0].detail).not.toHaveProperty("files")
  })

  it("validates and renders media widget options using ww-request-media and clear", async () => {
    const valid = widgetState([
      {name: "poster", label: "Poster", type: "media", media: "image", accept: ".png,image/png", value: "https://example.com/a.png"},
    ])
    expect(isWidgetOptionsState(valid)).toBe(true)
    expect(isWidgetOptionsState({
      ...valid,
      options: [{...valid.options[0], media: "invalid"}],
    })).toBe(false)

    const toolbox = await mountToolbox()
    toolbox.widgetOptions = valid
    await toolbox.updateComplete
    const drawer = drawerFor(toolbox)
    const input = drawer.querySelector<HTMLInputElement>('.widget-option-media input[type="url"]')!
    expect(input.value).toBe("https://example.com/a.png")
    const changes = vi.fn()
    toolbox.addEventListener("widget-option-change", changes)
    toolbox.addEventListener("ww-request-media", event => {
      event.preventDefault()
      ;(event as CustomEvent<{media?: string, accept?: string, resolve: (url: string | null) => void}>).detail
        .resolve("https://example.com/picked.png")
    })

    drawer.querySelector<HTMLButtonElement>(".widget-option-media-pick")!.click()
    await Promise.resolve()
    drawer.querySelector<HTMLButtonElement>(".widget-option-media-clear")!.click()
    expect(changes.mock.calls.map(([event]) => (event as CustomEvent).detail)).toEqual([
      {name: "poster", value: "https://example.com/picked.png"},
      {name: "poster", value: null},
    ])
  })

})
