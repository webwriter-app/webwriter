// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {SelectionFeature} from "./features/selection"
import {ManipulationFeature} from "./features/manipulation"
import {$} from "./utility"
import {DOMEditor} from "./domeditor"
import {mountDistributionReader} from "./distribution-reader"
import {installInsert} from "./distribution-reader-actions"
import {writeDistributionConfig} from "./distribution-dom"
import {emptyDistributionConfig} from "./distribution.js"
import {mathElement} from "./math"
import {registerFrameArtifacts} from "./editor-artifacts"
import type {ShapeKeyboard} from "./components/shape-keyboard"
import type {MathKeyboard} from "./components/math-keyboard"
import type {LinkKeyboard} from "./components/link-keyboard"
import type {RibbonButton} from "./components/ribbon-button"
import type {RibbonDrawer} from "./components/ribbon-drawer"
import type {DistributionConfig} from "./distribution.js"
import type {DistributionReaderContext} from "./distribution-reader"

let context: DistributionReaderContext | null = null
let rootId = ""
const waitForReady = async (context: DistributionReaderContext, element: Element) => {
  for(let attempt = 0; attempt < 50 && !context.allows("edit", element); attempt++) {
    await new Promise<void>(resolve => setTimeout(resolve, 0))
  }
  expect(context.allows("edit", element), context.controls.parentElement?.querySelector("[role=status]")?.textContent ?? "Reader not initialized").toBe(true)
  for(let attempt = 0; attempt < 50 && !context.editor; attempt++) await new Promise<void>(resolve => setTimeout(resolve, 0))
  expect(context.editor, context.controls.parentElement?.querySelector("[role=status]")?.textContent).not.toBeNull()
}
const button = (context: DistributionReaderContext, label: string) =>
  Array.from(context.controls.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent === label)!
const pointerDown = (target: Element) => {
  const event = new PointerEvent("pointerdown", {bubbles: true, cancelable: true, composed: true})
  target.dispatchEvent(event)
  return event
}
const click = (target: Element, detail = 0) => {
  const event = new MouseEvent("click", {bubbles: true, cancelable: true, composed: true, detail})
  target.dispatchEvent(event)
  return event
}
const config = (permissions: DistributionConfig["permissions"], add: string[] = [], items: DistributionConfig["items"] = []) => ({
  ...emptyDistributionConfig(), permissions, add, items,
})
const at = (target: string, policy: DistributionConfig) => ({target, policy})
const setup = (markup: string, permissions: DistributionConfig["permissions"] = ["edit", "style", "delete", "insert"], extraConfigs: ReturnType<typeof at>[] = [], widgets: import("./schema").WidgetSchemaDefinition[] = [], layout?: "canvas" | "slides" | "board", item = {id: "element:span", label: "Approved span", html: '<span data-approved="yes">Approved</span>'}) => {
  rootId = `reader-${crypto.randomUUID()}`
  document.designMode = "off"
  document.head.replaceChildren()
  document.body.replaceChildren()
  if(document.body.shadowRoot) document.body.shadowRoot.replaceChildren()
  document.documentElement.id = rootId
  document.body.removeAttribute("class")
  document.body.removeAttribute("style")
  document.body.innerHTML = markup
  if(layout) document.body.className = `ww-${layout}`
  writeDistributionConfig(document.body, config(permissions, [item.id], [item]))
  for(const {target: targetId, policy} of extraConfigs) {
    const target = document.getElementById(targetId)!
    writeDistributionConfig(target, policy)
  }
  context = mountDistributionReader(document, {widgets})
  expect(context).not.toBeNull()
  installInsert(context!)
  return {context: context!, item}
}

beforeEach(() => {
  context = null
  document.designMode = "off"
  document.head.replaceChildren()
  document.body.replaceChildren()
  if(document.body.shadowRoot) document.body.shadowRoot.replaceChildren()
})

afterEach(() => {
  context?.destroy()
  context = null
  document.head.replaceChildren()
  document.body.replaceChildren()
  if(document.body.shadowRoot) document.body.shadowRoot.replaceChildren()
  document.documentElement.removeAttribute("id")
  document.body.removeAttribute("class")
  document.body.removeAttribute("style")
  document.designMode = "off"
})

describe("distribution reader runtime", () => {
  it("uses the supplied offline copy and preserves palette recipes and document language", async () => {
    const previousLanguage = document.documentElement.getAttribute("lang")
    document.documentElement.lang = "en-US"
    try {
      document.body.innerHTML = '<p id="editable">Author text</p>'
      const item = {id: "element:span", label: "Reader palette", html: "<span>Insert elements</span>"}
      writeDistributionConfig(document.body, config(["edit", "insert"], [item.id], [item]))
      const authoredConfig = document.body.outerHTML
      context = mountDistributionReader(document, {}, {
        "Insert elements": "Add approved content",
        "Insertable elements": "Approved elements",
        "Reader palette": "Available recipes",
        "Insert": "Add selection",
      })!
      installInsert(context)
      await waitForReady(context, document.querySelector("#editable")!)
      expect(context.controls.parentElement?.getAttribute("aria-label")).toBe("Add approved content")
      expect(context.controls.getAttribute("aria-label")).toBe("Approved elements")
      const picker = context.controls.querySelector<HTMLSelectElement>("select")!
      expect(picker.getAttribute("aria-label")).toBe("Available recipes")
      expect(picker.options[0].textContent).toBe(item.label)
      expect(picker.options[0].value).toBe(item.id)
      expect(button(context, "Add selection")).toBeDefined()
      expect(document.body.outerHTML).toBe(authoredConfig)
      expect(document.documentElement.lang).toBe("en-US")
    }
    finally {
      if(previousLanguage === null) document.documentElement.removeAttribute("lang")
      else document.documentElement.lang = previousLanguage
    }
  })

  it("uses the actual editing features and appendix affordances without a separate select switch or text dialog", async () => {
    const {context} = setup('<p id="editable">Before<!--keep--></p><x-widget><button id="widget-action">Widget action</button></x-widget>')
    const paragraph = document.querySelector<HTMLParagraphElement>("#editable")!
    await waitForReady(context, paragraph)
    expect(context.editor!.features.selection).toBeInstanceOf(SelectionFeature)
    expect(context.editor!.features.manipulation).toBeInstanceOf(ManipulationFeature)
    expect(button(context, "Select")).toBeUndefined()
    expect(button(context, "Edit text")).toBeUndefined()
    expect(button(context, "Delete")).toBeUndefined()
    expect(document.body.shadowRoot!.querySelector(".◆distribution-outline")).toBeNull()
    context.editor!.features.selection.selectElement(paragraph)
    expect(context.selected()).toBe(paragraph)
    const overlay = context.editor!.features.transformation.overlay
    expect(overlay.getRootNode()).toBe(document.body.shadowRoot)
    expect(overlay.querySelector<HTMLButtonElement>('[aria-label="Delete"]')!.hidden).toBe(false)
    expect(overlay.querySelector<HTMLButtonElement>('[aria-label="Move"]')!.hidden).toBe(true)
    const comment = paragraph.childNodes[1]
    $.move(paragraph.firstChild!, 3)
    context.editor!.features.selection.processSelection()
    paragraph.dispatchEvent(new MouseEvent("mousedown", {bubbles: true, composed: true}))
    expect(document.designMode).toBe("on")
    const input = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "!"})
    paragraph.dispatchEvent(input)
    expect(input.defaultPrevented).toBe(false)
    ;(paragraph.firstChild as Text).insertData(3, "!")
    paragraph.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText", data: "!"}))
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(paragraph.textContent).toBe("Bef!ore")
    expect(paragraph.childNodes[1]).toBe(comment)
    expect(comment.nodeValue).toBe("keep")
    expect(click(document.querySelector("#widget-action")!).defaultPrevented).toBe(false)
    context.destroy()
    expect(document.designMode).toBe("off")
    expect(document.body.shadowRoot!.querySelector('[part~="transform-overlay"]')).toBeNull()
    expect(document.body.querySelector('[class*="◆"]')).toBeNull()
    expect(Array.from(document.body.shadowRoot!.children).map(element => element.localName)).toEqual(["slot"])
  })

  it("clears editor ranges and frames on a denied press even if the browser keeps the old selection", async () => {
    const {context} = setup('<p id="editable">Editable</p><p id="locked">Locked</p>', [],
      [at("editable", config(["edit", "style"]))])
    const editable = document.getElementById("editable")!, locked = document.getElementById("locked")!
    await waitForReady(context, editable)
    const editor = context.editor!
    const {selection, transformation} = editor.features
    const panel = editor.appendix.querySelector<HTMLElement>("dom-editor-reader-toolbox")!
    selection.selectElement(editable)
    await refreshTools()
    expect(panel.hidden).toBe(false)
    expect(pointerDown(locked).defaultPrevented).toBe(false)
    expect(document.getSelection()?.rangeCount).toBe(0)
    expect(selection.selectedOrCapturedElement).toBeNull()
    expect(context.selected()).toBeNull()
    expect(transformation.target).toBeFalsy()
    expect(panel.hidden).toBe(true)
    // A field in the toolbox may already have taken over the native range.
    selection.selectElement(editable)
    $.selectRanges([])
    expect(transformation.target).toBe(editable)
    pointerDown(locked)
    expect(transformation.target).toBeFalsy()
    // A native click in the page margin can place a caret in the nearest paragraph.
    pointerDown(document.body)
    $.move(editable.firstChild!, 0)
    click(document.body, 1)
    expect(context.selected()).toBeNull()
    expect(document.getSelection()?.rangeCount).toBe(0)
    // Keep a native range the reader dragged to copy protected text.
    pointerDown(locked)
    $.selectRange(locked.firstChild!, 0, locked.firstChild!, 6)
    click(locked, 1)
    expect(document.getSelection()?.toString()).toBe("Locked")
  })

  it.each(["move", "delete"] as const)("dismisses a %s selection on keyboard activation of a protected control", async permission => {
    const {context} = setup('<p id="target">Selectable</p><input type="checkbox">', [], [at("target", config([permission]))])
    await vi.waitFor(() => expect(context.editor).not.toBeNull())
    const {selection, transformation} = context.editor!.features
    const target = document.querySelector("p")!, control = document.querySelector("input")!
    selection.selectElement(target)
    expect(selection.selectedOrCapturedElement).toBe(target)
    control.focus()
    control.click()
    expect(control.checked).toBe(true)
    expect(document.activeElement).toBe(control)
    expect(selection.selectedOrCapturedElement).toBeNull()
    expect(transformation.target).toBeFalsy()
    expect(document.designMode).toBe("off")
  })

  it("dismisses table and empty list selections on a press outside their region", async () => {
    const {context} = setup('<div id="region"><table><tbody><tr><td>A</td><td>B</td></tr></tbody></table><ul></ul></div><p>Locked</p>',
      [], [at("region", config(["edit"]))])
    await waitForReady(context, document.querySelector("table")!)
    const {table, selection} = context.editor!.features
    const [a, b] = document.querySelectorAll("td")
    const locked = document.querySelector("p")!
    table.selectCells(a, b)
    expect(table.hasCellSelection).toBe(true)
    pointerDown(locked)
    expect(table.hasCellSelection).toBe(false)
    $.move(document.querySelector("ul")!)
    selection.processSelection()
    const marker = context.editor!.appendix.querySelector('[part~="virtual-list-item"]')!
    expect(marker.getAttribute("part")).not.toContain("virtual-list-item-hidden")
    pointerDown(locked)
    expect(marker.getAttribute("part")).toContain("virtual-list-item-hidden")
  })

  it("does not revive a dismissed selection when restoring a protected region", async () => {
    const {context} = setup('<p>Editable</p><p id="locked">Locked</p>', ["edit", "style"], [at("locked", config([]))])
    const [editable, locked] = document.querySelectorAll("p")
    await waitForReady(context, editable)
    context.editor!.features.selection.selectElement(editable)
    expect(context.mutate(() => { editable.style.color = "red" }, editable)).toBe(true)
    pointerDown(locked)
    click(locked)
    expect(context.selected()).toBeNull()
    locked.textContent = "Rejected"
    await refreshTools()
    expect(locked.textContent).toBe("Locked")
    expect(context.selected()).toBeNull()
    expect(document.getSelection()?.rangeCount).toBe(0)
  })

  it("releases a captured picture when a read-only control is pressed and leaves the control native", async () => {
    const {context} = setup('<picture><img></picture><div id="locked"><input type="checkbox"></div>', ["edit", "style"],
      [at("locked", config([]))])
    const picture = document.querySelector("picture")!, field = document.querySelector("input")!
    await waitForReady(context, picture)
    const {selection, media, transformation} = context.editor!.features
    selection.captureElement(picture)
    media.refreshPlaceholder()
    await refreshTools()
    expect(media.placeholder.target).toBe(picture)
    expect(selection.captureSelectedElement).toBe(picture)
    expect(pointerDown(field).defaultPrevented).toBe(false)
    field.focus()
    field.click()
    await refreshTools()
    expect(field.checked).toBe(true)
    expect(document.activeElement).toBe(field)
    expect(selection.captureSelectedElement).toBeNull()
    expect(transformation.target).toBeFalsy()
    expect(media.placeholder.target).toBeNull()
    expect(context.selected()).toBeNull()
  })

  it("enters an editable graphic from locked text on the first press and keeps its keyboard in the appendix", async () => {
    const {context} = setup('<p>Locked</p><svg id="drawing" viewBox="0 0 640 300"></svg><svg id="locked"></svg>',
      [], [at("drawing", config(["edit"]))])
    const drawing = document.querySelector("#drawing")!
    await waitForReady(context, drawing)
    const {selection} = context.editor!.features
    const appendix = context.editor!.appendix
    $.move(document.querySelector("p")!.firstChild!, 0)
    const press = (target: Element) => {
      for(const type of ["pointerdown", "pointerup"]) target.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", button: 0, isPrimary: true,
      }))
    }
    press(drawing)
    expect(selection.captureSelectedElement).toBe(drawing)
    const keys = appendix.querySelector<ShapeKeyboard>("dom-editor-shape-keyboard")!
    expect(keys).toBeTruthy()
    expect(document.body.querySelector("dom-editor-shape-keyboard")).toBeNull()
    await keys.updateComplete
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Tab", code: "Tab", bubbles: true, cancelable: true}))
    await keys.updateComplete
    expect(keys.activePage).toBe("Advanced")
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Tab", code: "Tab", shiftKey: true, bubbles: true, cancelable: true}))
    await keys.updateComplete
    click(keys.shadowRoot!.querySelector(".close")!)
    expect(keys.hidden).toBe(true)
    click(keys.parentElement!.querySelector("button")!)
    expect(keys.hidden).toBe(false)
    click(keys.shadowRoot!.querySelector("button.key")!)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(drawing.querySelector("text")?.textContent).toBe("Text")
    expect(selection.captureSelectedElement).toBe(drawing)
    press(document.querySelector("#locked")!)
    expect(selection.captureSelectedElement).toBeNull()
    expect(appendix.querySelector("dom-editor-shape-keyboard")).toBeNull()
  })

  it.each(["default", "disabled", "protected", "block"])("deletes only permitted inline formatting under Edit (%s)", async mode => {
    const formula = mathElement("math", mathElement("mrow", mathElement("mi", "x")))
    if(mode === "block") formula.setAttribute("display", "block")
    const paragraph = document.createElement("p")
    paragraph.append("Before ", formula, " after")
    document.body.append(paragraph)
    document.documentElement.id = crypto.randomUUID()
    writeDistributionConfig(paragraph, {...config(["edit"]), ...(mode === "disabled" ? {marks: ["b"]} : {})})
    if(mode === "protected") writeDistributionConfig(formula, config(["edit"]))
    context = mountDistributionReader(document)!
    await waitForReady(context, paragraph)
    expect(context.allows("delete", formula)).toBe(false)
    $.selectElement(formula)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true}))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(formula.isConnected).toBe(mode !== "default")
    expect(paragraph.querySelector("math")).toBe(mode === "default" ? null : formula)
    expect(paragraph.textContent).toBe(mode === "default" ? "Before  after" : "Before x after")
    if(mode !== "default") {
      $.selectElement(formula)
      expect(context.editor!.features.math.execute("keyboard:delete:backward")).toBe(false)
      expect(formula.isConnected).toBe(true)
    }
  })

  it("routes an editable formula's keyboard to its native caret without granting document insertion", async () => {
    const formula = mathElement("math", mathElement("mrow", mathElement("mi", "x")))
    formula.setAttribute("display", "block")
    document.documentElement.id = crypto.randomUUID()
    document.head.innerHTML = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-preview' 'strict-dynamic'"><script nonce="preview"></script>`
    document.body.append(formula)
    writeDistributionConfig(formula, config(["edit"]))
    context = mountDistributionReader(document)!
    await waitForReady(context, formula)
    // The preview bridge may not register the frame's scripts until the reader is ready.
    registerFrameArtifacts(document)
    $.move(formula.querySelector("mi")!.firstChild!, 1)
    context.editor!.features.selection.captureElement(formula, {preserveNativeSelection: true})
    context.editor!.postSelectionPath()
    const keys = context.editor!.appendix.querySelector<MathKeyboard>("dom-editor-math-keyboard")!
    expect(keys).toBeTruthy()
    await keys.updateComplete
    click(keys.shadowRoot!.querySelector('button[aria-label="7"]')!)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(formula.textContent).toBe("x7")
    expect(context.editor!.features.selection.captureSelectedElement).toBe(formula)
    expect(context.allows("insert", formula)).toBe(false)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true}))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(formula.textContent).toBe("x")
    expect(formula.isConnected).toBe(true)
  })

  const refreshTools = async () => {
    document.dispatchEvent(new Event("selectionchange"))
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  async function openTools(reader: DistributionReaderContext, target: Element) {
    await waitForReady(reader, target)
    $.selectExactElement(target)
    reader.editor!.features.selection.processSelection()
    await refreshTools()
    const host = reader.editor!.appendix.querySelector<HTMLElement>("dom-editor-reader-toolbox")!
    expect(host.hidden).toBe(false)
    const panel = host.shadowRoot!
    click(panel.querySelector("header button")!)
    await refreshTools()
    return {host, panel}
  }

  it("shows Edit only for element and capture selections, including when the same element stays current", async () => {
    const {context} = setup('<p>Before</p><p>After</p><table><tbody><tr><td>Cell</td><td>Next</td></tr></tbody></table><math display="block"><mi>x</mi></math>')
    const p = document.querySelector("p")!
    const {host, panel} = await openTools(context, p)
    const {selection, table} = context.editor!.features
    $.move(p.firstChild!, 1)
    await refreshTools()
    expect(host.hidden).toBe(true)
    expect(panel.querySelector("#panel")).toBeNull()
    $.selectRange(p.firstChild!, 0, p.firstChild!, p.textContent!.length)
    await refreshTools()
    expect(host.hidden).toBe(true)
    const [first, second] = document.querySelectorAll("td")
    table.selectCells(first, second)
    await refreshTools()
    expect(host.hidden).toBe(true)
    table.clearCellSelection(false)
    selection.captureElement(document.querySelector("math")!)
    await refreshTools()
    expect(host.hidden).toBe(false)
    expect(panel.querySelector("header button")?.getAttribute("aria-expanded")).toBe("false")
    selection.clearElementTargets()
    $.move(p.firstChild!, 2)
    await refreshTools()
    expect(host.hidden).toBe(true)
  })

  it("distinguishes a selected section from an explicit selection of its element", async () => {
    const {context} = setup("<blockquote><p>Quote</p></blockquote>")
    const quote = document.querySelector("blockquote")!
    const {host} = await openTools(context, quote)
    const selection = context.editor!.features.selection
    expect(selection.selectSectionElement(quote)).toBe(true)
    expect(selection.selectedSectionElement).toBe(quote)
    expect(selection.selectedOrCapturedElement).toBeNull()
    expect(host.hidden).toBe(true)
  })

  it("hides Edit for a multi-element canvas selection and restores it for a single element", async () => {
    const {context} = setup('<p style="position: absolute">First</p><p style="position: absolute">Second</p>',
      ["edit", "style"], [], [], "canvas")
    const [first, second] = document.querySelectorAll("p")
    const {host} = await openTools(context, first)
    $.selectElements([first, second])
    await refreshTools()
    expect($.isMultiElementSelection).toBe(true)
    expect(host.hidden).toBe(true)
    $.selectExactElement(second)
    await refreshTools()
    expect(host.hidden).toBe(false)
  })

  it("opens element controls from a permitted hover border when the previous caret was locked", async () => {
    const {context} = setup('<p>Locked</p><p id="editable">Target</p>', [], [at("editable", config(["edit", "style"]))])
    const [locked, editable] = document.querySelectorAll("p")
    await waitForReady(context, editable)
    $.move(locked.firstChild!, 1)
    await refreshTools()
    vi.spyOn(editable, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 200, 30))
    for(const type of ["pointerover", "pointermove"]) editable.dispatchEvent(new PointerEvent(type, {
      bubbles: true, clientX: 75, clientY: 28,
    }))
    const border = context.editor!.features.selection.hoverCaret!
    expect(border.getAttribute("part")).toContain("hover-caret-selectable")
    // The invisible hit area must not extend over an adjacent locked paragraph.
    expect(border.style.getPropertyValue("--hover-border-outset")).toBe("0px")
    expect(border.style.getPropertyValue("--hover-border-width")).toBe("4px")
    border.dispatchEvent(new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true}))
    click(document.body, 1)
    await refreshTools()
    expect(document.designMode).toBe("on")
    expect($.selectedElement).toBe(editable)
    expect(context.editor!.appendix.querySelector<HTMLElement>("dom-editor-reader-toolbox")!.hidden).toBe(false)
  })

  it("uses the shared Edit drawers for the permitted selection and drops stale commands", async () => {
    const {context} = setup('<p>Before</p><p id="locked">Locked</p><p>After</p>',
      ["edit", "style"], [at("locked", config([]))])
    const [before, locked, after] = document.querySelectorAll("p")
    const {host, panel} = await openTools(context, before)
    const styles = panel.querySelector("element-style-editor[show-presets]")!
    expect(panel.querySelector('ribbon-drawer[data-specialized="p"]')).toBeTruthy()
    expect(panel.querySelector("distribution-controls, element-attribute-editor, document-theme-options")).toBeNull()
    const apply = (property: string, mutation: string) => styles.dispatchEvent(new CustomEvent("element-style-change",
      {bubbles: true, composed: true, detail: {property, mutation}}))
    apply("color", "red")
    await refreshTools()
    expect(before.style.color).toBe("red")
    expect($.selectedElement).toBe(before)
    apply("position", "fixed")
    expect(before.style.position).toBe("")
    $.selectRange(before.firstChild!, 2, after.firstChild!, 1)
    apply("color", "green")
    await refreshTools()
    expect(host.hidden).toBe(true)
    expect(before.style.color).toBe("red")
    expect(locked.getAttribute("style")).toBeNull()
    expect(after.getAttribute("style")).toBeNull()
    context.editor!.features.selection.selectElement(before)
    await refreshTools()
    expect(host.hidden).toBe(false)
    expect(panel.querySelector("header button")?.getAttribute("aria-expanded")).toBe("false")
    click(panel.querySelector("header button")!)
    await refreshTools()
    const stale = panel.querySelector("element-style-editor[show-presets]")!
    const replacement = before.cloneNode(true) as HTMLElement
    before.replaceWith(replacement)
    context.editor!.features.selection.selectElement(replacement)
    stale.dispatchEvent(new CustomEvent("element-style-change", {bubbles: true, detail: {property: "color", mutation: "blue"}}))
    expect(replacement.style.color).toBe("red")
    expect(document.body.innerHTML).not.toContain("dom-editor-reader-toolbox")
    expect(context.editor!.toHTML(true, false)).not.toContain("dom-editor-reader-toolbox")
    context.destroy()
    expect(host.isConnected).toBe(false)
  })

  it("undoes and redoes a toolbox style inside a local grant without touching its siblings", async () => {
    const {context} = setup('<p>Before</p><p id="editable">Target</p><p>After</p>', [],
      [at("editable", config(["edit", "style"]))])
    const [before, target, after] = document.querySelectorAll("p")
    const {panel} = await openTools(context, target)
    const styles = panel.querySelector("element-style-editor[show-presets]")!
    styles.dispatchEvent(new CustomEvent("element-style-change", {
      bubbles: true, composed: true, detail: {styles: {color: "red", "background-color": "white"}},
    }))
    await refreshTools()
    expect(target.style.color).toBe("red")
    expect(target.style.backgroundColor).toBe("white")
    const styled = target.outerHTML
    context.editor!.doc.undo()
    await refreshTools()
    expect(target.style.color).toBe("")
    expect(target.style.backgroundColor).toBe("")
    expect(context.editor!.doc.canRedo).toBe(true)
    context.editor!.doc.redo()
    await refreshTools()
    expect(target.outerHTML).toBe(styled)
    expect(before.outerHTML).toBe("<p>Before</p>")
    expect(after.outerHTML).toBe("<p>After</p>")
    expect(context.allows("edit", target)).toBe(true)
    expect(context.allows("edit", after)).toBe(false)
  })

  it("exposes only options for raw edit, and no ancestor outside a nested grant", async () => {
    const {context} = setup('<figure><blockquote id="quote">Quote</blockquote><figcaption>Caption</figcaption></figure><p>Private</p>',
      [], [at("quote", config(["edit"]))])
    const quote = document.querySelector("blockquote")!
    const {host, panel} = await openTools(context, quote)
    expect(panel.querySelector("element-style-editor, header select")).toBeNull()
    const field = panel.querySelector<HTMLInputElement>("input")!
    field.value = "example.org"
    field.dispatchEvent(new Event("change"))
    await refreshTools()
    expect(quote.getAttribute("cite")).toBe("https://example.org")
    expect(quote.hasAttribute("style")).toBe(false)
    $.move(document.querySelector("figcaption")!.firstChild!, 1)
    await refreshTools()
    expect(host.hidden).toBe(true)
  })

  it("keeps local heading shells, but allows changing the level inside an editable parent", async () => {
    const {context} = setup('<h2 id="heading">Heading</h2><h2 id="local">Local</h2>', ["edit", "style"],
      [at("local", config(["edit", "style"]))])
    const {panel} = await openTools(context, document.querySelector("#heading")!)
    click(panel.querySelector('button[aria-label="Heading 3"]')!)
    await refreshTools()
    expect(document.querySelector("h3#heading")?.textContent).toBe("Heading")
    const local = document.querySelector("#local")!
    context.editor!.features.selection.selectElement(local)
    await refreshTools()
    if(panel.querySelector("header button[aria-expanded=false]")) click(panel.querySelector("header button")!)
    await refreshTools()
    expect(panel.querySelector('ribbon-drawer[data-specialized="h2"]')).toBeTruthy()
    expect(panel.querySelector(".heading-level")).toBeNull()
    $.move(local.firstChild!, 2)
    local.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    await refreshTools()
    expect(local.querySelector("br")).toBeTruthy()
    expect(local.textContent).toBe("Local")
    expect(local.isConnected).toBe(true)
    expect(context.allows("edit", local)).toBe(true)
    expect(document.body.children).toHaveLength(2)
  })

  it("preserves temporary disclosure toggles while only Edit can change the authored default", async () => {
    const {context} = setup('<details><summary>Title</summary><p>Body</p></details><details id="locked" open><summary>Read</summary><p>More</p></details>',
      ["edit", "style"], [at("locked", config([]))])
    const [editable, locked] = document.querySelectorAll("details")
    const {panel} = await openTools(context, editable)
    editable.open = true
    locked.open = false
    await refreshTools()
    expect(locked.open).toBe(false)
    expect(editable.open).toBe(true)
    expect(context.editor!.toHTML(true, false)).toContain("<details><summary>Title")
    expect(context.controls.parentElement!.querySelector("[role=status]")!.textContent).not.toContain("not permitted")
    const toggle = panel.querySelector<HTMLInputElement>(".details-open-default input")!
    expect(toggle.checked).toBe(false)
    toggle.checked = true
    toggle.dispatchEvent(new Event("change"))
    await refreshTools()
    expect(context.editor!.toHTML(true, false)).toMatch(/<details open(?:="")?><summary>Title/)
    expect(locked.open).toBe(false)
  })

  it("uses the actual range for text edits, including nested overrides", async () => {
    const {context} = setup('<blockquote id="quote">Text <b id="denied">locked</b></blockquote><p><em id="inline">Mark</em></p>',
      [], [at("quote", config(["edit"])), at("denied", config([])), at("inline", config(["edit"]))])
    const quote = document.querySelector("blockquote")!
    await waitForReady(context, quote)
    for(const element of [quote, document.querySelector("em")!, document.querySelector("b")!]) {
      $.move(element.firstChild!, 1)
      const allowed = element.id !== "denied"
      expect(context.editor!.allowsSelection("edit")).toBe(allowed)
      expect(context.selected()).toBe(allowed ? element : null)
      const typing = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "X"})
      element.dispatchEvent(typing)
      expect(typing.defaultPrevented).toBe(!allowed)
    }
  })

  const figureItem = {id: "element:figure", label: "Figure", html: "<figure></figure>"}

  it.each([
    {name: "Edit alone", insert: false, item: figureItem},
    {name: "Add to for another element", insert: true, item: {id: "element:p", label: "Paragraph", html: "<p></p>"}},
    {name: "a different template", insert: true, item: {...figureItem, html: "<figure><p>Preset</p></figure>"}},
  ])("hides and rejects conversion to a figure with $name", async ({insert, item}) => {
    const {context} = setup('<picture><img alt="Test"></picture>', insert ? ["edit", "style", "insert"] : ["edit", "style"],
      [], [], undefined, item)
    const picture = document.querySelector("picture")!
    await waitForReady(context, picture)
    const {manipulation, media, selection, transformation} = context.editor!.features
    selection.selectElement(picture)
    await refreshTools()
    const caption = transformation.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-caption")!
    expect(caption.hidden).toBe(true)
    expect(manipulation.cycleCaption()).toBe(false)
    expect(manipulation.setCaption("above")).toBe(false)
    expect(media.actions.wrapMediaInFigure({type: "wrapMediaInFigure"})).toBe(false)
    manipulation.convertInsertion("figure")
    expect(picture.parentElement).toBe(document.body)
    expect(document.querySelector("figure")).toBeNull()
  })

  it("allows media wrapping with All standard elements, but keeps generic insertion disabled", async () => {
    const {context} = setup('<div id="region"><picture><img alt="Test"></picture></div>', [],
      [at("region", config(["edit", "style", "insert"], ["element:*"], [figureItem]))])
    const picture = document.querySelector("picture")!
    await waitForReady(context, picture)
    context.editor!.features.selection.selectElement(picture)
    expect(context.editor!.allows("insert", picture)).toBe(false)
    expect(context.editor!.features.media.actions.wrapMediaInFigure({type: "wrapMediaInFigure"})).toBe(true)
    await refreshTools()
    expect(document.querySelector("figure")?.firstElementChild).toBe(picture)
    context.editor!.doc.undo()
    await refreshTools()
    expect(document.querySelector("#region > picture")).toBeTruthy()
    expect(document.querySelector("figure")).toBeNull()
  })

  it("wraps an element only inside the region that permits adding a Figure", async () => {
    const permissions: DistributionConfig["permissions"] = ["edit", "style", "insert"]
    const {context} = setup('<p id="text" style="background-color: yellow">Text</p><p id="local">Local</p>', permissions,
      [at("local", config(permissions, [figureItem.id], [figureItem]))], [], undefined, figureItem)
    const p = document.querySelector("p")!
    await waitForReady(context, p)
    const {manipulation, selection, transformation} = context.editor!.features
    const caption = transformation.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-caption")!
    selection.selectElement(p)
    await refreshTools()
    expect(caption.hidden).toBe(false)
    click(caption)
    await refreshTools()
    const figure = document.querySelector("figure")!
    expect(figure?.firstElementChild).toBe(p)
    expect(figure.lastElementChild?.localName).toBe("figcaption")
    expect(figure.style.backgroundColor).toBe("yellow")
    expect(document.head.querySelector("[data-ww-caption-enumeration]")).toBeNull()
    expect(context.editor!.allows("insert", p)).toBe(false)
    const wrapped = figure.outerHTML
    context.editor!.doc.undo()
    await refreshTools()
    expect(document.querySelector("figure")).toBeNull()
    expect(document.getElementById("text")?.style.backgroundColor).toBe("yellow")
    context.editor!.doc.redo()
    await refreshTools()
    expect(document.querySelector("figure")?.outerHTML).toBe(wrapped)
    expect(context.controls.parentElement!.querySelector('[role="status"]')?.textContent).not.toContain("not permitted")
    const local = document.getElementById("local")!
    selection.selectElement(local)
    await refreshTools()
    expect(caption.hidden).toBe(true)
    expect(manipulation.setCaption("below")).toBe(false)
    expect(local.parentElement).toBe(document.body)
  })

  it("styles the figure without moving decoration from a protected child", async () => {
    const {context} = setup('<figure id="f"><p id="locked" style="background-color: yellow">Body</p><figcaption>Caption</figcaption></figure>',
      ["edit", "style"], [at("locked", config([]))])
    const figure = document.querySelector("figure")!
    const {panel} = await openTools(context, figure)
    const styles = panel.querySelector("element-style-editor[show-presets]")!
    styles.dispatchEvent(new CustomEvent("element-style-change", {
      bubbles: true, composed: true, detail: {property: "background-color", mutation: "blue"},
    }))
    await refreshTools()
    expect(figure.style.backgroundColor).toBe("blue")
    expect(figure.querySelector("p")!.style.backgroundColor).toBe("yellow")
  })

  it("keeps protected table cells outside style propagation and grid changes", async () => {
    const {context} = setup('<table><tbody><tr><td>First</td><td id="locked">Second</td></tr></tbody></table>',
      ["edit", "style"], [at("locked", config([]))])
    const table = document.querySelector("table")!
    const [first, locked] = document.querySelectorAll("td")
    await waitForReady(context, first)
    $.move(first.firstChild!, 1)
    const features = context.editor!.features
    expect(features.table.canEditStructure(table)).toBe(false)
    features.table.actions.insertTableRow({type: "insertTableRow", side: "below"})
    expect(table.rows).toHaveLength(1)
    features.manipulation.setElementStyles(table, {color: "red"})
    await refreshTools()
    expect(first.style.color).toBe("red")
    expect(locked.hasAttribute("style")).toBe(false)
  })


  it("keeps the Formatting trigger at the new line when a collapsed range has no box", async () => {
    const {context} = setup("<p>First line<br><br></p>", ["edit"])
    const p = document.querySelector("p")!
    await waitForReady(context, p)
    const host = context.editor!.appendix.querySelector<HTMLElement>("dom-editor-reader-marks")!
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 34, 34))
    vi.spyOn(p, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 82, 720, 48))
    const line = vi.spyOn(p.lastElementChild!, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 106, 0, 24))
    $.move(p, 2)
    await refreshTools()
    expect(host.hidden).toBe(false)
    expect(host.style.left).toBe("23px")
    expect(parseFloat(host.style.top)).toBeGreaterThan(130)
    line.mockReturnValue(new DOMRect(40, window.innerHeight - 24, 0, 24))
    document.dispatchEvent(new Event("scroll"))
    expect(parseFloat(host.style.top) + 34).toBeLessThan(window.innerHeight - 24)
  })

  it("uses the ribbon Formatting drawer for editable text and preserves the selection across commands", async () => {
    const {context} = setup('<p>Before <a href="https://existing.example">link</a> after</p><p id="locked">Locked</p>',
      ["edit", "style"], [at("locked", config([]))])
    const p = document.querySelector("p")!
    await waitForReady(context, p)
    const appendix = context.editor!.appendix
    const host = appendix.querySelector<HTMLElement>("dom-editor-reader-marks")!
    const update = async () => {
      document.dispatchEvent(new Event("selectionchange"))
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    $.move(p.firstChild!, 1)
    await update()
    expect(host.hidden).toBe(false)
    expect(host.shadowRoot!.querySelector("ribbon-drawer")).toBeNull()
    click(host.shadowRoot!.querySelector("button")!)
    await update()
    expect(host.shadowRoot!.querySelector('ribbon-drawer[layout="marks"]')).toBeTruthy()
    $.selectRange(p.firstChild!, 1, p.firstChild!, 4)
    await update()
    const drawer = host.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[layout="marks"]')!
    const action = (name: string) => drawer.querySelector<RibbonButton>(`[action="${name}"]`)!
    expect(action("Formula").disabled).toBe(false)
    expect(drawer.querySelectorAll("ribbon-combobox")).toHaveLength(4)
    click(action("mark:b").shadowRoot!.querySelector("button")!)
    await update()
    expect(p.querySelector("b")?.textContent).toBe("efo")
    expect(action("mark:b").active).toBe(true)
    expect(document.getSelection()?.toString()).toBe("efo")
    drawer.querySelector('[name="color"]')!.dispatchEvent(new CustomEvent("ribbon-combobox-change",
      {bubbles: true, composed: true, detail: {name: "color", value: "red"}}))
    await update()
    expect(p.querySelector("span")?.style.color).toBe("red")
    click(action("removeMarks").shadowRoot!.querySelector("button")!)
    await update()
    expect(p.querySelector("span,b")).toBeNull()
    expect(p.textContent).toBe("Before link after")
    const locked = document.querySelector("#locked")!
    $.selectRange(p.firstChild!, 0, locked.firstChild!, 3)
    await update()
    expect(host.hidden).toBe(true)
    $.move(locked.firstChild!, 1)
    await update()
    expect(host.hidden).toBe(true)
    expect(document.body.querySelector("ribbon-drawer, dom-editor-reader-marks")).toBeNull()
  })

  it.each([
    ["p", "<p id=owner>Text</p>"], ["h3", "<h3 id=owner>Text</h3>"],
    ["li", "<ol id=owner><li>Text</li></ol>"], ["li", "<ul id=owner><li>Text</li></ul>"],
    ["summary", "<details id=owner><summary>Text</summary></details>"],
    ["td", "<table id=owner><tbody><tr><td>Text</td></tr></tbody></table>"],
  ])("restricts marks inside %s without granting insertion or disabling text editing", async (tag, markup) => {
    const {context} = setup(markup, [], [at("owner", {...config(["edit", "style"]), marks: ["b", "citation"]})])
    const target = document.querySelector(tag)!
    await waitForReady(context, target)
    $.selectRange(target.firstChild!, 0, target.firstChild!, 2)
    await refreshTools()
    const editor = context.editor!
    const controls = editor.appendix.querySelector("dom-editor-reader-marks")!.shadowRoot!
    const button = (name: string) => controls.querySelector<RibbonButton>(`[action="${name}"]`)!
    expect(button("mark:i").disabled).toBe(true)
    expect(button("mark:b").disabled).toBe(false)
    expect(button("increaseFontSize").disabled).toBe(true)
    expect(button("Formula").disabled).toBe(true)
    expect(button("mark:a").disabled).toBe(false)
    expect(editor.features.mark.selectLinkKind("link")).toBe(false)
    expect(editor.features.mark.selectLinkKind("attachment")).toBe(false)
    expect(editor.features.mark.setStyleMark("color", "red")).toBe(false)
    expect(editor.features.mark.toggleMark("i")).toBe(false)
    expect(context.allows("insert", target)).toBe(false)
    $.move(target.firstChild!, 2)
    expect(editor.features.math.insert()).toBe(false)
    expect(target.textContent).toBe("Text")
  })

  it("inserts formula structures at an editable caret without granting structural insertion", async () => {
    const {context} = setup("<p id=owner>Text</p>", [], [at("owner", config(["edit"]))])
    const target = document.querySelector("p")!
    await waitForReady(context, target)
    $.move(target.firstChild!, 2)
    await refreshTools()
    const host = context.editor!.appendix.querySelector("dom-editor-reader-marks")!
    host.dispatchEvent(new CustomEvent("ribbon-button-click", {detail: {label: "insert-math:frac"}}))
    await refreshTools()
    expect(target.querySelector("math mfrac")).toBeTruthy()
    expect(context.allows("insert", target)).toBe(false)
    expect(context.editor!.appendix.querySelector("dom-editor-math-keyboard")).toBeTruthy()
  })

  it("checks all policies across a range and hides an empty drawer", async () => {
    const {context} = setup('<p>Before <span id="plain">plain</span> after</p>', ["edit"], [
      at("plain", {...config(["edit"]), marks: []}),
    ])
    const target = document.querySelector("p")!
    await waitForReady(context, target)
    $.selectRange(target.firstChild!, 0, target.lastChild!, 3)
    await refreshTools()
    const editor = context.editor!
    expect(editor.appendix.querySelector<HTMLElement>("dom-editor-reader-marks")!.hidden).toBe(true)
    expect(editor.features.mark.toggleMark("b")).toBe(false)
    expect(target.querySelector("b")).toBeNull()
  })

  it.each(["cross-reference", "citation", "attachment", "popup"])("routes %s from the shared formatting drawer under Edit alone", async kind => {
    const {context} = setup("<p id=owner>Text</p>", [], [at("owner", config(["edit"]))])
    const target = document.querySelector("p")!
    await waitForReady(context, target)
    $.selectRange(target.firstChild!, 0, target.firstChild!, 2)
    await refreshTools()
    const {appendix} = context.editor!
    appendix.querySelector("dom-editor-reader-marks")!.dispatchEvent(new CustomEvent("ribbon-button-click", {
      detail: {label: "select-link:" + kind},
    }))
    await refreshTools()
    const keyboard = appendix.querySelector<LinkKeyboard>("dom-editor-link-keyboard")
    if(kind === "popup") {
      const content = target.querySelector(".ww-popup > [popover]")!
      expect(content.localName).toBe("span")
      expect(target.querySelector("button")?.getAttribute("popovertarget")).toBe(content.id)
      expect(context.editor!.toHTML(true, false)).toContain('role="dialog"')
    }
    else if(kind === "attachment") expect(keyboard?.attachment?.identity).toBeTruthy()
    else expect(keyboard?.state?.kind).toBe(kind)
    expect(appendix.querySelector('[role="status"]')?.textContent).not.toContain("not permitted")
  })

  it("edits a new link through the reader keyboard without creating an empty anchor", async () => {
    const {context} = setup('<p>New link here</p>', ["edit"])
    const p = document.querySelector("p")!
    await waitForReady(context, p)
    $.selectRange(p.firstChild!, 4, p.firstChild!, 8)
    document.dispatchEvent(new Event("selectionchange"))
    await new Promise(resolve => setTimeout(resolve, 0))
    const appendix = context.editor!.appendix
    const controls = appendix.querySelector("dom-editor-reader-marks")!.shadowRoot!
    expect(controls.querySelector<RibbonButton>('[action="increaseFontSize"]')!.disabled).toBe(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "k", code: "KeyK", altKey: true, shiftKey: true, bubbles: true, cancelable: true,
    }))
    const draft = appendix.querySelector<LinkKeyboard>("dom-editor-link-keyboard")!
    await draft.updateComplete
    click(draft.shadowRoot!.querySelector(".close")!)
    document.dispatchEvent(new Event("selectionchange"))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(context.editor!.features.mark.getLinkState()).toBeNull()
    expect(document.getSelection()?.toString()).toBe("link")
    expect(p.querySelector("a")).toBeNull()
    click(controls.querySelector('[action="mark:a"]')!.shadowRoot!.querySelector("button")!)
    expect(p.querySelector("a")).toBeNull()
    const keyboard = appendix.querySelector<LinkKeyboard>("dom-editor-link-keyboard")!
    await keyboard.updateComplete
    const input = keyboard.shadowRoot!.querySelector<HTMLInputElement>("#link-search")!
    input.focus()
    input.value = "https://new.example"
    input.dispatchEvent(new Event("input"))
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, composed: true, cancelable: true}))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(p.querySelector("a")?.textContent).toBe("link")
    expect(p.querySelector("a")?.href).toBe("https://new.example/")
    expect(document.body.querySelectorAll("p")).toHaveLength(1)
    expect(appendix.querySelector('[role="status"]')?.textContent).not.toContain("not permitted")
  })

  it("offers all Link types for Edit and still unlinks only the selected text", async () => {
    const {context} = setup('<p>See <a href="https://existing.example">this link</a></p>', ["edit"])
    const anchor = document.querySelector("a")!
    await waitForReady(context, anchor)
    $.selectRange(anchor.firstChild!, 5, anchor.firstChild!, 9)
    await refreshTools()
    const controls = context.editor!.appendix.querySelector("dom-editor-reader-marks")!.shadowRoot!
    const link = controls.querySelector<RibbonButton>('[action="mark:a"]')!
    const toggle = link.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!
    expect(link.dropdown).toBeTruthy()
    expect(link.shadowRoot!.querySelector(".submenu-toggle")).toBeTruthy()
    expect(toggle.hasAttribute("aria-haspopup")).toBe(false)
    expect(toggle.getAttribute("aria-label")).toBe("Link")
    expect(toggle.getAttribute("aria-pressed")).toBe("true")
    click(toggle)
    await refreshTools()
    expect(toggle.getAttribute("aria-pressed")).toBe("false")
    expect(toggle.getAttribute("aria-label")).toBe("Link")
    expect(document.getSelection()?.toString()).toBe("link")
    expect(document.querySelector("p")!.textContent).toBe("See this link")
    expect(document.querySelector("a")?.textContent).toBe("this ")
    expect(context.editor!.features.mark.getLinkState()).toBeNull()
  })

  it("restores the editable link selection after typing into the keyboard", async () => {
    const {context} = setup('<p>See <a href="https://before.example">this</a></p>', ["edit"])
    const anchor = document.querySelector("a")!
    await waitForReady(context, anchor)
    $.move(anchor.firstChild!, 2)
    document.dispatchEvent(new Event("selectionchange"))
    const keyboard = context.editor!.appendix.querySelector<LinkKeyboard>("dom-editor-link-keyboard")!
    await keyboard.updateComplete
    const input = keyboard.shadowRoot!.querySelector<HTMLInputElement>("#link-search")!
    input.focus()
    input.value = "https://after.example"
    input.dispatchEvent(new Event("input"))
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(anchor.href).toBe("https://after.example/")
    expect(anchor.textContent).toBe("this")
  })

  it("applies resize styles and restores unsafe direct presentation changes", async () => {
    const {context} = setup('<p id="box" style="width: 100px">Resizable</p>')
    const box = document.querySelector<HTMLParagraphElement>("#box")!
    await waitForReady(context, box)
    context.editor!.features.selection.selectElement(box)

    expect(context.selected()).toBe(box)
    expect(button(context, "Size")).toBeUndefined()
    expect(button(context, "Style")).toBeUndefined()
    const corner = context.editor!.features.transformation.overlay.querySelector<HTMLElement>('[data-resize-direction="down-right"]')!
    expect(corner.hidden).toBe(false)
    context.editor!.features.manipulation.setElementStyles(box, {width: "240px", height: "80px"})
    expect(box.style.width).toBe("240px")
    expect(box.style.height).toBe("80px")

    await new Promise<void>(resolve => setTimeout(resolve, 0))
    box.setAttribute("style", "width: 240px; height: 80px; background-image: url(javascript:alert(1))")
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(box.style.width).toBe("240px")
    expect(box.style.height).toBe("80px")
    expect(box.style.backgroundImage).toBe("")
  })

  it("filters inherited Any allowed content against the live insertion container", async () => {
    const items = [
      {id: "element:p", label: "Paragraph", html: "<p></p>"},
      {id: "element:br", label: "Line break", html: "<br>"},
    ]
    const {context} = setup('<blockquote id="quote"><p>Text</p></blockquote>', [],
      [at("quote", config(["edit", "insert"], ["element:*"], items))])
    const paragraph = document.querySelector("p")!
    await waitForReady(context, paragraph)
    context.editor!.features.selection.selectElement(paragraph)
    window.dispatchEvent(new Event("webwriter-distribution-selection"))
    const picker = context.controls.querySelector("select")!
    expect(Array.from(picker.options, option => option.value)).toEqual(["element:br"])
    picker.append(Object.assign(document.createElement("option"), {value: "element:p"}))
    picker.value = "element:p"
    button(context, "Insert").click()
    expect(paragraph.querySelector("p")).toBeNull()
    document.getSelection()!.removeAllRanges()
  })

  it("inserts only the exact approved template without adding authored wrappers or editor attributes", async () => {
    const {context, item} = setup('<p id="container">Start<!--keep--></p>')
    const paragraph = document.querySelector<HTMLParagraphElement>("#container")!
    await waitForReady(context, paragraph)
    context.editor!.features.selection.selectElement(paragraph)
    const picker = context.controls.querySelector<HTMLSelectElement>('select[aria-label="Reader palette"]')!
    expect(Array.from(picker.options).map(option => option.value)).toContain(item.id)
    picker.value = item.id
    button(context, "Insert").click()

    expect(paragraph.querySelector("span")?.outerHTML).toBe(item.html)
    expect(paragraph.firstChild?.nodeType).toBe(Node.TEXT_NODE)
    expect(paragraph.childNodes[1]?.nodeType).toBe(Node.COMMENT_NODE)
    expect(context.editor!.toHTML(true, false)).toContain('<p id="container">Start<!--keep--><span data-approved="yes">Approved</span></p>')
    expect(document.body.querySelector("[data-webwriter-editor-only], [contenteditable]")).toBeNull()
  })

  it("remaps references across all roots of each inserted approved template", async () => {
    const item = {
      id: "element:input",
      label: "Name field",
      html: '<!--start--><label for="name">Name</label><input id="name" aria-describedby="help"><button popovertarget="help">Show</button>'
        + '<span id="help" popover>Help</span><svg xmlns="http://www.w3.org/2000/svg"><use href="#help" fill="url(#help)"></use></svg><!--end-->',
    }
    const {context} = setup('<p id="container">Start</p>', undefined, [], [], undefined, item)
    const paragraph = document.querySelector<HTMLParagraphElement>("#container")!
    await waitForReady(context, paragraph)
    context.editor!.features.selection.selectElement(paragraph)
    const picker = context.controls.querySelector<HTMLSelectElement>('select[aria-label="Reader palette"]')!
    picker.value = item.id
    button(context, "Insert").click()
    button(context, "Insert").click()

    const labels = Array.from(paragraph.querySelectorAll("label"))
    const inputs = Array.from(paragraph.querySelectorAll("input"))
    const invokers = Array.from(paragraph.querySelectorAll("button"))
    const helps = Array.from(paragraph.querySelectorAll("span"))
    expect(labels).toHaveLength(2)
    expect(inputs).toHaveLength(2)
    expect(helps).toHaveLength(2)
    expect(new Set(inputs.map(input => input.id)).size).toBe(2)
    for(let index = 0; index < 2; index++) {
      expect(labels[index].htmlFor).toBe(inputs[index].id)
      expect(inputs[index].getAttribute("aria-describedby")).toBe(helps[index].id)
      expect(invokers[index].getAttribute("popovertarget")).toBe(helps[index].id)
      expect(paragraph.querySelector(`use[href="#${helps[index].id}"]`)?.getAttribute("fill")).toBe(`url(#${helps[index].id})`)
    }
    expect(paragraph.childNodes[1]?.nodeType).toBe(Node.COMMENT_NODE)
    expect(paragraph.childNodes[2]?.nodeType).toBe(Node.ELEMENT_NODE)
    expect(paragraph.querySelector("svg")?.namespaceURI).toBe("http://www.w3.org/2000/svg")
  })

  it("does not insert a dormant template when insert permission is absent", async () => {
    const {context} = setup('<p id="container">Start</p>', ["edit"])
    const paragraph = document.querySelector<HTMLParagraphElement>("#container")!
    await waitForReady(context, paragraph)
    const picker = context.controls.querySelector<HTMLSelectElement>('select[aria-label="Reader palette"]')
    const insert = button(context, "Insert")
    expect(picker?.hidden ?? true).toBe(true)
    expect(insert.hidden || insert.disabled).toBe(true)
    picker?.dispatchEvent(new Event("change", {bubbles: true}))
    click(insert)
    expect(paragraph.innerHTML).toBe("Start")
  })

  it("refreshes insertion controls when selection enters a denying descendant override", async () => {
    const restricted = {...emptyDistributionConfig(), add: ["element:span"], items: [
      {id: "element:span", label: "Approved span", html: '<span data-approved="yes">Approved</span>'},
    ]}
    const {context} = setup('<p id="container">Start</p><section id="restricted"><p id="inside">Private</p></section>', ["edit", "insert"], [at("restricted", restricted)])
    const container = document.querySelector<HTMLParagraphElement>("#container")!
    const inside = document.querySelector<HTMLParagraphElement>("#inside")!
    await waitForReady(context, container)
    context.editor!.features.selection.selectElement(container)
    const picker = context.controls.querySelector<HTMLSelectElement>('select[aria-label="Reader palette"]')!
    const insert = button(context, "Insert")
    expect(picker.hidden).toBe(false)
    expect(insert.disabled).toBe(false)

    $.move(inside.firstChild!, 0)
    context.editor!.features.selection.processSelection()
    window.dispatchEvent(new Event("webwriter-distribution-selection"))
    expect(context.selected()).toBeNull()
    expect(picker.hidden).toBe(true)
    expect(insert.hidden || insert.disabled).toBe(true)
    click(insert)
    expect(inside.innerHTML).toBe("Private")
    expect(container.innerHTML).toBe("Start")
  })

  it("does not fall back to an insertable parent for a denied mark or exact element selection", async () => {
    const {context} = setup('<p>Before <em id="inline">Private</em></p><p id="locked">Locked</p>', ["edit", "insert"],
      [at("inline", config([])), at("locked", config([]))])
    await waitForReady(context, document.querySelector("p")!)
    const insert = button(context, "Insert")
    $.move(document.querySelector("em")!.firstChild!, 1)
    await refreshTools()
    expect(insert.hidden).toBe(true)
    click(insert)
    $.selectExactElement(document.querySelector("#locked")!)
    await refreshTools()
    expect(insert.hidden).toBe(true)
    click(insert)
    expect(document.querySelector("[data-approved]")).toBeNull()
  })

  it("requires Delete to type over an entire element, while still allowing text replacement inside it", async () => {
    const {context} = setup("<h2>Heading</h2><p>After</p>", ["edit", "style"])
    const heading = document.querySelector("h2")!
    await waitForReady(context, heading)
    const type = () => document.body.dispatchEvent(new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, inputType: "insertText", data: "X",
    }))
    context.editor!.features.selection.selectElement(heading)
    expect(type()).toBe(false)
    $.selectRange(heading.firstChild!, 0, heading.firstChild!, 2)
    expect(type()).toBe(true)
    expect(heading.textContent).toBe("Heading")
  })

  it("keeps the caret inside a region when deletion would join it to a different grant", async () => {
    const {context} = setup('<p id="one">Before</p><p id="two"><b>Here</b></p><p>After</p><p id="locked">Private</p>',
      ["edit"], [at("one", config(["edit"])), at("two", config(["edit"])), at("locked", config([]))])
    const [, local, inherited] = document.querySelectorAll("p")
    await waitForReady(context, local)
    for(const text of [local.querySelector("b")!.firstChild!, inherited.firstChild!]) {
      for(const backward of [true, false]) {
        const offset = backward ? 0 : text.textContent!.length
        $.move(text, offset)
        const key = new KeyboardEvent("keydown", {key: backward ? "Backspace" : "Delete", bubbles: true, cancelable: true})
        const touch = new InputEvent("beforeinput", {
          inputType: backward ? "deleteContentBackward" : "deleteContentForward", bubbles: true, cancelable: true,
        })
        expect(document.body.dispatchEvent(key)).toBe(false)
        expect(document.body.dispatchEvent(touch)).toBe(false)
        expect(document.getSelection()!.anchorNode).toBe(text)
        expect(document.getSelection()!.anchorOffset).toBe(offset)
      }
    }
    expect(document.querySelectorAll("p")).toHaveLength(4)
  })

  it("uses the same Enter and Delete paths as authoring, with full descendant overrides", async () => {
    const {context} = setup('<p id="restricted">Private</p><p id="text">Before</p>', ["edit", "delete"], [at("restricted", emptyDistributionConfig())])
    const paragraph = document.querySelector<HTMLParagraphElement>("#text")!
    await waitForReady(context, paragraph)
    $.move(paragraph.firstChild!, 3)
    paragraph.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    const immediate = context.editor!.toHTML(true, false)
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(context.editor!.toHTML(true, false)).toBe(immediate)
    expect(document.querySelectorAll("body > p")).toHaveLength(3)
    const last = Array.from(document.querySelectorAll("body > p")).at(-1)!
    context.editor!.features.selection.selectElement(last)
    last.dispatchEvent(new KeyboardEvent("keydown", {key: "Delete", bubbles: true, cancelable: true}))
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(last.isConnected).toBe(false)
    const restricted = document.querySelector("#restricted")!
    context.editor!.features.selection.selectElement(restricted)
    $.selectElement(restricted)
    context.editor!.features.selection.processSelection()
    expect(context.selected()).toBeNull()
    expect(context.editor!.features.transformation.target).toBeNull()
    const denied = new KeyboardEvent("keydown", {key: "Delete", bubbles: true, cancelable: true})
    restricted.dispatchEvent(denied)
    expect(denied.defaultPrevented).toBe(true)
    expect(restricted.textContent).toBe("Private")
  })

  it.each(["move", "delete"] as const)("implicitly enables shared selection for %s without enabling typing or styling", async permission => {
    const {context} = setup('<p id="target">Read only text</p><p>Other</p>', [permission])
    for(let attempt = 0; attempt < 50 && !context.editor; attempt++) await new Promise<void>(resolve => setTimeout(resolve, 0))
    const target = document.querySelector("#target")!
    expect(context.editor).not.toBeNull()
    context.editor!.features.selection.selectElement(target)
    expect(context.selected()).toBe(target)
    const overlay = context.editor!.features.transformation.overlay
    expect(overlay.querySelector<HTMLButtonElement>('[aria-label="Delete"]')!.hidden).toBe(permission !== "delete")
    expect(overlay.querySelector<HTMLButtonElement>('[aria-label="Move"]')!.hidden).toBe(permission !== "move")
    expect(Array.from(overlay.querySelectorAll<HTMLElement>('[data-transform-mode="scale"]')).every(handle => handle.hidden || handle.getAttribute("part")?.includes("scale-hidden"))).toBe(true)
    const typing = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "forbidden"})
    target.dispatchEvent(typing)
    expect(typing.defaultPrevented).toBe(true)
    expect(target.textContent).toBe("Read only text")
    expect(target.hasAttribute("contenteditable")).toBe(false)
  })

  it("matches authoring deletion on irregular content, including undo and redo", async () => {
    const markup = '<section><!--keep--><p>Before <b>nested</b></p><x-atomic id="widget"><span>Authored fallback</span></x-atomic><p>After</p></section>'
    const {context} = setup(markup, ["edit", "move", "delete"])
    await waitForReady(context, document.querySelector("p")!)
    const engine = context.editor!
    const widget = document.querySelector("#widget")!
    engine.features.selection.selectElement(widget)
    engine.features.transformation.overlay.querySelector<HTMLButtonElement>('[aria-label="Delete"]')!.click()
    const readerHTML = engine.toHTML(true, false)
    const authoredHTML = readerHTML.replace(/<\?ww-distribute [^<]*\?>$/, "")
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(engine.toHTML(true, false)).toBe(readerHTML)
    expect(document.querySelector("#widget")).toBeNull()
    context.destroy()
    document.head.replaceChildren()
    document.body.innerHTML = markup
    const author = new DOMEditor()
    try {
      author.features.selection.selectElement(document.querySelector("#widget")!)
      author.features.transformation.overlay.querySelector<HTMLButtonElement>('[aria-label="Delete"]')!.click()
      expect(author.toHTML(true, false)).toBe(authoredHTML)
      author.doc.undo()
      expect(document.querySelector("#widget")).not.toBeNull()
      author.doc.redo()
      expect(author.toHTML(true, false)).toBe(authoredHTML)
    }
    finally { author.destroy() }
  })

  it("keeps move authorization attached to the live drag source after a drop preview changes selection", async () => {
    const {context} = setup('<p id="static">Fixed</p><p id="moving">Move</p>', [], [at("moving", {...emptyDistributionConfig(), permissions: ["move"]})])
    for(let attempt = 0; attempt < 50 && !context.editor; attempt++) await new Promise<void>(resolve => setTimeout(resolve, 0))
    const engine = context.editor!, source = document.querySelector("#moving")!
    engine.features.selection.selectElement(source)
    const transfer = new DataTransfer()
    transfer.setDragImage = () => {}
    const drag = new Event("dragstart", {bubbles: true, cancelable: true})
    Object.defineProperty(drag, "dataTransfer", {value: transfer})
    engine.features.manipulation.startNodeDrag(drag as DragEvent, source)
    expect(engine.features.manipulation.draggedElement).toBe(source)
    $.move(document.body, 0)
    const over = new Event("dragover", {bubbles: true, cancelable: true})
    expect(engine.allowsFeatureEvent(engine.features.manipulation, over)).toBe(true)
    source.remove()
    expect(engine.allowsFeatureEvent(engine.features.manipulation, over)).toBe(false)
    engine.features.manipulation.endNodeDrag(false)
    expect(document.body.querySelector('[class*="◆node-drag"]')).toBeNull()
  })

  it("uses saved widget editing declarations and leaves denied widget hosts in reading mode", async () => {
    const {context} = setup('<reader-widget id="editable-widget"></reader-widget><reader-widget id="locked-widget"></reader-widget><reader-widget id="authored-lock" contenteditable="false"></reader-widget>', ["edit"], [at("locked-widget", emptyDistributionConfig())], [{tagName: "reader-widget", editingConfig: {content: "p*"}}])
    const widget = document.querySelector("#editable-widget")!, locked = document.querySelector("#locked-widget")!
    await waitForReady(context, widget)
    expect(context.editor!.features.widget.isWidget(widget)).toBe(true)
    expect(widget.getAttribute("contenteditable")).toBe("")
    expect(locked.hasAttribute("contenteditable")).toBe(false)
    locked.setAttribute("contenteditable", "")
    await vi.waitFor(() => expect(locked.hasAttribute("contenteditable")).toBe(false))
    const source = context.editor!.toHTML(true, false)
    expect(source).not.toContain('contenteditable=""')
    expect(source).toContain('id="authored-lock" contenteditable="false"')
    context.destroy()
    expect(widget.hasAttribute("contenteditable")).toBe(false)
    expect(document.querySelector("#authored-lock")?.getAttribute("contenteditable")).toBe("false")
  })

  it.each(["canvas", "slides", "board"] as const)("uses the shared %s affordances and hides unavailable insertion and style controls", async layout => {
    const paragraph = '<p id="target" style="position: absolute; left: 20px; top: 20px">Move or delete</p><p>Keep</p>'
    const markup = layout === "board" ? '<section class="ww-board-column"><h2>Column</h2><article id="target" class="ww-board-card"><p>Move or delete</p></article></section>'
      : layout === "slides" ? `<div class="ww-slides-viewport"><section class="ww-slide">${paragraph}</section></div>` : paragraph
    const {context} = setup(markup, ["move", "delete"], [], [], layout)
    for(let attempt = 0; attempt < 50 && !context.editor; attempt++) await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(context.editor, context.controls.parentElement?.querySelector("[role=status]")?.textContent).not.toBeNull()
    const engine = context.editor!, target = document.querySelector<HTMLElement>("#target")!
    engine.features.selection.selectElement(target)
    engine.features.board.refresh()
    const overlay = layout === "board" ? engine.features.board.transformOverlay(target)! : engine.features.transformation.overlay
    expect(overlay).not.toBeNull()
    expect(overlay.getRootNode()).toBe(document.body.shadowRoot)
    const remove = overlay.querySelector<HTMLButtonElement>('[part~="transform-overlay-delete"]')!
    expect(remove.hidden).toBe(false)
    expect(Array.from(overlay.querySelectorAll<HTMLElement>('[data-transform-mode="scale"]')).every(handle => handle.hidden)).toBe(true)
    expect(Array.from(document.body.shadowRoot!.querySelectorAll<HTMLButtonElement>('button[aria-label="Add text"], button[aria-label="Add slide"], [part="board-actions"] button')).every(button => button.hidden || button.disabled)).toBe(true)
    remove.click()
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(target.isConnected).toBe(false)
  })

  it("restores unauthorized direct DOM mutations", async () => {
    const {context} = setup('<p id="editable">Original</p>')
    const paragraph = document.querySelector<HTMLParagraphElement>("#editable")!
    await waitForReady(context, paragraph)
    paragraph.setAttribute("onclick", "alert(1)")
    paragraph.textContent = "Forged"
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(paragraph.hasAttribute("onclick")).toBe(false)
    expect(paragraph.textContent).toBe("Original")
  })
})
