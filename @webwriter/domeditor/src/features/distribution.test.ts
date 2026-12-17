// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import type {DistributionControls} from "../components/distribution-controls"
import {DOMEditor} from "../domeditor"
import {observeDistributionRegions} from "../distribution-presentation"
import {decodeDistributionConfig, distributionTarget, encodeDistributionConfig, validateDistributionConfig} from "../distribution.js"
import type {DistributionConfig} from "../distribution.js"
import {$, pathFromNode} from "../utility"
import {hasAnchorTarget} from "../anchor-positioning.test-utils"
import {hasPresentationState} from "../presentation-state.js"
import {elementAttributeTargetId} from "../element-attributes"

let editor: DOMEditor
const originalHead = document.head.cloneNode(true)
const settle = async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); await new Promise<void>(resolve => requestAnimationFrame(() => resolve())) }
const feature = () => editor.features.distribution
const restoreHead = () => document.head.replaceChildren(...Array.from(originalHead.childNodes, node => node.cloneNode(true)))
const setConfig = (element: Element, config: DistributionConfig | null) => {
  const state = feature().getState(element)!
  return feature().actions.setDistributionConfig({type: "setDistributionConfig", path: state.path, identity: state.identity, config})
}
const makeConfig = (permissions: DistributionConfig["permissions"] = ["edit"]): DistributionConfig => ({
  version: 1, scope: "individual", permissions, add: [], items: [],
})
const permissionMarkers = () => editor.appendix.querySelectorAll('[part~="distribution-permission-marker"]')
const brackets = () => editor.appendix.querySelectorAll('[part~="distribution-permission-bracket"]')
const toolbar = () => editor.appendix.querySelector<DistributionControls>('[part~="distribution-permission-buttons"]')
const hover = (element: Element, type = "pointerover") =>
  element.dispatchEvent(new PointerEvent(type, {bubbles: true, composed: true, pointerType: "mouse"}))
const privateMarkers = () => editor.appendix.querySelectorAll('[part~="distribution-private-marker"]')

beforeEach(() => {
  document.body.replaceChildren()
  restoreHead()
  editor = new DOMEditor()
})

afterEach(() => {
  editor.destroy()
  document.body.replaceChildren()
  restoreHead()
})

describe("DistributionFeature", () => {
  it("offers mark controls on text containers", () => {
    for(const tag of ["p", "h1", "h6", "ul", "ol", "dl", "details", "table", "video", "div"]) {
      const element = document.createElement(tag)
      document.body.append(element)
      expect(!!feature().getState(element)?.canHaveMarks, tag).toBe(!["video", "div"].includes(tag))
    }
  })

  it("previews only the live permission targets and clears the outlines without changing the selection", () => {
    document.body.innerHTML = "<blockquote><p>First</p><p>Second</p></blockquote>"
    const quote = document.querySelector("blockquote")!
    const [first, second] = document.querySelectorAll("p")
    const selection = document.getSelection()!
    selection.setBaseAndExtent(first.firstChild!, 1, second.firstChild!, 2)
    const before = document.body.innerHTML
    const targets = [first, second].map(element => feature().getState(element)!)
    const hover = (states: typeof targets) => feature().actions.hoverDistributionTargets({type: "hoverDistributionTargets", targets: states})
    hover([feature().getState(quote)!])
    expect(hasPresentationState(quote, "style-target-hovered")).toBe(true)
    hover(targets)
    expect(hasPresentationState(quote, "style-target-hovered")).toBe(false)
    expect(hasPresentationState(first, "style-target-hovered")).toBe(true)
    expect(hasAnchorTarget(second)).toBe(true)
    expect(editor.appendix.querySelectorAll('[part~="hover-caret"]')).toHaveLength(2)
    hover([])
    expect(hasPresentationState(first, "style-target-hovered")).toBe(false)
    expect(hasAnchorTarget(second)).toBe(false)
    expect(editor.appendix.querySelectorAll('[part~="hover-caret"]')).toHaveLength(1)
    expect(document.body.innerHTML).toBe(before)
    expect(selection.anchorNode).toBe(first.firstChild)
    expect(selection.focusNode).toBe(second.firstChild)

    selection.removeAllRanges()
    const replacement = first.cloneNode(true) as Element
    first.replaceWith(replacement)
    hover([targets[0]])
    expect(hasPresentationState(replacement, "style-target-hovered")).toBe(false)
    hover([feature().getState(document.documentElement)!])
    expect(hasPresentationState(document.body, "style-target-hovered")).toBe(true)
    hover([])
    expect(hasPresentationState(document.body, "style-target-hovered")).toBe(false)
  })

  it("uses the current selection identity and appends an instruction without assigning an ID", async () => {
    document.body.innerHTML = '<section data-keep="yes"><p><!--keep--><em>Authored</em></p><br></section>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const target = document.querySelector("em")!
    const beforeMarkup = document.body.innerHTML
    const state = feature().getState(target)!
    expect(state.path).toEqual(pathFromNode(document.body, target))
    expect(state.identity).toMatch(/^element-/)

    expect(setConfig(target, makeConfig())).toBe(true)

    const afterState = feature().getState(target)!
    expect(afterState.path).toEqual(state.path)
    expect(afterState.identity).toBe(state.identity)
    expect(target.id).toBe("")
    expect(document.body.innerHTML.replace(/<!--\?ww-distribute [^>]+\?-->|<\?ww-distribute [^>]+>/, "")).toBe(beforeMarkup)
    expect(Array.from(document.head.childNodes).filter(node => node.nodeType === 7)).toHaveLength(0)
    const instruction = target.lastChild as ProcessingInstruction
    expect(instruction.target).toBe(distributionTarget)
    expect(decodeDistributionConfig(instruction.data)).toEqual(makeConfig())
    target.append(document.createTextNode(" More"))
    await settle()
    expect(target.lastChild).toBe(instruction)
  })

  it("projects each drawer’s own policy for nested text and multiple selected siblings", () => {
    document.body.innerHTML = "<blockquote><p>First</p><p>Second</p></blockquote>"
    const blockquote = document.querySelector("blockquote")!
    const [first, second] = document.querySelectorAll("p")
    editor.doc.syncFromDOM()
    setConfig(blockquote, makeConfig(["edit"]))
    setConfig(second, makeConfig(["style"]))
    document.getSelection()!.collapse(first.firstChild, 2)
    const groups = () => editor.features.manipulation.getSelectedElementTypes()
    expect(groups().map(group => group.distributions)).toEqual([[feature().getState(blockquote)], [feature().getState(first)]])
    $.selectRange(blockquote, 0, blockquote, 2)
    expect(groups().find(group => group.element.localName === "p")!.distributions)
      .toEqual([feature().getState(first), feature().getState(second)])
  })

  it("uses the schema to distinguish empty containers from elements that cannot have content", () => {
    editor.schema.extendWidgets([
      {tagName: "opaque-widget"},
      {tagName: "empty-widget", editingConfig: {content: ""}},
      {tagName: "group-widget", editingConfig: {content: "flow*"}},
    ])
    document.body.innerHTML = "<iframe></iframe><opaque-widget></opaque-widget><empty-widget></empty-widget>"
      + "<group-widget></group-widget><p></p>"
    for(const element of document.body.children) {
      expect(feature().getState(element)?.canHaveContent !== false, element.localName)
        .toBe(element.matches("group-widget,p"))
    }
    expect(feature().getState(document.documentElement)?.canHaveContent).not.toBe(false)
  })

  it("uses the figure as the policy owner for a void image and never targets an unrelated ancestor", () => {
    document.body.innerHTML = '<figure><img alt="Diagram"></figure><section><img alt="Standalone"></section>'
    const [image, standalone] = document.querySelectorAll("img")
    const imageTargets = () => editor.features.manipulation.getSelectedElementTypes().find(group => group.element.localName === "img")?.distributions
    $.selectElement(image)
    expect(imageTargets()).toEqual([{...feature().getState(document.querySelector("figure")), canHaveContent: false}])
    editor.features.selection.actions.hoverElementTypes({type: "hoverElementTypes",
      target: {selectionTypes: [{localName: "img", namespaceURI: image.namespaceURI, path: [0, 0]}]}})
    expect(hasAnchorTarget(image)).toBe(true)
    feature().actions.hoverDistributionTargets({type: "hoverDistributionTargets", targets: imageTargets()!})
    expect(hasAnchorTarget(document.querySelector("figure")!)).toBe(true)
    feature().actions.hoverDistributionTargets({type: "hoverDistributionTargets", targets: []})
    $.selectElement(standalone)
    expect(imageTargets()).toEqual([])
  })

  it("inherits the nearest whole config and removes a local config to resume inheritance", () => {
    document.body.innerHTML = "<blockquote><button>Go</button></blockquote>"
    editor.doc.syncFromDOM()
    const parent = document.querySelector("blockquote")!
    const child = document.querySelector("button")!
    setConfig(parent, makeConfig(["edit", "move"]))
    setConfig(child, makeConfig([]))

    expect(feature().getState(child)).toMatchObject({local: expect.objectContaining({permissions: []}), effective: expect.objectContaining({permissions: []})})
    expect(setConfig(child, null)).toBe(true)
    expect(feature().getState(child)).toMatchObject({local: null, effective: expect.objectContaining({permissions: ["edit", "move"]})})
  })

  it.each([["p", "h2"], ["li", "p"]])("keeps the destination %s text separate from the pasted %s policy", (tag, pastedTag) => {
    document.body.innerHTML = tag === "p" ? "<p>BeforeAfter</p>" : "<ul><li><i>BeforeAfter</i></li></ul>"
    const target = document.querySelector(tag)!
    document.getSelection()!.collapse((target.firstElementChild ?? target).firstChild!, 6)
    const hidden = {...makeConfig(), view: false}
    const nested = makeConfig(["move"])
    const data = new DataTransfer()
    data.setData("text/html", '<meta name="webwriter-clipboard" content="1">'
      + `<${pastedTag}>Private <em>content<?${distributionTarget} ${encodeDistributionConfig(nested)}?></em>`
      + `<?${distributionTarget} ${encodeDistributionConfig(hidden)}?></${pastedTag}>`)

    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))

    const [before, pasted, after] = Array.from((tag === "p" ? document.body : target).children)
    expect([before, pasted, after].map(element => element.textContent)).toEqual(["Before", "Private content", "After"])
    expect(pasted.localName).toBe(pastedTag)
    expect(feature().getState(pasted)?.local).toEqual(hidden)
    expect(feature().getState(pasted.querySelector("em")!)?.local).toEqual(nested)
    expect(feature().getState(before)?.local).toBeNull()
    expect(feature().getState(after)?.local).toBeNull()
    expect(feature().getState(target)?.local).toBeNull()
  })

  it("keeps selected list text when a private heading cannot be pasted intact", () => {
    document.body.innerHTML = "<ul><li>Keep this</li></ul>"
    const item = document.querySelector("li")!
    document.getSelection()!.selectAllChildren(item)
    const data = new DataTransfer()
    data.setData("text/html", '<meta name="webwriter-clipboard" content="1">'
      + `<h2>Private<?${distributionTarget} ${encodeDistributionConfig({...makeConfig(), view: false})}?></h2>`)

    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))

    expect(item.innerHTML).toBe("Keep this")
    expect(feature().getState(item)?.local).toBeNull()
  })

  it("rejects stale identities after a same-path replacement", () => {
    document.body.innerHTML = "<div><x-card></x-card></div>"
    editor.doc.syncFromDOM()
    const previous = document.querySelector("x-card")!
    const state = feature().getState(previous)!
    const replacement = document.createElement("x-card")
    previous.replaceWith(replacement)
    expect(feature().getState(replacement)!.path).toEqual(state.path)
    expect(feature().getState(replacement)!.identity).not.toBe(state.identity)

    expect(feature().actions.setDistributionConfig({type: "setDistributionConfig", path: state.path, identity: state.identity, config: makeConfig()})).toBe(false)
    expect(replacement.id).toBe("")
    expect(Array.from(document.head.childNodes).some(node => node.nodeType === 7 && (node as ProcessingInstruction).target === distributionTarget)).toBe(false)
  })

  it("rejects a void element even when an action is invoked directly", () => {
    document.body.innerHTML = "<hr>"
    const divider = document.querySelector("hr")!
    expect(feature().getState(divider)).toBeNull()
    expect(feature().actions.setDistributionConfig({type: "setDistributionConfig", path: [0],
      identity: elementAttributeTargetId(divider), config: makeConfig()})).toBe(false)
    expect(divider.childNodes).toHaveLength(0)
    expect(divider.id).toBe("")
  })

  it("undoes and redoes an inline visibility policy and its marker", async () => {
    document.body.innerHTML = "<p>Private</p>"
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const paragraph = document.querySelector("p")!
    expect(setConfig(paragraph, {...makeConfig(), view: false})).toBe(true)
    expect(editor.doc.canUndo).toBe(true)
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    expect(editor.toHTML(false, false)).not.toContain("distribution-private-marker")

    editor.doc.undo()
    await settle()
    expect(paragraph.childNodes).toHaveLength(1)
    expect(editor.doc.canRedo).toBe(true)
    expect(privateMarkers()).toHaveLength(0)

    editor.doc.redo()
    await settle()
    expect(paragraph.id).toBe("")
    expect(paragraph.lastChild?.nodeType).toBe(7)
    expect(feature().getState(paragraph)?.local).toMatchObject({view: false})
    expect(privateMarkers()).toHaveLength(1)
  })

  it("keeps both parts of a private paragraph private when Enter splits it", async () => {
    document.body.innerHTML = "<p>Private answer</p>"
    const paragraph = document.querySelector("p")!
    expect(setConfig(paragraph, {...makeConfig(), view: false})).toBe(true)
    document.getSelection()!.collapse(paragraph.firstChild!, 7)
    editor.features.manipulation.insert()
    await settle()
    const paragraphs = Array.from(document.body.querySelectorAll("p"))
    expect(paragraphs.map(element => element.textContent)).toEqual(["Private", " answer"])
    expect(paragraphs.every(element => feature().getState(element)?.local?.view === false)).toBe(true)
    expect(paragraphs.every(element => element.lastChild?.nodeType === 7)).toBe(true)
  })

  it("keeps document permissions when deleting all body content", async () => {
    document.body.innerHTML = "<p>Delete this</p>"
    expect(setConfig(document.documentElement, makeConfig())).toBe(true)
    const policy = document.body.lastChild
    const selection = document.getSelection()!
    selection.selectAllChildren(document.body)
    $.delete()
    await settle()
    expect(document.body.textContent).not.toContain("Delete this")
    expect(document.body.lastChild).toBe(policy)
    expect(feature().getState(document.documentElement)?.local).toEqual(makeConfig())
  })

  it("follows private regions through unrelated edits, moves, removals and invalid policies", async () => {
    const policy = (config: DistributionConfig = {...makeConfig(), view: false}) =>
      document.createProcessingInstruction(distributionTarget, encodeDistributionConfig(config))
    document.body.innerHTML = "<p>Public</p><p>Also public</p>"
    await settle()
    expect(privateMarkers()).toHaveLength(0)

    // A region arrives as content that already carries its policy.
    const region = document.createElement("blockquote")
    region.innerHTML = "<p>Private</p>"
    region.append(policy())
    document.body.firstElementChild!.after(region)
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    expect(hasAnchorTarget(region)).toBe(true)

    // Ordinary editing around and inside the region leaves its marker alone.
    const marker = privateMarkers()[0]
    document.body.append(document.createElement("p"), document.createElement("hr"))
    region.firstElementChild!.after(document.createElement("p"))
    document.body.lastElementChild!.remove()
    await settle()
    expect(Array.from(privateMarkers())).toEqual([marker])
    expect(hasAnchorTarget(region)).toBe(true)

    // A nested private element only shows once its ancestor stops being private.
    const nested = document.createElement("div")
    nested.innerHTML = "<p>Nested</p>"
    nested.append(policy())
    region.prepend(nested)
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    const wrapper = document.createElement("blockquote")
    region.before(wrapper)
    wrapper.append(nested)
    await settle()
    expect(privateMarkers()).toHaveLength(2)
    expect(hasAnchorTarget(nested)).toBe(true)

    // Removing a wrapper removes the region it holds.
    wrapper.remove()
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    expect(hasAnchorTarget(region)).toBe(true)

    // A raw-text element keeps its policy in its last text node.
    const field = document.createElement("textarea")
    field.append(`Notes<?${distributionTarget} ${encodeDistributionConfig({...makeConfig(), view: false})}?>`)
    const holder = document.createElement("div")
    holder.append(field)
    document.body.append(holder)
    await settle()
    expect(privateMarkers()).toHaveLength(2)
    field.append(document.createElement("span"))
    await settle()
    expect(privateMarkers()).toHaveLength(1)

    // An invalid policy anywhere hides all markers until it is gone again.
    const invalid = document.createElement("p")
    invalid.append(policy(), policy())
    const invalidHolder = document.createElement("blockquote")
    invalidHolder.append(invalid)
    document.body.append(invalidHolder)
    await settle()
    expect(privateMarkers()).toHaveLength(0)
    document.body.append(document.createElement("p"))
    await settle()
    expect(privateMarkers()).toHaveLength(0)
    invalidHolder.remove()
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    expect(hasAnchorTarget(region)).toBe(true)

    region.remove()
    await settle()
    expect(privateMarkers()).toHaveLength(0)
    expect(editor.toHTML(false, false)).not.toContain("distribution-private-marker")
  })

  it("marks only local permission differences, including overrides of document defaults", async () => {
    document.body.innerHTML = "<p>Public</p><p>Grouped</p><p>Move</p><p>Private</p>"
    const [normal, grouped, movable, hidden] = document.querySelectorAll("p")
    setConfig(normal, makeConfig([]))
    setConfig(grouped, {...makeConfig([]), scope: "group", groupSize: 2})
    setConfig(movable, makeConfig(["move"]))
    setConfig(hidden, {...makeConfig([]), view: false})
    await settle()
    expect(permissionMarkers()).toHaveLength(2)
    expect(hasAnchorTarget(grouped)).toBe(false)
    expect(hasAnchorTarget(movable)).toBe(true)
    hover(normal)
    expect(toolbar()).toBeNull()
    hover(grouped)
    expect(toolbar()).toBeNull()
    expect(permissionMarkers()).toHaveLength(2)
    setConfig(document.documentElement, makeConfig(["move"]))
    await settle()
    expect(permissionMarkers()).toHaveLength(3)
    expect(hasAnchorTarget(normal)).toBe(true)
    expect(hasAnchorTarget(movable)).toBe(false)
    expect(privateMarkers()).toHaveLength(1)
  })

  it("opens on bracket hover or selection of a changed policy, never on a content hover", async () => {
    document.body.innerHTML = "<p>A <strong>word</strong></p><p>Other</p>"
    const [first, second] = document.querySelectorAll("p")
    setConfig(first, makeConfig(["move"]))
    await settle()
    const before = document.body.innerHTML
    hover(second)
    expect(toolbar()).toBeNull()
    hover(first.querySelector("strong")!)
    expect(toolbar()).toBeNull()
    hover(brackets()[0])
    const buttons = toolbar()!
    await buttons.updateComplete
    expect(buttons.shadowRoot!.querySelectorAll(".permission")).toHaveLength(5)
    expect(buttons.hasAttribute("data-selected")).toBe(false)
    expect(document.body.innerHTML).toBe(before)
    hover(brackets()[0], "pointerout")
    await new Promise(resolve => setTimeout(resolve, 270))
    expect(toolbar()).toBeNull()
    editor.features.selection.selectElement(first)
    expect(toolbar()).toBe(buttons)
    expect(buttons.hasAttribute("data-selected")).toBe(true)
    expect(permissionMarkers()[0].getAttribute("part")).toContain("distribution-permission-selected")
    editor.features.selection.selectElement(second)
    expect(toolbar()).toBeNull()
    expect(permissionMarkers()[0].getAttribute("part")).not.toContain("distribution-permission-selected")
    hover(brackets()[0])
    expect(toolbar()?.hasAttribute("data-selected")).toBe(false)
    first.remove()
    await settle()
    expect(toolbar()).toBeNull()
  })

  it("measures the permission frame and its hit target together without CSS anchors", async () => {
    vi.stubGlobal("CSS", Object.assign(Object.create(CSS), {supports: () => false}))
    try {
      document.body.innerHTML = "<blockquote><p>Answer</p></blockquote>"
      const target = document.querySelector("p")!
      let rect = new DOMRect(80, 40, 120, 25)
      target.getBoundingClientRect = () => rect
      setConfig(target, makeConfig(["move"]))
      await Promise.resolve()
      await settle()
      const marker = permissionMarkers()[0] as HTMLElement, hit = brackets()[0] as HTMLElement
      const checkFrame = () => {
        expect(marker.style.top).toBe(`${rect.top}px`)
        expect(marker.style.height).toBe(`${rect.height}px`)
        expect(marker.style.getPropertyValue("--ww-permission-top")).toBe(marker.style.top)
        for(const name of ["top", "height", "left", "right"] as const) expect(hit.style[name]).toBe(marker.style[name])
      }
      checkFrame()
      rect = new DOMRect(70, 5, 120, 18)
      target.parentElement!.dispatchEvent(new Event("scroll"))
      await settle()
      checkFrame()
      target.remove()
      await settle()
      expect(marker.isConnected || hit.isConnected).toBe(false)
    }
    finally { vi.unstubAllGlobals() }
  })

  it("keeps a bracket hover across the gap and padding without opening on nearby content", async () => {
    document.body.innerHTML = "<p>Answer</p>"
    const target = document.querySelector("p")!
    setConfig(target, makeConfig(["move"]))
    await settle()
    const move = (clientX: number, clientY: number) => document.body.dispatchEvent(
      new PointerEvent("pointermove", {bubbles: true, clientX, clientY, pointerType: "mouse"}))
    const pause = () => new Promise(resolve => setTimeout(resolve, 270))
    move(92, 130)
    expect(toolbar()).toBeNull()
    const bracket = brackets()[0]
    hover(bracket)
    const buttons = toolbar()!
    permissionMarkers()[0].getBoundingClientRect = () => new DOMRect(100, 100, 300, 30)
    buttons.getBoundingClientRect = () => new DOMRect(41, 100, 49, 72)
    hover(bracket, "pointerout")
    move(98, 115)
    await pause()
    expect(toolbar()).toBe(buttons)
    hover(buttons)
    hover(buttons, "pointerout")
    move(37, 150)
    await pause()
    expect(toolbar()).toBe(buttons)
    move(28, 150)
    await pause()
    expect(toolbar()).toBeNull()
  })

  it("pins the controls to a selection and releases them on toggle, Escape or selection change", async () => {
    document.body.innerHTML = "<p>First</p><p>Second</p>"
    const [first, second] = document.querySelectorAll("p")
    editor.features.selection.selectElement(first)
    const toggle = editor.appendix.querySelector<HTMLButtonElement>('[part~="transform-overlay-permissions"]')!
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    hover(first)
    expect(toolbar()).toBeNull()
    toggle.click()
    const buttons = toolbar()!
    await buttons.updateComplete
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(buttons.hasAttribute("data-selected")).toBe(true)
    expect(permissionMarkers()).toHaveLength(0)
    expect(feature().getState(first)?.local).toBeNull()
    expect(buttons.shadowRoot!.querySelectorAll(".permission")).toHaveLength(5)
    hover(second)
    buttons.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="edit"]')!.click()
    await settle()
    expect($.selectedElement).toBe(first)
    expect(feature().getState(first)?.local?.permissions).toEqual(["edit", "style"])
    expect(permissionMarkers()).toHaveLength(1)
    expect(feature().getState(second)?.local).toBeNull()
    toggle.click()
    expect(toolbar()).toBeNull()
    await settle()
    expect(feature().getState(first)?.local?.permissions).toEqual(["edit", "style"])
    expect(permissionMarkers()).toHaveLength(1)
    expect($.selectedElement).toBe(first)
    toggle.click()
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    expect(toolbar()).toBeNull()
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    toggle.click()
    editor.features.selection.selectElement(second)
    expect(toolbar()).toBeNull()
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
  })

  it("dismisses the read-only controls inside a private container without changing either policy", async () => {
    document.body.innerHTML = "<blockquote><p>Answer</p></blockquote>"
    const child = document.querySelector("p")!
    setConfig(child, makeConfig(["move"]))
    setConfig(child.parentElement!, {...makeConfig([]), view: false})
    await settle()
    editor.features.selection.selectElement(child)
    const before = document.body.innerHTML
    const toggle = editor.appendix.querySelector<HTMLButtonElement>('[part~="transform-overlay-permissions"]')!
    toggle.click()
    expect(toolbar()?.state?.hiddenByAncestor).toBe(true)
    expect(toggle.title).toBe("Close permissions")
    toggle.click()
    expect(toolbar()).toBeNull()
    expect(document.body.innerHTML).toBe(before)
  })

  it("only changes visibility on explicit close, preserving grouping and permission overrides", async () => {
    document.body.innerHTML = "<p>First</p><p>Second</p>"
    const [first, second] = document.querySelectorAll("p")
    setConfig(document.documentElement, makeConfig(["move"]))
    const local = {...makeConfig(["insert"]), scope: "group" as const, groupSize: 3, view: false, add: ["element:*"]}
    setConfig(first, local)
    await settle()
    editor.features.selection.selectElement(first)
    const toggle = editor.appendix.querySelector<HTMLButtonElement>('[part~="transform-overlay-permissions"]')!
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    expect(toggle.title).toBe("Close permissions")
    editor.features.selection.selectElement(second)
    expect(feature().getState(first)?.local).toEqual(local)
    editor.features.selection.selectElement(first)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    expect(feature().getState(first)?.local).toEqual(local)
    toggle.click()
    editor.doc.syncFromDOM()
    toggle.click()
    await settle()
    expect(toolbar()).toBeNull()
    expect(permissionMarkers()).toHaveLength(1)
    expect(feature().getState(first)?.local).toEqual(local)
  })

  it("keeps the automatic panel open after removing the last grant until deselection", async () => {
    document.body.innerHTML = "<p>First</p><p>Second</p>"
    const [first, second] = document.querySelectorAll("p")
    setConfig(first, makeConfig(["move"]))
    await settle()
    editor.features.selection.selectElement(first)
    const buttons = toolbar()!
    await buttons.updateComplete
    buttons.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="move"]')!.click()
    await settle()
    expect(permissionMarkers()).toHaveLength(0)
    expect(toolbar()).toBe(buttons)
    editor.features.selection.selectElement(second)
    expect(toolbar()).toBeNull()
    editor.features.selection.selectElement(first)
    expect(toolbar()).toBeNull()
  })

  it("toggles the hovered region without moving the caret or overwriting grouping and additions", async () => {
    document.body.innerHTML = "<blockquote><p>Answer</p></blockquote><p>Public</p><audio></audio>"
    const [answer, visible] = document.querySelectorAll("p")
    const quote = answer.parentElement!
    const media = document.querySelector("audio")!
    setConfig(quote, {...makeConfig(["move"]), scope: "group", groupSize: 3, add: ["element:*"]})
    setConfig(media, {...makeConfig([]), view: false})
    await settle()
    const selection = document.getSelection()!
    selection.collapse(visible.firstChild!, 2)
    const before = document.body.innerHTML
    expect(toolbar()).toBeNull()
    hover(answer)
    expect(toolbar()).toBeNull()
    hover(brackets()[0])
    const buttons = toolbar()!
    await buttons.updateComplete
    hover(brackets()[0], "pointerout")
    hover(buttons)
    await new Promise(resolve => setTimeout(resolve, 270))
    expect(toolbar()).toBe(buttons)
    const button = (name: string) => buttons.shadowRoot!.querySelector<HTMLButtonElement>(`[data-permission="${name}"]`)!
    expect(buttons.shadowRoot!.querySelector('[role="toolbar"]')?.getAttribute("aria-orientation")).toBe("vertical")
    expect(buttons.shadowRoot!.querySelectorAll(".hexagon")).toHaveLength(6)
    expect(button("view").getAttribute("aria-label")).toBe("View")
    expect(button("move").getAttribute("aria-pressed")).toBe("true")
    expect(document.body.innerHTML).toBe(before)
    for(const key of ["edit", "move", "delete", "add"]) {
      button(key).click()
      await buttons.updateComplete
    }
    expect(feature().getState(quote)?.local).toEqual({...makeConfig(["edit", "style", "delete"]),
      scope: "group", groupSize: 3, add: ["element:*"]})
    expect(feature().getState(answer)?.local).toBeNull()
    expect(selection.anchorNode).toBe(visible.firstChild)
    expect(selection.anchorOffset).toBe(2)
    expect(editor.toHTML(false, false)).not.toContain("distribution-permission")
    hover(brackets()[1])
    await buttons.updateComplete
    expect(button("view").getAttribute("aria-label")).toBe("View")
    expect(button("view").querySelector(".icon-tabler-eye")).not.toBeNull()
    expect(button("view").getAttribute("aria-pressed")).toBe("false")
    button("edit").click()
    expect(feature().getState(media)?.local?.permissions).toEqual([])
    button("view").click()
    await settle()
    expect(feature().getState(media)?.local).toEqual(makeConfig([]))
    expect(toolbar()).toBeNull()
    expect(permissionMarkers()).toHaveLength(1)
  })

  it("keeps a hovered Add to picker bound to the original element across choices", async () => {
    document.body.innerHTML = "<blockquote><p>First</p></blockquote><p>Second</p>"
    const quote = document.querySelector("blockquote")!
    setConfig(quote, makeConfig(["move"]))
    await settle()
    hover(brackets()[0])
    const buttons = toolbar()!
    await buttons.updateComplete
    const popup = buttons.shadowRoot!.querySelector("#add")!
    popup.dispatchEvent(Object.assign(new Event("beforetoggle"), {newState: "open"}))
    await buttons.updateComplete
    expect(buttons.items.some(item => item.id === "element:p")).toBe(true)
    const identity = buttons.state!.identity
    const action = "package-member:example/activity"
    const read = () => feature().actions.readDistributionPickerTarget({type: "readDistributionPickerTarget", identity, action})
    expect(read()).toBeNull()
    feature().actions.setDistributionInsertionExtras({type: "setDistributionInsertionExtras", identity,
      extra: [{id: action, label: "Activity", html: ""}]})
    expect(read()?.identity).toBe(identity)
    const menu = popup.querySelector("domeditor-insertion-menu")!
    const choose = (id: string) => menu.dispatchEvent(new CustomEvent("insertion-menu-select", {detail: {id}}))
    choose("element:p")
    await settle()
    expect(feature().getState(quote)?.local?.add).toEqual(["element:p"])
    choose("element:*")
    await settle()
    expect(feature().getState(quote)?.local?.add).toEqual(["element:*"])
    expect(buttons.pickerOpen).toBe(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    expect(buttons.pickerOpen).toBe(false)
    expect(read()).toBeNull()
    expect(toolbar()).toBe(buttons)
  })

  it("keeps grouping on the hovered element across brackets, Escape and custom size entry", async () => {
    document.body.innerHTML = "<p>First</p><p>Second</p>"
    const [first, second] = document.querySelectorAll("p")
    const policy = {...makeConfig(["insert"]), add: ["element:*"]}
    setConfig(first, policy)
    setConfig(second, makeConfig(["move"]))
    await settle()
    const selection = document.getSelection()!
    selection.collapse(second.firstChild!, 2)
    hover(brackets()[0])
    const buttons = toolbar()!
    await buttons.updateComplete
    const root = buttons.shadowRoot!
    const open = () => root.querySelector("#grouping")!.dispatchEvent(Object.assign(new Event("beforetoggle"), {newState: "open"}))
    open()
    hover(brackets()[0], "pointerout")
    await new Promise(resolve => setTimeout(resolve, 270))
    hover(brackets()[1])
    expect(toolbar()).toBe(buttons)
    expect(buttons.groupingOpen).toBe(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    expect(buttons.groupingOpen).toBe(false)
    expect(toolbar()).toBe(buttons)
    const trigger = root.querySelector<HTMLButtonElement>(".grouping")!
    trigger.focus()
    open()
    trigger.dispatchEvent(new KeyboardEvent("keydown", {key: "End", bubbles: true}))
    const custom = root.querySelector<HTMLButtonElement>(".grouping-options > button:last-of-type")!
    expect(root.activeElement).toBe(custom)
    custom.click()
    await buttons.updateComplete
    const input = root.querySelector<HTMLInputElement>("#size")!
    expect(root.activeElement).toBe(input)
    input.value = "11"
    root.querySelector<HTMLButtonElement>(".apply")!.click()
    // Let the hover dismissal delay elapse after focus returns to the trigger.
    await new Promise(resolve => setTimeout(resolve, 270))
    expect(buttons.groupingOpen).toBe(false)
    expect(feature().getState(first)?.local).toEqual({...policy, scope: "group", groupSize: 11})
    expect(feature().getState(second)?.local).toEqual(makeConfig(["move"]))
    expect(root.activeElement).toBe(trigger)
    expect(selection.anchorNode).toBe(second.firstChild)
    expect(selection.anchorOffset).toBe(2)
  })

  it("rejects a stale toolbar click after a remote edit or target replacement", async () => {
    document.body.innerHTML = "<p>Note</p>"
    const p = document.querySelector("p")!
    setConfig(p, makeConfig(["move"]))
    await settle()
    hover(brackets()[0])
    const buttons = toolbar()!
    await buttons.updateComplete
    const edit = buttons.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="edit"]')!
    setConfig(p, makeConfig(["delete"]))
    edit.click()
    expect(feature().getState(p)?.local).toEqual(makeConfig(["delete"]))
    const replacement = document.createElement("p")
    replacement.append(...p.childNodes)
    p.replaceWith(replacement)
    edit.click()
    await settle()
    expect(feature().getState(replacement)?.local).toEqual(makeConfig(["delete"]))
    expect(toolbar()).toBeNull()
  })

  it("keeps author preview read-only and shows only the private indicator", async () => {
    document.body.innerHTML = "<p>Hidden</p><p>Editable</p>"
    const [hidden, editable] = document.querySelectorAll("p")
    setConfig(hidden, {...makeConfig([]), view: false})
    setConfig(editable, makeConfig(["edit"]))
    feature().disable()
    const {destroy} = observeDistributionRegions(document)
    try {
      expect(permissionMarkers()).toHaveLength(1)
      hover(hidden)
      expect(toolbar()).toBeNull()
      expect(privateMarkers()[0].querySelector(".icon-tabler-eye-off")).toBeTruthy()
      hover(hidden, "pointerout")
      expect(privateMarkers()[0].querySelector(".icon-tabler-eye-off")).toBeNull()
    }
    finally { destroy() }
  })

  it("keeps a region's marker when its policy is replaced by an equal one", async () => {
    document.body.innerHTML = "<blockquote><p>Private</p></blockquote><p>Public</p>"
    const region = document.querySelector("blockquote")!
    expect(setConfig(region, {...makeConfig(), view: false})).toBe(true)
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    // A direct child added to the owner leaves the same policy in place.
    region.prepend(document.createElement("p"))
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    // The policy becomes public: the owner still has one, but a different one.
    const instruction = Array.from(region.childNodes).find(node => node.nodeType === 7) as ProcessingInstruction
    instruction.replaceWith(document.createProcessingInstruction(distributionTarget, encodeDistributionConfig(makeConfig())))
    await settle()
    expect(privateMarkers()).toHaveLength(0)
  })

  it("marks only the outermost private regions and follows direct DOM policy changes", async () => {
    document.body.innerHTML = '<blockquote id="outer"><p id="inner">Private note</p></blockquote><p>Public note</p>'
    const outer = document.getElementById("outer")!
    const inner = document.getElementById("inner")!
    const markup = document.body.innerHTML
    const privateConfig = {...makeConfig(), view: false}
    expect(setConfig(outer, privateConfig)).toBe(true)
    expect(setConfig(inner, {...makeConfig(), view: false})).toBe(true)
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    expect(hasAnchorTarget(outer)).toBe(true)
    expect(hasAnchorTarget(inner)).toBe(false)
    expect(document.body.innerHTML.replace(/<!--\?ww-distribute [^>]+\?-->|<\?ww-distribute [^>]+>/g, "")).toBe(markup)

    const policy = outer.lastChild as ProcessingInstruction
    policy.data = encodeDistributionConfig(makeConfig([]))
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    expect(hasAnchorTarget(outer)).toBe(false)
    expect(hasAnchorTarget(inner)).toBe(true)

    const replacement = document.createElement("p")
    replacement.id = inner.id
    replacement.append(...Array.from(inner.childNodes))
    inner.replaceWith(replacement)
    await settle()
    expect(privateMarkers()).toHaveLength(1)
    expect(hasAnchorTarget(inner)).toBe(false)
    expect(hasAnchorTarget(replacement)).toBe(true)

    const appendix = editor.appendix
    feature().disable()
    expect(appendix.querySelector('[part~="distribution-private-markers"]')).toBeNull()
    expect(hasAnchorTarget(replacement)).toBe(false)
    expect(document.body.innerHTML.replace(/<!--\?ww-distribute [^>]+\?-->|<\?ww-distribute [^>]+>/g, "")).toBe(markup)
  })

  it("validates malformed configs and executable palette templates without document side effects", () => {
    document.body.innerHTML = "<blockquote><p>Keep</p></blockquote>"
    editor.doc.syncFromDOM()
    const target = document.querySelector("blockquote")!
    const beforeBody = document.body.innerHTML
    const beforeHead = document.head.innerHTML
    const state = feature().getState(target)!
    const invalid = {...makeConfig(), permissions: ["invalid"]} as unknown as DistributionConfig
    expect(() => feature().actions.setDistributionConfig({type: "setDistributionConfig", path: state.path, identity: state.identity, config: invalid})).toThrow()
    expect(target.id).toBe("")
    expect(document.body.innerHTML).toBe(beforeBody)
    expect(document.head.innerHTML).toBe(beforeHead)

    const executable = validateDistributionConfig({
      ...makeConfig(), add: ["element:x-card"],
      items: [{id: "element:x-card", label: "Card", html: "<x-card><script>alert(1)</script></x-card>"}],
    })
    expect(() => feature().actions.setDistributionConfig({type: "setDistributionConfig", path: state.path, identity: state.identity, config: executable})).toThrow("executable content")
    expect(target.id).toBe("")
    expect(document.body.innerHTML).toBe(beforeBody)
    expect(document.head.innerHTML).toBe(beforeHead)
  })

  it("offers graphics and formulas without listing individual shapes or formula parts", () => {
    const items = feature().actions.getDistributionInsertionItems({type: "getDistributionInsertionItems"})
    const ids = new Set(items.map(item => item.id))
    expect(ids.has("element:p")).toBe(true)
    expect([...ids].some(id => id.startsWith("insert-graphic-shape:"))).toBe(false)
    expect([...ids].some(id => id.startsWith("insert-math:"))).toBe(false)
    expect([...ids].some(id => id.startsWith("list-style:"))).toBe(false)
    expect([...ids]).toEqual(expect.arrayContaining(["element:ul", "element:ol"]))
    expect(new Set(items.map(item => item.id)).size).toBe(items.length)
    const config = validateDistributionConfig({version: 1, scope: "all", permissions: [], add: items.map(item => item.id), items})
    expect(config.items).toEqual(items)
    expect(items.find(item => item.id === "element:svg")?.html).toContain("svg")
    expect(items.find(item => item.id === "element:math")?.html).toContain("<math")
  })

  it("limits the catalog to recipes that fit every destination, including inline formulas", () => {
    document.body.innerHTML = "<blockquote><p><br></p></blockquote>"
    const [quote, paragraph] = [document.querySelector("blockquote")!, document.querySelector("p")!]
    const available = (...elements: Element[]) => feature().actions.getDistributionInsertionItems({
      type: "getDistributionInsertionItems", targets: elements.map(element => feature().getState(element)!),
      extra: [{id: "user-snippet:test", label: "Quote", html: "<blockquote></blockquote>"}],
    })
    expect(available(quote).map(item => item.id)).toEqual(expect.arrayContaining(["element:p", "user-snippet:test"]))
    const inline = available(paragraph)
    expect(inline.map(item => item.id)).toEqual(["element:math"])
    expect(inline.every(item => item.html.startsWith("<math") && !item.html.includes('display="block"'))).toBe(true)
    expect(available(quote, paragraph).map(item => item.id)).not.toContain("element:p")
  })

  it("round trips inline PIs through export, HTML parsing, and editor import", async () => {
    document.body.innerHTML = '<p data-preserve="yes">Content</p>'
    editor.doc.syncFromDOM()
    const paragraph = document.querySelector("p")!
    setConfig(paragraph, makeConfig(["edit", "style"]))
    const exported = await editor.serializeHTML()
    expect(exported).toContain(`<?${distributionTarget} `)

    editor.destroy()
    const imported = new DOMParser().parseFromString(exported, "text/html")
    document.body.replaceChildren(...Array.from(imported.body.childNodes, node => document.importNode(node, true)))
    restoreHead()
    document.head.append(...Array.from(imported.head.childNodes, node => document.importNode(node, true)))
    editor = new DOMEditor()

    const loaded = document.querySelector("p")!
    expect(loaded.id).toBe("")
    const state = feature().getState(loaded)!
    expect(state.local).toEqual(makeConfig(["edit", "style"]))
    expect(document.head.querySelector("ww-distribute")).toBeNull()
    expect((loaded.lastChild as ProcessingInstruction).target).toBe(distributionTarget)
  })
})
