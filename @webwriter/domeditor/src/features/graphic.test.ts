// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vitest"
import "@testing-library/jest-dom/vitest"
import * as Y from "yjs"
import {graphicPresetFillRule, graphicPresetPath, isGraphicPresetType, readGraphicPreset, writeGraphicPreset, graphicPresetHandles} from "../graphic-shapes"
import {DOMEditor} from "../domeditor"
import {shapeKeyboardInputEvent, markStateChangeEvent, selectionChangeEvent} from "../editor-bridge"
import {previewFrameHTML} from "../frame-document"
import {$, clearEditorMarkerClasses} from "../utility"
import {flushPresentationStyles, hasPresentationState, presentationStateElements, setPresentationState} from "../presentation-state.js"
import {
  graphicShapeDragType,
  SVG_NAMESPACE,
  graphicShapeForNode,
  graphicShapeOptions,
  graphicShapeRoots,
  graphicShapeType,
  graphicPathGeometry,
  boundsForPoints,
  standaloneGraphicShape,
} from "../graphic"
import {
  clickShape,
  imageDragEvent,
  insertionOptions,
  insertionPresets,
  mutationsDelivered,
  withNativePresetBounds,
} from "./graphic.test-utils"

let editor: DOMEditor

beforeEach(() => {
  document.body.replaceChildren()
  editor = new DOMEditor()
  $.move(document.body.firstElementChild!)
})

afterEach(() => editor.destroy())

describe("graphic editing", () => {
  it("cuts selected shapes to the clipboard and supports paste, undo, and redo", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "ellipse"})
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "a", ctrlKey: true, bubbles: true, cancelable: true}))
    expect(editor.features.graphic.selectedShapes).toHaveLength(2)
    await mutationsDelivered()
    const data = new DataTransfer()
    const dispatch = (type: "cut" | "paste") => {
      const event = new ClipboardEvent(type, {bubbles: true, cancelable: true})
      Object.defineProperty(event, "clipboardData", {value: data})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    dispatch("cut")
    expect(data.getData("text/html")).not.toContain("◆")
    expect(graphicShapeRoots(graphic)).toHaveLength(0)
    expect(editor.features.graphic.selectedShapes).toHaveLength(0)
    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(graphicShapeRoots(graphic)).toHaveLength(2)
    editor.features.history.actions.redo({type: "redo"})
    expect(graphicShapeRoots(graphic)).toHaveLength(0)
    dispatch("paste")
    expect(graphicShapeRoots(graphic)).toHaveLength(2)
    expect(editor.features.graphic.selectedShapes).toHaveLength(2)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["rejected", "changed", "replaced", "selection changed"])("does not delete shapes after a toolbar cut when clipboard write is %s", async outcome => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!, shape = editor.features.graphic.selectedShape!
    let finish!: () => void, reject!: (error: Error) => void
    const write = vi.spyOn(navigator.clipboard, "write").mockImplementation(() => new Promise<void>((resolve, fail) => { finish = resolve; reject = fail }))
    try {
      const pending = editor.features.manipulation.actions.cut({type: "cut"})
      if(outcome === "changed") shape.setAttribute("fill", "red")
      if(outcome === "replaced") shape.replaceWith(shape.cloneNode(true))
      if(outcome === "selection changed") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
      if(outcome === "rejected") {
        reject(new Error("Clipboard denied"))
        await expect(pending).rejects.toThrow("Clipboard denied")
      }
      else {
        finish()
        expect(await pending).toBe(false)
      }
      expect(graphicShapeRoots(graphic)).toHaveLength(1)
    }
    finally { write.mockRestore() }
  })

  it("cuts shapes through the toolbar after a successful clipboard write", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue()
    try {
      expect(await editor.features.manipulation.actions.cut({type: "cut"})).toBe(true)
      expect(write).toHaveBeenCalledOnce()
      expect(graphicShapeRoots(graphic)).toHaveLength(0)
    }
    finally { write.mockRestore() }
  })

  it("copies selected shapes and pastes them as an undoable selection", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const original = editor.features.graphic.selectedShape!
    const originalX = Number(original.getAttribute("x"))
    const originalY = Number(original.getAttribute("y"))
    const outline = editor.appendix.querySelector<SVGPolygonElement>(".◆graphic-selection-outline")!
    const originalOutline = outline.getAttribute("points")!.split(/[ ,]+/).map(Number)
    await mutationsDelivered()
    const data = new DataTransfer()
    const copy = new ClipboardEvent("copy", {bubbles: true, cancelable: true})
    Object.defineProperty(copy, "clipboardData", {value: data})
    document.dispatchEvent(copy)
    expect(copy.defaultPrevented).toBe(true)
    expect(data.getData("text/html")).not.toContain("◆")
    const paste = new ClipboardEvent("paste", {bubbles: true, cancelable: true})
    Object.defineProperty(paste, "clipboardData", {value: data})
    document.dispatchEvent(paste)
    expect(paste.defaultPrevented).toBe(true)
    const duplicate = editor.features.graphic.selectedShape!
    expect(duplicate).not.toBe(original)
    expect(Number(duplicate.getAttribute("x"))).toBeCloseTo(originalX + 24)
    expect(Number(duplicate.getAttribute("y"))).toBeCloseTo(originalY + 24)
    const pastedOutline = outline.getAttribute("points")!.split(/[ ,]+/).map(Number)
    pastedOutline.forEach((value, index) => expect(value).toBeCloseTo(originalOutline[index] + 24))
    expect(graphicShapeRoots(graphic)).toHaveLength(2)
    await mutationsDelivered()
    expect(editor.toHTML(true)).not.toContain("◆")
    editor.features.history.actions.undo({type: "undo"})
    expect(graphicShapeRoots(graphic)).toHaveLength(1)
    editor.features.history.actions.redo({type: "redo"})
    expect(graphicShapeRoots(graphic)).toHaveLength(2)
  })

  it("offsets repeated pastes from the last live copy and resets for a new copy", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const source = editor.features.graphic.selectedShape!
    const x = Number(source.getAttribute("x")), y = Number(source.getAttribute("y"))
    const data = new DataTransfer()
    const dispatch = (type: "copy" | "paste") => {
      const event = new ClipboardEvent(type, {bubbles: true, cancelable: true})
      Object.defineProperty(event, "clipboardData", {value: data})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    dispatch("copy")
    for(const offset of [24, 48, 72]) {
      dispatch("paste")
      const shape = editor.features.graphic.selectedShape!
      expect(Number(shape.getAttribute("x"))).toBeCloseTo(x + offset)
      expect(Number(shape.getAttribute("y"))).toBeCloseTo(y + offset)
    }
    const last = editor.features.graphic.selectedShape!
    last.setAttribute("x", String(x + 100))
    last.setAttribute("y", String(y + 150))
    dispatch("paste")
    const moved = editor.features.graphic.selectedShape!
    expect(Number(moved.getAttribute("x"))).toBeCloseTo(x + 124)
    expect(Number(moved.getAttribute("y"))).toBeCloseTo(y + 174)
    moved.remove()
    dispatch("paste")
    expect(Number(editor.features.graphic.selectedShape!.getAttribute("x"))).toBeCloseTo(x + 24)
    dispatch("copy")
    dispatch("paste")
    expect(Number(editor.features.graphic.selectedShape!.getAttribute("x"))).toBeCloseTo(x + 48)
    await mutationsDelivered()
    expect(editor.toHTML(true)).not.toContain("data-webwriter-copy")
    expect(editor.doc.body.toString()).not.toContain("data-webwriter-copy")
    expect(graphicShapeRoots(graphic)).toHaveLength(6)
  })

  it("copies multiple selected shapes through the toolbar and pastes into another graphic", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const source = document.querySelector("svg")!
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "ellipse"})
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "a", ctrlKey: true, bubbles: true, cancelable: true}))
    expect(editor.features.graphic.selectedShapes).toHaveLength(2)
    let items: ClipboardItem[] = []
    vi.spyOn(navigator.clipboard, "write").mockImplementation(async value => { items = value })
    vi.spyOn(navigator.clipboard, "read").mockImplementation(async () => items)
    expect(await editor.features.manipulation.actions.copy({type: "copy"})).toBe(true)
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const target = Array.from(document.querySelectorAll("svg")).find(svg => svg !== source)!
    expect(await editor.features.manipulation.actions.paste({type: "paste"})).toBe(true)
    expect(graphicShapeRoots(target)).toHaveLength(2)
    expect(editor.features.graphic.selectedShapes).toHaveLength(2)
    const first = editor.features.graphic.selectedShapes
    const firstRect = first.find(shape => shape.localName === "rect")!
    const firstX = Number(firstRect.getAttribute("x"))
    expect(await editor.features.manipulation.actions.paste({type: "paste"})).toBe(true)
    expect(graphicShapeRoots(target)).toHaveLength(4)
    const nextRect = editor.features.graphic.selectedShapes.find(shape => shape.localName === "rect")!
    expect(Number(nextRect.getAttribute("x"))).toBeCloseTo(firstX + 24)
  })

  it.each(["select", "draw", "lines", "curves"] as const)("claims and relays Tab navigation while a graphic is captured in %s mode", mode => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode})
    const original = editor.toHTML(true)
    const post = vi.spyOn(editor, "postHostMessage")
    for(const shiftKey of [false, true]) {
      const event = new KeyboardEvent("keydown", {key: "Tab", code: "Tab", shiftKey, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(post).toHaveBeenCalledWith({type: shapeKeyboardInputEvent, detail: expect.objectContaining({key: "Tab", shiftKey})})
      expect(editor.features.selection.captureSelectedElement).toBe(graphic)
      expect(editor.toHTML(true)).toBe(original)
    }
    for(const modifiers of [{altKey: true}, {ctrlKey: true}, {metaKey: true}, {isComposing: true}]) {
      const event = new KeyboardEvent("keydown", {key: "Tab", code: "Tab", bubbles: true, cancelable: true, ...modifiers})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    }
    editor.features.selection.selectElement(graphic)
    post.mockClear()
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Tab", code: "Tab", bubbles: true, cancelable: true}))
    expect(post.mock.calls.some(([message]) => (message as {type: string}).type === shapeKeyboardInputEvent)).toBe(false)
  })

  it.each(["cleared", "removed"])("relays held shape keys while retaining the legacy unselected insertion guard until selection is %s", state => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const selected = editor.features.graphic.selectedShape!
    const post = vi.spyOn(editor, "postHostMessage")
    const inputs = () => post.mock.calls.filter(([message]) => (message as {type: string}).type === shapeKeyboardInputEvent)
    for(const [type, key] of [["keydown", "Shift"], ["keyup", "Shift"], ["keydown", "CapsLock"], ["keyup", "CapsLock"], ["keydown", "1"]]) {
      document.dispatchEvent(new KeyboardEvent(type, {key, code: key === "1" ? "Digit1" : key, altKey: key === "1", bubbles: true, shiftKey: type === "keydown", cancelable: true}))
    }
    expect(inputs()).toHaveLength(5)
    const command = {type: "addGraphicShape" as const, shape: "ellipse" as const, onlyIfUnselected: true}
    editor.features.graphic.actions.addGraphicShape(command)
    expect(graphic.children).toHaveLength(1)
    if(state === "removed") selected.remove()
    else document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
    post.mockClear()
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Shift", shiftKey: true, bubbles: true}))
    expect(inputs()).toHaveLength(1)
    editor.features.graphic.actions.addGraphicShape(command)
    expect(graphic.querySelectorAll("ellipse")).toHaveLength(1)
  })

  it.each(["draw", "lines", "curves"] as const)("relays brush shortcuts while preparing a %s drawing without editing the graphic", mode => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode})
    const authored = editor.toHTML(true)
    const post = vi.spyOn(editor, "postHostMessage")
    for(const code of ["Digit0", "KeyP", "Semicolon", "Period"]) {
      const key = new KeyboardEvent("keydown", {key: "Dead", code, bubbles: true, cancelable: true})
      document.dispatchEvent(key)
      expect(key.defaultPrevented).toBe(true)
    }
    const inputs = post.mock.calls.map(([message]) => message as {type: string, detail?: {code: string}})
      .filter(message => message.type === shapeKeyboardInputEvent)
    expect(inputs.map(message => message.detail!.code)).toEqual(["Digit0", "KeyP", "Semicolon", "Period"])
    expect(editor.features.graphic.getState()!.mode).toBe(mode)
    expect(editor.toHTML(true)).toBe(authored)
  })

  it("relays captured shape keys and modifier releases without intercepting label or widget input", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const post = vi.spyOn(editor, "postHostMessage")
    const inputs = () => post.mock.calls.map(([message]) => message as {type: string, detail?: unknown})
      .filter(message => message.type === shapeKeyboardInputEvent).map(message => message.detail)
    const press = (type: string, init: KeyboardEventInit, target: EventTarget = document) => {
      const event = new KeyboardEvent(type, {bubbles: true, composed: true, cancelable: true, ...init})
      target.dispatchEvent(event)
      return event
    }
    expect(press("keydown", {key: "!", code: "Digit1", altKey: true, shiftKey: true}).defaultPrevented).toBe(true)
    press("keydown", {key: "Shift", code: "ShiftLeft", shiftKey: true})
    press("keyup", {key: "Shift", code: "ShiftLeft"})
    expect(inputs()).toEqual([
      {type: "keydown", key: "!", code: "Digit1", altKey: true, shiftKey: true, capsLock: false, repeat: false},
      {type: "keydown", key: "Shift", code: "ShiftLeft", altKey: false, shiftKey: true, capsLock: false, repeat: false},
      {type: "keyup", key: "Shift", code: "ShiftLeft", altKey: false, shiftKey: false, capsLock: false, repeat: false},
    ])
    post.mockClear()
    expect(press("keydown", {key: "Dead", code: "Equal", altKey: true}).defaultPrevented).toBe(true)
    expect(inputs()).toHaveLength(1)
    post.mockClear()
    press("keydown", {key: "q", code: "KeyQ", ctrlKey: true})
    press("keydown", {key: "q", code: "KeyQ", metaKey: true})
    press("keydown", {key: "q", code: "KeyQ", ctrlKey: true, altKey: true})
    press("keydown", {key: "q", code: "KeyQ", isComposing: true})
    const widget = document.createElement("test-widget")
    const input = document.createElement("input")
    widget.attachShadow({mode: "open"}).append(input)
    document.body.append(widget)
    press("keydown", {key: "q", code: "KeyQ"}, input)
    expect(inputs()).toHaveLength(0)
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "ellipse"})
    press("keydown", {key: "Enter"})
    post.mockClear()
    press("keydown", {key: "q", code: "KeyQ"})
    press("keyup", {key: "Shift", code: "ShiftLeft"})
    expect(inputs()).toHaveLength(0)
  })

  it.each(["captured", "selected"])("pastes plain text into a %s graphic without replacing content, with undo and redo", async selection => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    const sibling = graphic.lastElementChild!
    if(selection === "selected") editor.features.selection.selectElement(graphic)
    await mutationsDelivered()
    const data = new DataTransfer()
    data.setData("text/plain", "Hello <world>\r\nSecond line")
    data.setData("text/html", "<p>Hello <b>world</b></p><p>Second line</p>")
    const paste = new ClipboardEvent("paste", {bubbles: true, cancelable: true})
    Object.defineProperty(paste, "clipboardData", {value: data})
    document.dispatchEvent(paste)
    expect(paste.defaultPrevented).toBe(true)
    const text = graphic.querySelector("text")!
    expect(text.textContent).toBe("Hello <world>\nSecond line")
    expect(text.querySelectorAll("tspan")).toHaveLength(0)
    expect(text.getAttribute("x")!.split(/\s+/)).toHaveLength(text.textContent!.length)
    expect(text.getAttribute("y")!.split(/\s+/)).toHaveLength(text.textContent!.length)
    expect(graphic.children[0]).toBe(sibling)
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(editor.features.graphic.getState()?.shape).toBe("text-box")
    await mutationsDelivered()
    expect(editor.doc.body.toString()).toContain("Hello <world>")
    expect(editor.doc.body.toString()).not.toContain("◆")
    expect(await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"})).not.toContain("◆")
    editor.features.history.actions.undo({type: "undo"})
    expect(graphic.querySelector("text")).toBeNull()
    expect(graphic.children[0]).toBe(sibling)
    editor.features.history.actions.redo({type: "redo"})
    expect(graphic.querySelector("text")).not.toBeNull()
  })

  it("drops plain text at SVG coordinates and preserves the existing shape", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const rectangle = graphic.firstElementChild!
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 2, b: 0, c: 0, d: 2, e: 100, f: 50})})
    const data = new DataTransfer()
    data.setData("text/plain", "Dropped text")
    const over = imageDragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: data})
    rectangle.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    expect(data.dropEffect).toBe("copy")
    const drop = imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data, clientX: 500, clientY: 350})
    rectangle.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(graphic.children[0]).toBe(rectangle)
    const text = graphic.querySelector("text")!
    expect(text).toHaveTextContent("Dropped text")
    const frame=readGraphicPreset(text.parentElement!.querySelector("path")!)!.bounds
    expect(frame.x+frame.width/2).toBeCloseTo(200,4)
    expect(frame.y+frame.height/2).toBeCloseTo(150,4)
    expect(document.body.querySelectorAll("svg")).toHaveLength(1)
  })

  it("hit-tests beneath the appendix during a drag only while the document has an SVG graphic", () => {
    document.body.innerHTML = "<p>text</p>"
    const hitTest = vi.spyOn(editor, "hitTestBeneathAppendix")
    const dragover = editor.features.graphic.captureListeners.dragover as (event: DragEvent) => void
    const data = new DataTransfer()
    data.setData("text/plain", "Dropped text")
    const outside = imageDragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: data, clientX: 500, clientY: 350})
    Object.defineProperty(outside, "target", {value: document.body})
    dragover(outside)
    expect(hitTest).not.toHaveBeenCalled()
    expect(outside.defaultPrevented).toBe(false)

    const graphic = document.body.appendChild(document.createElementNS(SVG_NAMESPACE, "svg"))
    vi.spyOn(document, "elementFromPoint").mockReturnValue(graphic)
    const over = imageDragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: data, clientX: 500, clientY: 350})
    Object.defineProperty(over, "target", {value: document.body})
    dragover(over)
    expect(hitTest).toHaveBeenCalledTimes(1)
    expect(over.defaultPrevented).toBe(true)
    expect(data.dropEffect).toBe("copy")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["removed", "disabled", "locked", "moved into widget"])("ignores text paste and drop when the graphic is %s", state => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    if(state === "removed") graphic.remove()
    else if(state === "disabled") {
      editor.features.graphic.disable()
      editor.features.manipulation.disable()
    }
    else if(state === "locked") editor.lockEditing("text-test")
    else {
      const widget = document.createElement("test-widget")
      graphic.replaceWith(widget)
      widget.append(graphic)
    }
    const data = new DataTransfer()
    data.setData("text/plain", "No insertion")
    const paste = new ClipboardEvent("paste", {bubbles: true, cancelable: true})
    Object.defineProperty(paste, "clipboardData", {value: data})
    graphic.dispatchEvent(paste)
    const caretPosition=Object.getOwnPropertyDescriptor(document,"caretPositionFromPoint")
    Object.defineProperty(document,"caretPositionFromPoint",{configurable:true,value:()=>null})
    try { graphic.dispatchEvent(imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data})) }
    finally {
      if(caretPosition) Object.defineProperty(document,"caretPositionFromPoint",caretPosition)
      else Reflect.deleteProperty(document,"caretPositionFromPoint")
    }
    expect(graphic.querySelector("text")).toBeNull()
  })

  it("routes the toolbar paste command into the graphic using plain text", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    vi.spyOn(navigator.clipboard, "read").mockResolvedValue([
      {types: ["text/html", "text/plain"], getType: async (type: string) => new Blob([type === "text/plain" ? "Clipboard text" : "<b>HTML</b>"]), presentationStyle: "unspecified"} as ClipboardItem,
    ])
    expect(await editor.features.manipulation.actions.paste({type: "paste"})).toBe(true)
    expect(graphic.querySelector("text")).toHaveTextContent("Clipboard text")
  })

  it("does not insert delayed toolbar paste into a replaced graphic", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    let resolve!: (items: ClipboardItem[]) => void
    vi.spyOn(navigator.clipboard, "read").mockImplementation(() => new Promise(done => { resolve = done }))
    const pending = editor.features.manipulation.actions.paste({type: "paste"})
    const replacement = graphic.cloneNode(true) as SVGSVGElement
    graphic.replaceWith(replacement)
    editor.features.selection.captureElement(replacement)
    resolve([{types: ["text/plain"], getType: async () => new Blob(["Late text"]), presentationStyle: "unspecified"} as ClipboardItem])
    expect(await pending).toBe(false)
    expect(replacement.querySelector("text")).toBeNull()
  })

  it("pastes into an open shape label instead of adding another text box", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    graphic.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
    const proxy = editor.appendix.querySelector<HTMLTextAreaElement>(".◆graphic-label-input")!
    const data = new DataTransfer()
    data.setData("text/plain", "Pasted label")
    const paste = new ClipboardEvent("paste", {bubbles: true, composed: true, cancelable: true})
    Object.defineProperty(paste, "clipboardData", {value: data})
    proxy.dispatchEvent(paste)
    expect(paste.defaultPrevented).toBe(true)
    expect(graphic.querySelectorAll("text")).toHaveLength(1)
    expect(graphic.querySelector("text")).toHaveTextContent("Pasted label")
    vi.spyOn(navigator.clipboard, "read").mockResolvedValue([
      {types: ["text/plain"], getType: async () => new Blob(["!"]), presentationStyle: "unspecified"} as ClipboardItem,
    ])
    expect(await editor.features.manipulation.actions.paste({type: "paste"})).toBe(true)
    expect(graphic.querySelector("text")).toHaveTextContent("Pasted label!")
    expect(graphic.querySelectorAll("text")).toHaveLength(1)
    proxy.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
    expect(graphic.querySelector('[class*="◆graphic-text-editing"]')).toBeNull()
    expect(editor.appendix.querySelector(".◆graphic-label-input")).toBeNull()
  })

  it("discards delayed toolbar paste when the caret moves inside the same graphic label", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    graphic.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
    const text = graphic.querySelector("text")!
    text.textContent = "Label"
    const node = text.firstChild!
    document.getSelection()!.collapse(node, 1)
    let resolve!: (items: ClipboardItem[]) => void
    vi.spyOn(navigator.clipboard, "read").mockImplementation(() => new Promise(done => { resolve = done }))

    const pending = editor.features.manipulation.actions.paste({type: "paste"})
    document.getSelection()!.collapse(node, 4)
    resolve([new ClipboardItem({"text/plain": "Clipboard"})])

    expect(await pending).toBe(false)
    expect(text.textContent).toBe("Label")
  })

  it.each(["standalone", "canvas", "preview"])("creates a text box without background or border in %s insertion", mode => {
    let graphic: SVGSVGElement
    if(mode === "preview") graphic = editor.features.graphic.createGraphic("text-box")
    else {
      editor.features.graphic.actions.insertGraphic({type: "insertGraphic", ...(mode === "standalone" ? {shape: "text-box" as const} : {})})
      graphic = document.querySelector("svg")!
      if(mode === "canvas") editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "text-box", paint: {opacity: "0.5"}})
    }
    expect(graphic.querySelector("path")).toHaveAttribute("fill", "none")
    expect(graphic.querySelector("path")).toHaveAttribute("stroke", "none")
    expect(graphic.querySelector("text")).toHaveTextContent("Text")
    expect(graphic.querySelector("text")).toHaveAttribute("fill", "#0f172a")
    const textBoxPath = graphic.querySelector("path")!, bounds = readGraphicPreset(textBoxPath)!.bounds
    expect(bounds.width).toBeLessThan(240)
    expect(bounds.height).toBeLessThan(240)
    expect(graphic.querySelector("text")!.getAttribute("x")!.split(/\s+/).length).toBe(4)
    expect(graphic.querySelector("text")!.getAttribute("y")!.split(/\s+/).length).toBe(4)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("allows explicit text box background and border paint", () => {
    const graphic = editor.features.graphic.createGraphic("text-box", {fill: "red", stroke: "blue"})
    expect(graphic.querySelector("path")).toHaveAttribute("fill", "red")
    expect(graphic.querySelector("path")).toHaveAttribute("stroke", "blue")
  })

  it("fits text boxes to label content, wraps long text, and refits after font-size changes", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "text-box"})
    const graphic = document.querySelector("svg")!, shape = graphic.querySelector("g")!
    const path = shape.querySelector("path")!, text = shape.querySelector("text")!
    const bounds = () => readGraphicPreset(path)!.bounds
    const short = bounds()
    expect(short.width).toBeLessThan(240)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: `${"extraordinarilylongword".repeat(5)} ${"word ".repeat(60)}`})
    const long = bounds()
    expect(long.width).toBeLessThanOrEqual(496.001)
    expect(long.height).toBeGreaterThan(short.height)
    expect(new Set(text.getAttribute("y")!.split(/\s+/)).size).toBeGreaterThan(1)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: "x"})
    const tiny = bounds()
    expect(tiny.width).toBeLessThan(long.width)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "font-size", value: "72"})
    expect(bounds().height, `${text.getAttribute("font-size")} ${text.style.fontSize} ${getComputedStyle(text).fontSize}`).toBeGreaterThan(tiny.height)
    expect(text.textContent).toBe("x")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("keeps fitted text-box size through moves and rotation, and uses resize width as its wrap cap", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "text-box"})
    const graphic = document.querySelector("svg")!, shape = graphic.querySelector("g")!
    const path = shape.querySelector("path")!, text = shape.querySelector("text")!
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: "A moderately long fitted label"})
    const initial = readGraphicPreset(path)!.bounds
    const xBefore = text.getAttribute("x")!.split(/\s+/).map(Number)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "rotation", value: "35"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "x", value: String(initial.x + 80)})
    const moved = readGraphicPreset(path)!.bounds
    expect(moved.width).toBeCloseTo(initial.width)
    expect(moved.height).toBeCloseTo(initial.height)
    expect(moved.x + moved.width / 2).toBeCloseTo(initial.x + initial.width / 2 + 80)
    expect(text.getAttribute("x")!.split(/\s+/).map(Number).map((value, index) => value - xBefore[index]).every(value => Math.abs(value - 80) < .001)).toBe(true)
    expect(shape.getAttribute("transform")).toMatch(/^rotate\(35 /)
    const heightBeforeResize = moved.height
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "200"})
    expect(text.style.inlineSize).toBe("184px")
    expect(readGraphicPreset(path)!.bounds.width).toBeLessThanOrEqual(200.001)
    expect(readGraphicPreset(path)!.bounds.height).toBeGreaterThan(heightBeforeResize)
  })

  it.each(["rectangle", "diamond", "rounded-rectangle"] as const)("wraps $shape labels within the unchanged shape frame and reflows after width and font changes", shape => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape})
    clickShape(document.querySelector("svg")!.firstElementChild!)
    const graphic = document.querySelector("svg")!, source = editor.features.graphic.selectedShape!
    const geometry = source.localName === "g" ? source.firstElementChild! : source
    const geometryState = () => [...geometry.attributes].filter(attribute => attribute.name !== "class").map(attribute => [attribute.name,attribute.value])
    const originalGeometry = geometryState()
    const initialWidth = Number(editor.features.graphic.getState()!.parameters!.width)
    const content = "word ".repeat(100)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: content})
    const group = graphic.querySelector("g")!, text = group.querySelector("text")!
    const initialRows = new Set(text.getAttribute("y")!.trim().split(/\s+/)).size
    expect(text.textContent).toBe(content)
    expect(text.querySelectorAll("tspan")).toHaveLength(0)
    expect(parseFloat(text.style.inlineSize)).toBeCloseTo(initialWidth - 16)
    expect(initialRows).toBeGreaterThan(1)
    expect(geometryState()).toEqual(originalGeometry)

    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "720"})
    const wideRows = new Set(text.getAttribute("y")!.trim().split(/\s+/)).size
    expect(parseFloat(text.style.inlineSize)).toBeCloseTo(704)
    expect(wideRows).toBeLessThan(initialRows)
    expect(geometryState()).not.toEqual(originalGeometry)
    const wideScale=Number(text.style.scale || 1)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "font-size", value: "72"})
    expect(text.getAttribute("font-size")).toBe("72")
    expect(Number(text.style.scale)).toBeLessThan(wideScale)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("inserts painted shapes in one undo step while preserving unfamiliar content", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.insertAdjacentHTML("beforeend", '<!--keep--><g><path d="M0 0L5 5"/></g>')
    const sibling = graphic.lastElementChild!
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const paint = {fill: "#60a5fa", stroke: "#1d4ed8", "stroke-width": "8", opacity: "0.5"}
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "heart", paint})
    const shape = graphic.lastElementChild!
    for(const [name, value] of Object.entries(paint)) expect(shape).toHaveAttribute(name, value)
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(graphic.children[0]).toBe(sibling)
    await mutationsDelivered()
    expect(await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"})).not.toContain("◆")
    editor.features.history.actions.undo({type: "undo"})
    expect(graphic.children).toHaveLength(1)
    expect(graphic.children[0]).toBe(sibling)
    editor.features.history.actions.redo({type: "redo"})
    for(const [name, value] of Object.entries(paint)) expect(graphic.lastElementChild).toHaveAttribute(name, value)
  })

  it.each(["line", "connector", "curved-connector-arrow"] as const)("keeps %s unfilled with insertion modifiers", shape => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: shape, paint: {fill: "red", stroke: "blue"}})
    expect(document.querySelector("svg")!.lastElementChild).toHaveAttribute("fill", "none")
    expect(document.querySelector("svg")!.lastElementChild).toHaveAttribute("stroke", "blue")
  })

  it("does nothing when the captured canvas was removed before a key is pressed", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.remove()
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "heart", paint: {fill: "red"}})
    expect(graphic.children).toHaveLength(0)
    expect(document.querySelector("svg")).toBeNull()
  })

  it("drops keyboard shapes at SVG coordinates with paint and one undo step", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.insertAdjacentHTML("beforeend", '<!--keep--><g><path d="M0 0L5 5"/></g>')
    const sibling = graphic.lastElementChild!
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 2, b: 0, c: 0, d: 2, e: 100, f: 50})})
    await mutationsDelivered()
    const data = new DataTransfer()
    data.setData(graphicShapeDragType, JSON.stringify({shape: "ellipse", paint: {fill: "red", stroke: "blue"}}))
    const over = imageDragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: data, clientX: 500, clientY: 350})
    graphic.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    expect(data.dropEffect).toBe("copy")
    const drop = imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data, clientX: 500, clientY: 350})
    graphic.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    const shape = graphic.querySelector("ellipse")!
    expect(shape).toHaveAttribute("cx", "200")
    expect(shape).toHaveAttribute("cy", "150")
    expect(shape).toHaveAttribute("fill", "red")
    expect(shape).toHaveAttribute("stroke", "blue")
    expect(graphic.children[0]).toBe(sibling)
    await mutationsDelivered()
    expect(await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"})).not.toContain("◆")
    editor.features.history.actions.undo({type: "undo"})
    expect(graphic.querySelector("ellipse")).toBeNull()
    editor.features.history.actions.redo({type: "redo"})
    expect(graphic.querySelector("ellipse")).toHaveAttribute("fill", "red")
  })

  it("keeps keyboard shape drags within the captured graphic without moving document selection", () => {
    document.body.innerHTML = '<p>Before</p><svg viewBox="0 0 400 200"><!--keep--><rect x="20" y="20" width="40" height="40"/></svg><svg viewBox="0 0 400 200"></svg><p>After</p>'
    const [graphic, other] = document.querySelectorAll("svg")
    const paragraph = document.querySelector("p")!
    Object.defineProperty(graphic,"getScreenCTM",{value:() => ({a:2,b:0,c:0,d:2,e:100,f:50})})
    editor.features.selection.captureElement(graphic)
    const before = editor.toHTML(true)
    const selection = document.getSelection()!, anchor = selection.anchorNode, offset = selection.anchorOffset
    const data = new DataTransfer()
    data.setData(graphicShapeDragType,JSON.stringify({shape:"ellipse",paint:{fill:"red"}}))
    const capture = vi.spyOn(editor.features.selection,"captureElement")
    // Values are unavailable on native dragover; only MIME types are exposed.
    const protectedRead = vi.spyOn(data,"getData").mockReturnValue("")
    for(const [target,x,y,effect] of [[paragraph,10,10,"none"],[other,500,250,"none"],[graphic,500,250,"copy"],[graphic,950,250,"none"],[paragraph,10,10,"none"]] as const) {
      target.dispatchEvent(imageDragEvent("dragover",{bubbles:true,cancelable:true,dataTransfer:data,clientX:x,clientY:y}))
      expect(data.dropEffect).toBe(effect)
      editor.features.selection.processSelection()
      expect(editor.features.selection.captureSelectedElement).toBe(graphic)
      expect(selection.anchorNode).toBe(anchor)
      expect(selection.anchorOffset).toBe(offset)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    }
    expect(protectedRead).not.toHaveBeenCalled()
    protectedRead.mockRestore()
    for(const [target,x,y] of [[paragraph,10,10],[other,500,250],[graphic,950,250]] as const) {
      const drop = imageDragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data,clientX:x,clientY:y})
      target.dispatchEvent(drop)
      expect(drop.defaultPrevented).toBe(true)
      expect(data.dropEffect).toBe("none")
      expect(editor.toHTML(true)).toBe(before)
      expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    }
    graphic.dispatchEvent(imageDragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data,clientX:500,clientY:250}))
    expect(graphic.querySelector("ellipse")).toHaveAttribute("cx","200")
    expect(graphic.querySelector("ellipse")).toHaveAttribute("cy","100")
    expect(editor.features.graphic.selectedShape).toBe(graphic.querySelector("ellipse"))
    expect(capture).not.toHaveBeenCalled()
    expect(other.children).toHaveLength(0)
    expect(document.querySelectorAll("svg")).toHaveLength(2)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
  })

  it.each(["unselected","removed","replaced","locked"])("rejects keyboard shape drops when the captured graphic is %s", state => {
    document.body.innerHTML = '<svg viewBox="0 0 400 200"></svg><p>Keep</p>'
    const graphic = document.querySelector("svg")!
    editor.features.selection.captureElement(graphic)
    const data = new DataTransfer()
    data.setData(graphicShapeDragType,JSON.stringify({shape:"ellipse"}))
    if(state === "unselected") editor.features.selection.selectElement(graphic)
    else if(state === "removed") graphic.remove()
    else if(state === "replaced") graphic.replaceWith(graphic.cloneNode(true))
    else editor.lockEditing("shape-drop-test")
    const target = document.querySelector("svg") ?? document.body
    const before = editor.toHTML(true)
    target.dispatchEvent(imageDragEvent("dragover",{bubbles:true,cancelable:true,dataTransfer:data,clientX:100,clientY:100}))
    target.dispatchEvent(imageDragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data,clientX:100,clientY:100}))
    expect(data.dropEffect).toBe("none")
    expect(editor.toHTML(true)).toBe(before)
    expect(document.querySelector("ellipse")).toBeNull()
    if(state === "locked") editor.unlockEditing("shape-drop-test")
  })

  it.each(["audio/mpeg", "video/mp4"])("inserts %s files into an existing graphic and supports undo", async mime => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    const sibling = graphic.lastElementChild
    await mutationsDelivered()
    const data = new DataTransfer()
    data.items.add(new File(["media"], "media", {type: mime}))
    const over = imageDragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: data})
    graphic.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    const drop = imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data, clientX: 200, clientY: 100})
    graphic.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    const container = graphic.querySelector("foreignObject")!
    expect(container).not.toBeNull()
    const media = container.querySelector(mime.startsWith("video") ? "video" : "audio")!
    expect(media.getAttribute("src")).toMatch(/^blob:/)
    expect(media).toHaveAttribute("controls")
    expect(graphic.firstElementChild).toBe(sibling)
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(graphic.querySelector("foreignObject")).toBeNull()
    editor.features.history.actions.redo({type: "redo"})
    expect(graphic.querySelector("foreignObject")).not.toBeNull()
  })

  it("rejects invalid, locked, widget and disconnected shape drops", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    const data = new DataTransfer()
    for(const payload of ["{", JSON.stringify({shape: "unknown"}), "null"]) {
      data.setData(graphicShapeDragType, payload)
      graphic.dispatchEvent(imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data}))
      expect(graphic.children).toHaveLength(0)
    }
    data.setData(graphicShapeDragType, JSON.stringify({shape: "rectangle"}))
    editor.lockEditing("shape-test")
    graphic.dispatchEvent(imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data}))
    editor.unlockEditing("shape-test")
    const widget = document.createElement("test-widget")
    document.body.append(widget)
    widget.append(graphic)
    graphic.dispatchEvent(imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data}))
    graphic.remove()
    graphic.dispatchEvent(imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data}))
    expect(graphic.children).toHaveLength(0)
  })

  it("reuses image source controls for a native SVG image and preserves canvas capture", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "image"})
    const graphic = document.querySelector("svg")!
    const image = graphic.querySelector("image")!
    const placeholder = editor.features.media.placeholder
    expect(placeholder.target).toBe(image)
    expect(placeholder.element.getRootNode()).toBe(editor.appendix)
    expect(placeholder.root.querySelector<HTMLInputElement>(".picker")!.accept).toBe("image/*")
    expect(placeholder.root.querySelector<HTMLButtonElement>(".screen")!.hidden).toBe(false)
    expect(placeholder.root.querySelector<HTMLButtonElement>(".record")!.hidden).toBe(false)
    placeholder.root.querySelector(".url")!.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0}))
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    const input = placeholder.root.querySelector<HTMLInputElement>(".url")!
    // Native shadow-input selection can be exposed as a collapsed BODY
    // range. Shared DOM refreshes still process selection during input focus.
    document.getSelection()!.collapse(document.body, 0)
    editor.features.selection.processSelection(undefined, {scrollIntoView: false})
    await mutationsDelivered()
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(editor.features.graphic.selectedShape).toBe(image)
    expect(placeholder.target).toBe(image)
    expect(placeholder.root.activeElement).toBe(input)
    for(const event of [
      new KeyboardEvent("keydown", {key: "Delete", bubbles: true, composed: true, cancelable: true}),
      new KeyboardEvent("keydown", {key: "a", bubbles: true, composed: true, cancelable: true}),
      new InputEvent("beforeinput", {inputType: "insertText", data: "a", bubbles: true, composed: true, cancelable: true}),
      new Event("paste", {bubbles: true, composed: true, cancelable: true}),
    ]) {
      input.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(image.isConnected).toBe(true)
    }
    input.value = "https://example.com/photo.png"
    placeholder.root.querySelector<HTMLButtonElement>(".apply")!.click()
    expect(image).toHaveAttribute("href", input.value)
    expect(placeholder.element).not.toHaveAttribute("data-open")
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "480"})
    expect(image).toHaveAttribute("width", "480")
    await mutationsDelivered()
    expect(editor.toHTML(true)).toContain('href="https://example.com/photo.png"')
    expect(editor.doc.body.toString()).not.toContain("◆")
    expect(editor.doc.body.toString()).toContain("https://example.com/photo.png")
    expect(editor.toHTML(true)).not.toContain("media-placeholder")
  })

  it("releases graphic image selection when source input focus moves back to authored text", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "image"})
    const image = document.querySelector("svg image")!
    const paragraph = document.createElement("p")
    paragraph.textContent = "Outside the graphic"
    document.body.append(paragraph)
    const placeholder = editor.features.media.placeholder
    expect(placeholder.root.activeElement).toBe(placeholder.root.querySelector(".url"))
    document.body.focus()
    $.move(paragraph.firstChild!, 1)
    await mutationsDelivered()
    document.dispatchEvent(new Event("selectionchange"))
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(editor.features.graphic.selectedShape).toBeNull()
    expect(hasPresentationState(image, "graphic-shape-selected")).toBe(false)
    expect(placeholder.element).not.toHaveAttribute("data-open")
    expect(document.getSelection()!.anchorNode).toBe(paragraph.firstChild)
  })

  it("captures an image on the consumed pointer press before its move or source controls start", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "image"})
    const graphic = document.querySelector("svg")!, image = graphic.querySelector("image")!
    const paragraph = document.createElement("p")
    paragraph.textContent = "Outside the graphic"
    graphic.after(paragraph)
    document.body.focus()
    $.move(paragraph.firstChild!, 1)
    await mutationsDelivered()
    document.dispatchEvent(new Event("selectionchange"))
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    const down = new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 9})

    image.dispatchEvent(down)

    expect(down.defaultPrevented).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(editor.features.graphic.selectedShape).toBe(image)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 9}))
    expect(editor.features.media.placeholder.target).toBe(image)
    expect(editor.features.media.placeholder.root.activeElement).toBe(editor.features.media.placeholder.root.querySelector(".url"))
  })

  it("loads a graphic image from the shared file picker", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "image"})
    const image = document.querySelector("svg image")!
    const picker = editor.features.media.placeholder.root.querySelector<HTMLInputElement>(".picker")!
    Object.defineProperty(picker, "files", {value: [new File(["image"], "photo.png", {type: "image/png"})]})
    picker.dispatchEvent(new Event("change"))
    await vi.waitFor(() => expect(image.getAttribute("href")).toMatch(/^blob:/))
    expect(await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"})).toContain(`data:image/png;base64,${btoa("image")}`)
    expect(image.getAttribute("href")).toMatch(/^blob:/)
  })

  it("drops image URLs at SVG coordinates without changing unfamiliar siblings, with undo and redo", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.insertAdjacentHTML("beforeend", '<!--keep--><g><path d="M0 0L5 5"/></g>')
    const sibling = graphic.lastElementChild!
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 2, b: 0, c: 0, d: 2, e: 100, f: 50})})
    await mutationsDelivered()
    const data = new DataTransfer()
    data.setData("text/html", '<img src="https://example.com/photo.png">')
    data.setData("text/plain", "Image fallback text")
    const over = imageDragEvent("dragover", {bubbles: true, cancelable: true, dataTransfer: data})
    graphic.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    const event = imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data, clientX: 500, clientY: 350})
    graphic.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    const image = graphic.querySelector("image")!
    expect(image).toHaveAttribute("href", "https://example.com/photo.png")
    expect(image).toHaveAttribute("x", "120")
    expect(image).toHaveAttribute("y", "90")
    expect(graphic.children[0]).toBe(sibling)
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(graphic.querySelector("image")).toBeNull()
    expect(graphic.children[0]).toBe(sibling)
    editor.features.history.actions.redo({type: "redo"})
    expect(graphic.querySelector("image")).toHaveAttribute("href", "https://example.com/photo.png")
  })

  it.each(["removed", "disabled", "locked", "moved into widget"])("ignores an image file drop when the target is %s", state => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "image"})
    const graphic = document.querySelector("svg")!
    const image = graphic.querySelector("image")!
    const data = new DataTransfer()
    data.items.add(new File(["image"], "photo.png", {type: "image/png"}))
    if(state === "removed") graphic.remove()
    else if(state === "disabled") editor.features.graphic.disable()
    else if(state === "locked") vi.spyOn(editor, "isEditingLocked", "get").mockReturnValue(true)
    else {
      const widget = document.createElement("image-widget")
      graphic.replaceWith(widget)
      widget.append(graphic)
    }
    const createURL = vi.spyOn(editor, "createMediaURL")
    graphic.dispatchEvent(imageDragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data}))
    expect(createURL).not.toHaveBeenCalled()
    expect(image.getAttribute("href")).toBeNull()
    expect(graphic.querySelectorAll("image")).toHaveLength(1)
  })

  it("fills an empty image on file drop and removes source controls after external changes", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "image"})
    const image = document.querySelector("svg image")!
    const data = new DataTransfer()
    data.items.add(new File(["image"], "photo.png", {type: "image/png"}))
    data.items.add(new File(["unused"], "extra.png", {type: "image/png"}))
    const createURL = vi.spyOn(editor, "createMediaURL")
    const drop = imageDragEvent("drop", {bubbles: true, composed: true, cancelable: true, dataTransfer: data})
    editor.features.media.placeholder.element.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(image.getAttribute("href")).toMatch(/^blob:/))
    expect(createURL).toHaveBeenCalledOnce()
    expect(document.querySelectorAll("svg image")).toHaveLength(1)
    image.removeAttribute("href")
    await mutationsDelivered()
    expect(editor.features.media.placeholder.target).toBe(image)
    image.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", "remote.png")
    await mutationsDelivered()
    expect(editor.features.media.placeholder.target).toBeNull()
    expect(hasPresentationState(image, "media-empty")).toBe(false)
  })

  it("imports SVG in place, preserving unfamiliar content, and exports without markers", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const old = document.querySelector("svg")!
    const pending = editor.features.graphic.actions.importGraphic({type: "importGraphic"})
    const input = editor.appendix.querySelector<HTMLInputElement>('input[type="file"]')!
    expect(input.accept).toBe(".svg,image/svg+xml")
    expect(document.body.querySelector('input[type="file"]')).toBeNull()
    Object.defineProperty(input, "files", {value: [{name: "drawing.svg", text: async () =>
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 42 24"><!--keep--><defs><linearGradient id="paint"/></defs><g class="authored ◆selected"><path d="M0 0L5 5"/></g></svg>'}]})
    input.dispatchEvent(new Event("change"))
    await pending
    expect(old.isConnected).toBe(false)
    const source = (await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"}))!
    expect(source).toContain('viewBox="0 0 42 24"')
    expect(source).toContain("<!--keep-->")
    expect(source).toContain("linearGradient")
    expect(source).toContain('class="authored"')
    expect(source).not.toContain("◆")
    expect(input.isConnected).toBe(false)
  })

  it("imports a host-picked SVG at the original graphic with undo and redo", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const target = document.querySelector("svg")!
    target.innerHTML = '<!--original--><path d="M0 0L5 5"/>'
    await mutationsDelivered()
    const click = vi.spyOn(HTMLInputElement.prototype, "click")
    expect(editor.features.graphic.actions.importGraphic({type: "importGraphic", pickerId: "host"})).toBe(true)
    expect(click).not.toHaveBeenCalled()
    expect(editor.appendix.querySelector('input[type="file"]')).toBeNull()
    const sibling = document.createElementNS(SVG_NAMESPACE, "svg")
    document.body.append(sibling)
    editor.features.selection.captureElement(sibling)
    await mutationsDelivered()
    const file = new File(['<svg xmlns="http://www.w3.org/2000/svg"><!--keep--><g class="authored ◆selected"><circle r="7"/></g></svg>'], "drawing.svg")
    await editor.features.graphic.actions.setGraphicFile({type: "setGraphicFile", file, pickerId: "host"})
    await mutationsDelivered()
    expect(target.isConnected).toBe(false)
    expect(sibling.isConnected).toBe(true)
    expect(document.querySelector("svg circle")).not.toBeNull()
    const source = await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"})
    expect(source).toContain("<!--keep-->")
    expect(source).toContain('class="authored"')
    expect(source).not.toContain("◆")
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.features.history.actions.undo({type: "undo"})
    expect(document.querySelector("svg circle")).toBeNull()
    expect(document.querySelector("svg path")).not.toBeNull()
    editor.features.history.actions.redo({type: "redo"})
    expect(document.querySelector("svg circle")).not.toBeNull()
  })

  it.each(["removed", "replaced", "disabled", "locked", "moved into widget", "cancelled", "superseded"])("guards a host graphic import when %s while reading", async condition => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const target = document.querySelector("svg")!
    let finishRead!: (source: string) => void
    const file = new File([""], "drawing.svg")
    vi.spyOn(file, "text").mockImplementation(() => new Promise(resolve => { finishRead = resolve }))
    editor.features.graphic.actions.importGraphic({type: "importGraphic", pickerId: "first"})
    const pending = editor.features.graphic.actions.setGraphicFile({type: "setGraphicFile", file, pickerId: "first"})
    if(condition === "removed") target.remove()
    else if(condition === "replaced") target.replaceWith(document.createElementNS(SVG_NAMESPACE, "svg"))
    else if(condition === "disabled") editor.features.graphic.disable()
    else if(condition === "locked") vi.spyOn(editor, "isEditingLocked", "get").mockReturnValue(true)
    else if(condition === "moved into widget") {
      const widget = document.createElement("graphic-widget")
      target.replaceWith(widget)
      widget.append(target)
    }
    else if(condition === "cancelled") await editor.features.graphic.actions.setGraphicFile({type: "setGraphicFile", file: null, pickerId: "first"})
    else editor.features.graphic.actions.importGraphic({type: "importGraphic", pickerId: "next"})
    finishRead('<svg xmlns="http://www.w3.org/2000/svg"><circle r="7"/></svg>')
    await pending
    expect(document.querySelector("svg circle")).toBeNull()
    expect(editor.appendix.querySelector('input[type="file"]')).toBeNull()
    if(condition === "superseded") {
      await editor.features.graphic.actions.setGraphicFile({type: "setGraphicFile", file: null, pickerId: "first"})
      await editor.features.graphic.actions.setGraphicFile({type: "setGraphicFile", file: new File(['<svg xmlns="http://www.w3.org/2000/svg"><rect width="10"/></svg>'], "next.svg"), pickerId: "next"})
      expect(document.querySelector("svg rect")).not.toBeNull()
    }
  })

  it("rejects invalid host imports and allows another attempt", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const target = document.querySelector("svg")!
    editor.features.graphic.actions.importGraphic({type: "importGraphic", pickerId: "bad"})
    await expect(editor.features.graphic.actions.setGraphicFile({type: "setGraphicFile", file: new File(["<html/>"], "bad.svg"), pickerId: "bad"})).rejects.toThrow("valid SVG")
    expect(target.isConnected).toBe(true)
    editor.features.graphic.actions.importGraphic({type: "importGraphic", pickerId: "good"})
    await editor.features.graphic.actions.setGraphicFile({type: "setGraphicFile", file: new File(['<svg xmlns="http://www.w3.org/2000/svg"><circle/></svg>'], "good.svg"), pickerId: "good"})
    expect(document.querySelector("svg circle")).not.toBeNull()
  })

  it("strips active SVG content and root attributes on import while preserving safe namespaced content", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const pending = editor.features.graphic.actions.importGraphic({type: "importGraphic"})
    const input = editor.appendix.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, "files", {value: [{name: "untrusted.svg", text: async () =>
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:ww="urn:example:widget" viewBox="0 0 42 24" onload="run()" href="javascript:run()" style="background:url(javascript:run())"><!--keep--><g onclick="run()"><ww:widget data-safe="yes"><ww:part/></ww:widget><script>run()</script></g></svg>'}]})
    input.dispatchEvent(new Event("change"))
    await pending

    const source = (await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"}))!
    const parsed = new DOMParser().parseFromString(source, "image/svg+xml")
    const root = parsed.documentElement
    expect(root).toHaveAttribute("viewBox", "0 0 42 24")
    expect(root.hasAttribute("onload")).toBe(false)
    expect(root.hasAttribute("href")).toBe(false)
    expect(root.hasAttribute("style")).toBe(false)
    expect(root.querySelector("script, [onclick]")).toBeNull()
    const widget = root.querySelector("g")?.firstElementChild
    expect(widget?.localName).toBe("widget")
    expect(widget?.namespaceURI).toBe("urn:example:widget")
    expect(widget?.getAttribute("data-safe")).toBe("yes")
    expect(root.childNodes[0].nodeType).toBe(Node.COMMENT_NODE)
    expect(root.childNodes[0].textContent).toBe("keep")
  })

  it("inserts an imported graphic at the selection and supports undo and redo", async () => {
    const pending = editor.features.graphic.actions.importGraphic({type: "importGraphic"})
    const input = editor.appendix.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, "files", {value: [{name: "new.svg", text: async () =>
      '<svg xmlns="http://www.w3.org/2000/svg"><circle r="12"/></svg>'}]})
    input.dispatchEvent(new Event("change"))
    await pending
    await mutationsDelivered()
    expect(document.querySelector("svg circle")).not.toBeNull()
    editor.features.history.actions.undo({type: "undo"})
    expect(document.querySelector("svg")).toBeNull()
    editor.features.history.actions.redo({type: "redo"})
    expect(document.querySelector("svg circle")).not.toBeNull()
  })

  it("leaves the graphic untouched on invalid SVG and cleans up cancelled imports", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    const pending = editor.features.graphic.actions.importGraphic({type: "importGraphic"})
    const input = editor.appendix.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, "files", {value: [{name: "bad.svg", text: async () => '<html></html>'}]})
    input.dispatchEvent(new Event("change"))
    await expect(pending).rejects.toThrow()
    expect(graphic.isConnected).toBe(true)
    const cancelled = editor.features.graphic.actions.importGraphic({type: "importGraphic"})
    editor.appendix.querySelector('input[type="file"]')!.dispatchEvent(new Event("cancel"))
    await cancelled
    expect(editor.appendix.querySelector('input[type="file"]')).toBeNull()
  })

  it("does not reinsert a graphic removed while a file is being read", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    const pending = editor.features.graphic.actions.importGraphic({type: "importGraphic"})
    const input = editor.appendix.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, "files", {value: [{name: "drawing.svg", text: async () => {
      graphic.remove()
      return '<svg xmlns="http://www.w3.org/2000/svg"/>'
    }}]})
    input.dispatchEvent(new Event("change"))
    await pending
    expect(document.querySelector("svg")).toBeNull()
  })

  it("does not replace a graphic moved into an atomic widget while a file is being read", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    let finishRead!: (source: string) => void
    const pending = editor.features.graphic.actions.importGraphic({type: "importGraphic"})
    const input = editor.appendix.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, "files", {value: [{name: "drawing.svg", text: () => new Promise<string>(resolve => {
      finishRead = resolve
    })}]})
    input.dispatchEvent(new Event("change"))

    const widget = document.createElement("demo-graphic-widget")
    document.body.append(widget)
    widget.append(graphic)
    finishRead('<svg xmlns="http://www.w3.org/2000/svg"><circle r="7"/></svg>')
    await pending

    expect(graphic.isConnected).toBe(true)
    expect(widget.querySelector("svg circle")).toBeNull()
  })

  it("shows a move cursor over preset paths inside a captured graphic", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "heart"})
    const graphic = document.querySelector("svg")!
    const path = graphic.querySelector("path")!
    editor.features.selection.captureElement(graphic)
    editor.doc.flushDOMChanges()
    flushPresentationStyles(document)

    expect(getComputedStyle(graphic).cursor).toBe("crosshair")
    expect(getComputedStyle(path).cursor).toBe("move")

    const group = document.createElementNS(SVG_NAMESPACE, "g")
    graphic.append(group)
    group.append(path)
    expect(getComputedStyle(path).cursor).toBe("move")

    setPresentationState(document.body, "graphic-panning")
    const cursorRule = document.adoptedStyleSheets.flatMap(sheet => Array.from(sheet.cssRules))
      .find(rule => (rule as CSSStyleRule).style?.cursor === "grabbing") as CSSStyleRule
    expect(cursorRule.selectorText).toContain(":where(body)")
    expect(cursorRule.style.getPropertyPriority("cursor")).toBe("important")
  })

  it("recognizes labeled shape roots without normalizing unfamiliar SVG groups", () => {
    const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
    graphic.innerHTML = `
      <g id="unfamiliar"><rect x="0" y="0" width="10" height="10"/><rect x="20" y="0" width="10" height="10"/></g>
      <g id="labeled"><polygon points="50,0 100,50 50,100 0,50"/><text>Choice</text></g>
    `
    document.body.append(graphic)

    const unfamiliar = graphic.querySelector("#unfamiliar")!
    const labeled = graphic.querySelector("#labeled")!
    expect(graphicShapeType(unfamiliar)).toBeNull()
    expect(graphicShapeType(labeled)).toBe("diamond")
    expect(graphicShapeForNode(labeled.querySelector("text"))).toBe(labeled)
    expect(graphicShapeRoots(graphic)).toEqual([
      ...Array.from(unfamiliar.querySelectorAll("rect")),
      labeled,
    ])
    expect(unfamiliar.children).toHaveLength(2)
  })

  it("inserts an empty native 16:9 SVG drawing area", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})

    const graphic = document.querySelector("svg")!
    expect(graphic.namespaceURI).toBe(SVG_NAMESPACE)
    expect(graphic).toHaveAttribute("viewBox", "0 0 1600 900")
    expect(graphic).toHaveAttribute("width", "100%")
    expect(graphic.children).toHaveLength(0)
    expect($.selectedElement).toBe(graphic)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(hasPresentationState(graphic, "element-selected") && hasPresentationState(graphic, "element-capture-selected")).toBe(true)
    expect(editor.features.graphic.getState()).toMatchObject({active: true, capture: true})
    expect(editor.toHTML(true)).toMatch(/<svg viewBox="0 0 1600 900" width="100%" id="ww-[^"]+"><\/svg>/)
  })

  it("edits alternative text on the selected SVG without changing its content", () => {
    document.body.innerHTML = '<svg viewBox="0 0 100 50"><!--keep--><custom-shape></custom-shape></svg><p>After</p>'
    const graphic = document.querySelector("svg")!
    const content = graphic.innerHTML
    $.selectElement(graphic)
    editor.features.selection.processSelection()

    expect(editor.features.graphic.actions.setGraphicAlternativeText({type: "setGraphicAlternativeText", value: "A diagram"})).toBe(true)
    expect(graphic).toHaveAttribute("aria-label", "A diagram")
    expect(graphic.innerHTML).toBe(content)
    expect(editor.features.graphic.getState()?.alternativeText).toBe("A diagram")
    expect(editor.toHTML(true)).toContain('aria-label="A diagram"')

    expect(editor.features.graphic.actions.setGraphicAlternativeText({type: "setGraphicAlternativeText", value: null})).toBe(true)
    expect(graphic).not.toHaveAttribute("aria-label")
    expect(editor.features.graphic.getState()?.alternativeText).toBeUndefined()
  })

  it("floats a freshly inserted empty graphic from its Move handle", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    const previousStyle = document.body.getAttribute("style")
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    try {
      vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
      vi.spyOn(graphic, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 405))
      const mover = editor.features.transformation.overlay.querySelector<HTMLElement>("#◆transform-overlay-mover")!
      expect(mover.draggable).toBe(true)
      expect(editor.features.selection.captureSelectedElement).toBe(graphic)
      const dataTransfer = new DataTransfer()
      vi.spyOn(dataTransfer, "setDragImage").mockImplementation(() => {})
      mover.dispatchEvent(imageDragEvent("dragstart", {dataTransfer, bubbles:true, composed:true, cancelable:true}))
      expect(editor.features.manipulation.draggedElement).toBe(graphic)
      const point = {dataTransfer, clientX:1395, clientY:695, bubbles:true, composed:true, cancelable:true}
      document.body.dispatchEvent(imageDragEvent("dragover", point))
      expect(editor.appendix.querySelector("#◆float-drop-preview")).not.toBeNull()
      document.body.dispatchEvent(imageDragEvent("drop", point))
      expect(graphic).toHaveClass("ww-float-right")
      expect(graphic.style.position).toBe("")
      expect(graphic.children).toHaveLength(0)
      expect(editor.features.manipulation.draggedElement).toBeNull()
    }
    finally {
      if(previousStyle === null) document.body.removeAttribute("style")
      else document.body.setAttribute("style", previousStyle)
    }
  })

  it("uses tight native preset bounds for selection, movement, and size parameters without changing the design frame", async () => {
    await withNativePresetBounds(async () => {
      editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
      const graphic = document.querySelector("svg")!
      Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
      editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "lightning-bolt"})
      const shape = graphic.querySelector("path")!, before = readGraphicPreset(shape)!
      const bounds = boundsForPoints(graphicPathGeometry(shape)!.points)
      expect(bounds.width).toBeCloseTo(148.8)
      expect(Number(editor.features.graphic.getState()!.parameters!.x)).toBeCloseTo(bounds.x)
      expect(editor.features.graphic.getState()!.parameters).toMatchObject({width: "148.8", height: "240"})
      const outline = editor.appendix.querySelector(".◆graphic-selection-outline")!
      expect(outline.getAttribute("points")!.split(" ")[0]).toBe(`${bounds.x},${bounds.y}`)
      await mutationsDelivered()
      editor.doc.stopCapturing()
      editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "x", value: String(bounds.x + 50)})
      let after = readGraphicPreset(shape)!
      expect(after.bounds.x).toBeCloseTo(before.bounds.x + 50)
      expect(after.bounds.width).toBeCloseTo(before.bounds.width)
      expect(editor.features.graphic.getState()!.parameters!.width).toBe("148.8")
      editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "300"})
      after = readGraphicPreset(shape)!
      after.values.forEach((value, i) => expect(value).toBeCloseTo(before.values[i], 5))
      expect(boundsForPoints(graphicPathGeometry(shape)!.points).width).toBeCloseTo(300)
      expect(boundsForPoints(graphicPathGeometry(shape)!.points).x).toBeCloseTo(bounds.x + 50)
      expect(after.bounds.width).toBeCloseTo(before.bounds.width * 300 / bounds.width)
    })
  })

  it("fits detached preset insertion to native curve bounds and removes its appendix measurement", async () => {
    await withNativePresetBounds(() => {
      const graphic = editor.features.graphic.createGraphic("terminator")
      const path = graphic.querySelector("path")!, preset = readGraphicPreset(path)!
      expect(preset.bounds.width).toBeCloseTo(240)
      expect(preset.bounds.height).toBeCloseTo(240)
      expect(graphic).toHaveAttribute("viewBox", "693 388 214 124")
      expect(graphic).toHaveAttribute("width", "214")
      expect(graphic).toHaveAttribute("height", "124")
      expect(graphic.isConnected).toBe(false)
      expect(graphic.classList.length).toBe(0)
      expect(editor.appendix.querySelector(".◆graphic-measurement")).toBeNull()
      expect(editor.toHTML(true)).not.toContain("◆graphic-measurement")
    })
  })

  it("refreshes tight curve bounds after a POI change and undo without altering the preset frame", async () => {
    await withNativePresetBounds(async () => {
      editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
      editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "terminator"})
      const path = document.querySelector("svg path")!, before = readGraphicPreset(path)!
      expect(editor.features.graphic.getState()!.parameters!.width).toBe("210")
      await mutationsDelivered()
      editor.doc.stopCapturing()
      editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "adjust-roundness", value: "45"})
      await mutationsDelivered()
      for(const key of ["x", "y", "width", "height"] as const) expect(readGraphicPreset(path)!.bounds[key]).toBeCloseTo(before.bounds[key], 5)
      expect(editor.features.graphic.getState()!.parameters).toMatchObject({width: "186", height: "120"})
      editor.doc.undo()
      expect(editor.features.graphic.getState()!.parameters!.width).toBe("210")
      editor.doc.redo()
      expect(editor.features.graphic.getState()!.parameters!.width).toBe("186")
    })
  })

  it.each([false, true])("resizes a rotated preset's tight bounds without preview drift (from center: %s)", async fromCenter => {
    await withNativePresetBounds(async () => {
      editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
      const graphic = document.querySelector("svg")!
      Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
      editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "lightning-bolt"})
      const shape = graphic.querySelector("path")!, before = readGraphicPreset(shape)!, original = shape.getAttribute("d")!
      const {bounds: frame} = before, bounds = boundsForPoints(graphicPathGeometry(shape)!.points)
      const center = {x: frame.x + frame.width / 2, y: frame.y + frame.height / 2}
      shape.setAttribute("transform", `rotate(90 ${center.x} ${center.y})`)
      editor.features.graphic.refresh()
      await mutationsDelivered()
      editor.doc.stopCapturing()
      const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="resize-se"]')!
      const pointer = {bubbles: true, composed: true, button: 0, pointerId: 55, altKey: true, ctrlKey: fromCenter}
      handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top)}))
      for(const factor of [.5, 1, 1]) {
        const target = {x: bounds.x + bounds.width + 30 * factor, y: bounds.y + bounds.height + 40 * factor}
        document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: center.x - (target.y - center.y), clientY: center.y + (target.x - center.x)}))
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      }
      const preview = editor.appendix.querySelector(".◆graphic-preview path")!
      const previewBounds = boundsForPoints(graphicPathGeometry(preview)!.points)
      handle.dispatchEvent(new PointerEvent("pointerup", pointer))
      const after = boundsForPoints(graphicPathGeometry(shape)!.points)
      expect(after.width).toBeCloseTo(bounds.width + (fromCenter ? 60 : 30), 3)
      expect(after.height).toBeCloseTo(bounds.height + (fromCenter ? 80 : 40), 3)
      for(const key of ["x", "y", "width", "height"] as const) expect(after[key]).toBeCloseTo(previewBounds[key], 3)
      const nextFrame = readGraphicPreset(shape)!.bounds
      const nextCenter = {x: nextFrame.x + nextFrame.width / 2, y: nextFrame.y + nextFrame.height / 2}
      const anchor = fromCenter ? {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2} : bounds
      const nextAnchor = fromCenter ? {x: after.x + after.width / 2, y: after.y + after.height / 2} : after
      expect(nextCenter.x - (nextAnchor.y - nextCenter.y)).toBeCloseTo(center.x - (anchor.y - center.y), 3)
      expect(nextCenter.y + (nextAnchor.x - nextCenter.x)).toBeCloseTo(center.y + (anchor.x - center.x), 3)
      await mutationsDelivered()
      editor.doc.undo()
      expect(shape).toHaveAttribute("d", original)
      editor.doc.redo()
      expect(boundsForPoints(graphicPathGeometry(shape)!.points).width).toBeCloseTo(after.width, 3)
      expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
      expect(editor.toHTML(true)).not.toContain("◆")
    })
  })

  it.each([
    ["line-start-arrow", true, false],
    ["line-end-arrow", false, true],
    ["line-both-arrows", true, true],
  ] as const)("inserts %s as a straight connector with arrow markers, paint and undo", async (type, start, end) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    await mutationsDelivered()
    editor.doc.stopCapturing()
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: type, paint: {fill: "#ff0000", stroke: "#123456", "stroke-width": "8"}})
    const connector = graphic.querySelector("polyline")!
    expect(graphicShapeRoots(graphic)).toEqual([connector])
    const points = connector.getAttribute("points")!.split(/\s+/).map(point => point.split(",").map(Number))
    expect(points).toHaveLength(2)
    expect(points[0][1]).toBe(points[1][1])
    expect(points[0][0]).toBeLessThan(points[1][0])
    expect(connector).toHaveAttribute("fill", "none")
    expect(connector).toHaveAttribute("stroke", "#123456")
    expect(connector).toHaveAttribute("stroke-width", "8")
    expect(connector.hasAttribute("marker-start")).toBe(start)
    expect(connector.hasAttribute("marker-end")).toBe(end)
    expect(graphic.querySelectorAll("marker")).toHaveLength(1)
    expect(graphic.querySelector("marker")).toHaveAttribute("orient", "auto-start-reverse")
    expect(graphic.querySelector("marker")).toHaveAttribute("refX", "5")
    expect(connector).toHaveAttribute("stroke-linecap", "butt")
    expect(graphic.querySelector("marker path")).toHaveAttribute("fill", "context-stroke")
    expect(editor.features.graphic.getState()).toMatchObject({
      shape: "connector", parameters: {routing: "straight", "start-arrow": String(start), "end-arrow": String(end)},
    })
    expect(editor.appendix.querySelector('[data-graphic-handle="connector-start"]')).not.toBeNull()
    expect(editor.appendix.querySelector('[data-graphic-handle="connector-end"]')).not.toBeNull()
    expect(Boolean(editor.appendix.querySelector('[data-graphic-handle="arrowhead-start"]'))).toBe(start)
    expect(Boolean(editor.appendix.querySelector('[data-graphic-handle="arrowhead-end"]'))).toBe(end)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "routing", value: "orthogonal"})
    expect(connector.getAttribute("points")!.split(/\s+/)).toHaveLength(4)
    expect(connector.hasAttribute("marker-start")).toBe(start)
    expect(connector.hasAttribute("marker-end")).toBe(end)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "routing", value: "straight"})
    const serialized = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
    expect(graphicShapeType(serialized.querySelector("polyline"))).toBe("connector")
    for(const endpoint of ["start", "end"]) {
      const reference = serialized.querySelector("polyline")!.getAttribute(`marker-${endpoint}`)
      if(reference) expect(serialized.getElementById(reference.slice(5, -1))?.localName).toBe("marker")
    }
    await mutationsDelivered()
    editor.doc.undo()
    expect(graphic.querySelector("polyline, defs")).toBeNull()
    editor.doc.redo()
    expect(graphic.querySelector("polyline")!.hasAttribute("marker-start")).toBe(start)
    expect(graphic.querySelector("polyline")!.hasAttribute("marker-end")).toBe(end)
    expect(graphic.querySelectorAll("marker")).toHaveLength(1)
  })

  it.each(["line-start-arrow", "line-end-arrow", "line-both-arrows"] as const)("includes standalone %s arrowheads in its fitted viewport and preview", shape => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape})
    const graphic = document.querySelector("svg")!
    expect(graphic.style.overflow).toBe("visible")
    expect(graphic).toHaveAttribute("preserveAspectRatio", "xMidYMid meet")
    expect(Number(graphic.getAttribute("height"))).toBeGreaterThanOrEqual(36)
    const source = new DOMParser().parseFromString(editor.toHTML(), "text/html")
    source.body.classList.add("ww-canvas")
    const preview = new DOMParser().parseFromString(previewFrameHTML(source, {
      bridgeNonce: "arrow-preview", hostOrigin: location.origin, frameOrigin: location.origin,
      packages: [], importMap: null, entryURL: "", executeScripts: false,
    }), "text/html")
    const copy = preview.querySelector("svg")!
    expect(copy.style.overflow).toBe("visible")
    expect(copy.querySelector("polyline")!.outerHTML).toBe((clearEditorMarkerClasses(graphic.querySelector("polyline")!.cloneNode(true)) as Element).outerHTML)
    expect(copy.querySelector("defs")?.outerHTML).toBe(graphic.querySelector("defs")?.outerHTML)
    expect(copy.outerHTML).not.toContain("◆")
  })

  it("sizes arrowheads independently without changing shared heads or connector endpoints", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "line-both-arrows"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "line-both-arrows"})
    const [first, other] = [...graphic.querySelectorAll("polyline")]
    clickShape(first)
    const points = first.getAttribute("points")
    const marker = (shape: Element, end: string) => graphic.querySelector(`[id="${shape.getAttribute(`marker-${end}`)!.slice(5, -1)}"]`)!
    await mutationsDelivered()
    editor.doc.stopCapturing()
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "start-arrow-size", value: "12"})
    await mutationsDelivered()
    expect(marker(first, "start")).toHaveAttribute("markerWidth", "12")
    expect(marker(first, "start")).toHaveAttribute("markerHeight", "12")
    for(const shape of [first, other]) expect(marker(shape, "end")).toHaveAttribute("markerWidth", "6")
    expect(marker(other, "start")).toHaveAttribute("markerWidth", "6")
    expect(first).toHaveAttribute("points", points!)
    expect(editor.features.graphic.getState()!.parameters).toMatchObject({"start-arrow-size": "12", "end-arrow-size": "6"})
    editor.doc.undo()
    expect(graphic.querySelectorAll("marker")).toHaveLength(1)
    expect(marker(graphic.querySelector("polyline")!, "start")).toHaveAttribute("markerWidth", "6")
    editor.doc.redo()
    const reloaded = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
    expect(reloaded.querySelectorAll("marker")).toHaveLength(2)
    expect(reloaded.body.innerHTML).not.toContain("◆")
    clickShape(graphic.querySelector("polyline")!)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "end-arrow-size", value: "-10"})
    expect(marker(graphic.querySelector("polyline")!, "end")).toHaveAttribute("markerWidth", "2")
    expect(marker(graphic.querySelector("polyline")!, "start")).toHaveAttribute("markerWidth", "12")
  })

  it("preserves unfamiliar authored arrowhead definitions when a size command cannot edit them", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<defs><marker id="custom-head" viewBox="0 0 10 10" markerWidth="6" markerHeight="6" refX="9" refY="5" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="purple"/></marker></defs><polyline points="100,100 300,100" marker-end="url(#custom-head)"/>'
    const marker = graphic.querySelector("marker")!, original = marker.outerHTML
    clickShape(graphic.querySelector("polyline")!)
    expect(editor.appendix.querySelector('[data-graphic-handle="arrowhead-end"]')).toBeNull()
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "end-arrow-size", value: "12"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "end-ending-size", value: "12"})
    expect(marker.outerHTML).toBe(original)
    expect(graphic.querySelector("polyline")).toHaveAttribute("marker-end", "url(#custom-head)")
  })

  it.each(["connector", "curved-connector"] as const)("adds the default ending at the requested size on an empty %s endpoint", async type => {
    const feature = editor.features.graphic
    feature.actions.insertGraphic({type: "insertGraphic", shape: type})
    const graphic = document.querySelector("svg")!
    const shape = graphicShapeRoots(graphic)[0]
    const scale = type === "connector" ? .4 : 1
    Object.defineProperty(shape, "getScreenCTM", {value: () => new DOMMatrix().scale(scale)})
    shape.setAttribute("marker-end", "none")
    await mutationsDelivered()
    expect(feature.getState()?.parameters?.["end-ending"]).toBe("none")

    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "end-ending-size", value: "0"})
    expect(graphic.querySelector("marker")).toBeNull()
    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "end-ending-size", value: "31.5"})
    const marker = graphic.querySelector("marker")!
    expect(shape).toHaveAttribute("marker-end", `url(#${marker.id})`)
    expect(shape).not.toHaveAttribute("marker-start")
    expect(marker).toHaveAttribute("markerUnits", "userSpaceOnUse")
    expect(Number(marker.getAttribute("markerWidth")) * scale).toBeCloseTo(31.5)
    expect(marker.querySelector("path")).toHaveAttribute("d", "M 0 0 L 10 5 L 0 10 z")
    expect(feature.getState()?.parameters).toMatchObject({"end-ending": "triangle", "end-ending-size": "31.5"})

    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(shape).toHaveAttribute("marker-end", "none")
    expect(graphic.querySelector("marker")).toBeNull()
    editor.features.history.actions.redo({type: "redo"})
    expect(graphic.querySelector("marker")).toHaveAttribute("markerWidth", marker.getAttribute("markerWidth"))
  })

  it("reports and edits the rendered size of connector endings in a scaled graphic", () => {
    const feature = editor.features.graphic
    feature.actions.insertGraphic({type: "insertGraphic"})
    feature.actions.addGraphicShape({type: "addGraphicShape", shape: "connector"})
    const graphic = document.querySelector("svg")!
    const connector = graphic.querySelector("polyline")!
    Object.defineProperty(connector, "getScreenCTM", {value: () => new DOMMatrix().scale(.4)})
    const set = (name: string, value: string) => feature.actions.setGraphicParameter({type: "setGraphicParameter", name, value})
    set("end-ending", "diamond")
    const marker = graphic.querySelector("marker")!
    expect(marker).toHaveAttribute("markerWidth", "45")
    expect(feature.getState()?.parameters?.["end-ending-size"]).toBe("18")

    // A marker saved as 24 SVG units is smaller on this canvas.
    marker.setAttribute("markerWidth", "24")
    marker.setAttribute("markerHeight", "24")
    expect(feature.getState()?.parameters?.["end-ending-size"]).toBe("9.6")
    set("end-ending-size", "24")
    expect(marker).toHaveAttribute("markerWidth", "60")
    expect(marker).toHaveAttribute("markerHeight", "60")
  })

  it("changes connector ending styles and pixel sizes independently with undo and redo", async () => {
    const feature = editor.features.graphic
    feature.actions.insertGraphic({type: "insertGraphic"})
    feature.actions.addGraphicShape({type: "addGraphicShape", shape: "line-both-arrows"})
    const graphic = document.querySelector("svg")!
    const connector = graphic.querySelector("polyline")!
    const points = connector.getAttribute("points")
    const marker = (end: string) => graphic.querySelector(`[id="${connector.getAttribute(`marker-${end}`)?.slice(5, -1)}"]`)
    const set = (name: string, value: string) => feature.actions.setGraphicParameter({type: "setGraphicParameter", name, value})
    await mutationsDelivered()
    expect(feature.getState()?.parameters).toMatchObject({"start-ending": "triangle", "start-ending-size": "36", "end-ending-size": "36"})

    set("start-ending", "diamond")
    expect(marker("start")?.querySelector("path")).toHaveAttribute("d", "M 0 5 L 5 0 L 10 5 L 5 10 Z")
    expect(marker("start")).toHaveAttribute("markerWidth", "6")
    expect(marker("end")?.querySelector("path")).toHaveAttribute("d", "M 0 0 L 10 5 L 0 10 z")

    set("end-ending-size", "18.5")
    set("end-ending", "circle")
    expect(marker("end")).toHaveAttribute("markerUnits", "userSpaceOnUse")
    expect(marker("end")).toHaveAttribute("markerWidth", "18.5")
    expect(marker("end")?.querySelector("path")).toHaveAttribute("d", "M 0 5 A 5 5 0 1 0 10 5 A 5 5 0 1 0 0 5 Z")
    expect(graphic.querySelectorAll("marker")).toHaveLength(2)
    expect(editor.appendix.querySelector('[data-graphic-handle="arrowhead-end"]')).not.toBeNull()
    set("stroke-width", "8")
    expect(feature.getState()?.parameters).toMatchObject({"start-ending-size": "48", "end-ending-size": "18.5"})
    expect(connector).toHaveAttribute("points", points!)

    await mutationsDelivered()
    set("start-ending", "none")
    expect(connector).not.toHaveAttribute("marker-start")
    expect(graphic.querySelectorAll("marker")).toHaveLength(1)
    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(marker("start")?.querySelector("path")).toHaveAttribute("d", "M 0 5 L 5 0 L 10 5 L 5 10 Z")
    editor.features.history.actions.redo({type: "redo"})
    expect(connector).not.toHaveAttribute("marker-start")
    expect(editor.toHTML(true)).toContain('markerUnits="userSpaceOnUse"')
  })

  it.each(["commit", "cancel", "replace", "remote", "destroy"])("previews arrowhead sizing only in the appendix and cleans up on %s", async outcome => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "line-both-arrows"})
    const connector = graphic.querySelector("polyline")!
    connector.setAttribute("points", "100,100 300,100")
    connector.style.stroke = "rgb(24, 76, 128)"
    if(outcome === "commit") {
      // iPad Safari substitutes the inherited fill because it cannot parse
      // context-stroke. The preview still needs the connector's paint.
      graphic.querySelector<SVGPathElement>("marker path")!.style.fill = "rgb(55, 60, 68)"
      const supports = CSS.supports.bind(CSS)
      vi.stubGlobal("CSS", Object.assign(Object.create(CSS), {
        supports(property: string, value?: string) {
          if(property === "fill" && value === "context-stroke") return false
          return value === undefined ? supports(property) : supports(property, value)
        },
      }))
      onTestFinished(() => { vi.unstubAllGlobals() })
    }
    clickShape(connector)
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector('[data-graphic-handle="arrowhead-end"]')!
    expect(handle).not.toBeNull()
    expect(handle.getAttribute("part")).toContain("graphic-affordance")
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: 282, clientY: 82}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: 264, clientY: 64}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(graphic.querySelectorAll("marker")).toHaveLength(1)
    expect(graphic.querySelector("marker")).toHaveAttribute("markerWidth", "6")
    const preview = editor.appendix.querySelector(".◆graphic-preview")!
    expect(preview.querySelector('marker[markerWidth="12"]')).not.toBeNull()
    expect(preview.querySelector("polyline")!.style.getPropertyValue("marker-end")).toBe("none")
    const heads = [...preview.querySelectorAll(".◆graphic-preview-arrowhead")]
    expect(heads).toHaveLength(2)
    expect(heads.every(head => head.getAttribute("fill") === "rgb(24, 76, 128)")).toBe(true)
    expect(heads.map(head => head.getAttribute("transform"))).toEqual(expect.arrayContaining([
      expect.stringContaining("translate(100 100) rotate(180) scale(3.6)"),
      expect.stringContaining("translate(300 100) rotate(0) scale(7.2)"),
    ]))
    expect(graphic.querySelector("marker path")).toHaveAttribute("fill", "context-stroke")
    if(outcome === "cancel") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
    if(outcome === "replace") connector.replaceWith(connector.cloneNode(true))
    if(outcome === "remote") graphic.querySelector("marker")!.setAttribute("markerWidth", "8")
    if(outcome === "destroy") editor.features.graphic.disable()
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    await mutationsDelivered()
    expect(graphic.querySelectorAll("marker")).toHaveLength(outcome === "commit" ? 2 : 1)
    expect(editor.appendix.querySelector('.◆graphic-preview')).toBeNull()
    expect(presentationStateElements(document, "graphic-preview-source")).toHaveLength(0)
    expect(editor.toHTML(true)).not.toContain("◆")
    if(outcome === "commit") {
      expect(graphic.querySelector('marker[markerWidth="12"]')).not.toBeNull()
      expect(connector).toHaveAttribute("points", "100,100 300,100")
      editor.doc.undo()
      expect(graphic.querySelectorAll("marker")).toHaveLength(1)
      editor.doc.redo()
      expect(graphic.querySelectorAll("marker")).toHaveLength(2)
    }
    if(outcome === "remote") expect(graphic.querySelector("marker")).toHaveAttribute("markerWidth", "8")
  })

  it.each([true, false])("resolves overlapping graphics controls by nearest center only on coarse pointers (%s)", async coarse => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "line-end-arrow"})
    const connector = graphic.querySelector("polyline")!
    connector.setAttribute("points", "100,100 300,100")
    clickShape(connector)
    const arrow = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="arrowhead-end"]')!
    const endpoint = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="connector-end"]')!
    for(const button of [arrow, endpoint]) {
      vi.spyOn(button, "getBoundingClientRect").mockImplementation(() =>
        new DOMRect(parseFloat(button.style.left) - 4.5, parseFloat(button.style.top) - 4.5, 9, 9))
    }
    vi.stubGlobal("matchMedia", (query: string) => ({matches: coarse && query === "(pointer: coarse)"}))
    onTestFinished(() => { vi.unstubAllGlobals() })

    // Both enlarged targets cover this point, which is closer to the green
    // endpoint. Dispatch to the orange button to simulate its higher layer.
    const pointer = {bubbles: true, composed: true, pointerId: 55, button: 0, pointerType: coarse ? "touch" : "mouse", isPrimary: true}
    arrow.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: 292, clientY: 94}))
    document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: 272, clientY: 74}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    expect(connector.getAttribute("points")?.trim()).toBe(coarse ? "100,100 280,80" : "100,100 300,100")
    const size = Number(graphic.querySelector("marker")?.getAttribute("markerWidth"))
    if(coarse) expect(size).toBe(6)
    else expect(size).toBeGreaterThan(6)
  })

  it.each([false, true])("selects a connector through its arrowhead and includes both heads in its outline (rotated: %s)", rotated => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "line-both-arrows"})
    const connector = graphic.querySelector("polyline")!
    connector.setAttribute("points", "100,100 300,100")
    if(rotated) connector.setAttribute("transform", "rotate(90 200 100)")
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0, clientX: 700, clientY: 700}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    expect(editor.features.graphic.selectedShape).toBeNull()
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0, clientX: rotated ? 200 : 315, clientY: rotated ? 215 : 100}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    expect(editor.features.graphic.selectedShape).toBe(connector)
    expect(editor.appendix.querySelector('.◆graphic-selection-outline')).toHaveAttribute("points", rotated
      ? "218,-18 218,218 182,218 182,-18"
      : "82,82 318,82 318,118 82,118")
    expect(editor.appendix.querySelectorAll('[data-graphic-handle^="arrowhead-"]')).toHaveLength(2)
  })

  it("uses document flow when inserting a shape through its command", () => {
    document.body.innerHTML = '<p>before</p><p></p><p>after</p>'
    $.move(document.body.children[1])
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    expect(graphic.style.position).toBe("")
    expect(Array.from(document.body.children).map(element => element.localName)).toEqual(["p", "svg", "p"])
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "120"})
    expect(graphic.style.position).toBe("")
  })

  it.each(["canvas", "slides"] as const)("uses the %s placement path for shape commands", layout => {
    expect(editor.setDocumentLayout(layout, "document")).toBe(true)
    try {
      const root = layout === "canvas" ? document.body : document.querySelector(".ww-slide")!
      $.move(root, root.childNodes.length)
      editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
      const graphic = root.querySelector("svg")!
      expect(graphic.style.position).toBe("absolute")
      expect(graphic.style.left).not.toBe("")
      expect(graphic.style.top).not.toBe("")
      expect($.selectedElement).toBe(graphic)
    }
    finally { editor.setDocumentLayout("document", layout) }
  })

  it.each(insertionOptions)("inserts a $label graphic with its shape selected inside capture", option => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: option.type})

    const graphic = document.querySelector("svg")!
    const shape = graphicShapeRoots(graphic)[0]!
    expect(Number(graphic.getAttribute("width"))).toBeGreaterThan(0)
    expect(graphic).toHaveStyle({
      width: `${graphic.getAttribute("width")}px`,
      height: `${graphic.getAttribute("height")}px`,
    })
    expect(graphic.style.position).toBe("")
    expect(graphic).toHaveAttribute("overflow", "visible")
    expect(graphic.getAttribute("viewBox")).not.toBe("0 0 1600 900")
    expect(shape.namespaceURI).toBe(SVG_NAMESPACE)
    const polygonal = ["triangle", "diamond", "hexagon", "star", "arrow", "polygon"].includes(option.type)
    expect(shape.localName).toBe(option.type === "text-box" ? "g" : isGraphicPresetType(option.type) ? "path" : option.type === "connector" || option.type.startsWith("line-") ? "polyline" : polygonal ? "polygon" : option.type)
    if(option.type !== "image") expect(shape.localName === "g" ? shape.firstElementChild : shape).toHaveAttribute("stroke")
    expect($.selectedElement).toBe(graphic)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(hasPresentationState(graphic, "element-selected") && hasPresentationState(graphic, "element-capture-selected") && hasPresentationState(graphic, "graphic-grid-visible")).toBe(true)
    expect(editor.features.transformation.target).toBe(graphic)
    expect(editor.features.graphic.selectedShape).toBe(shape)
    expect(hasPresentationState(shape, "graphic-shape-selected")).toBe(true)
    expect(editor.features.graphic.getState()).toMatchObject({capture: true, selectionCount: 1})
    expect(editor.appendix.querySelector('[part~="selection-caret-capture"]')).not.toBeNull()
    expect(editor.appendix.querySelector('[part~="atomic-selection-overlay"]')).toBeNull()
    expect(editor.appendix.querySelector('.◆graphic-overlay')).not.toHaveAttribute("hidden")
    if(option.type !== "image") expect(editor.appendix.querySelectorAll('.◆graphic-specific-handles button').length).toBeGreaterThan(0)
    expect(editor.appendix.querySelector('.◆graphic-ports')?.children).toHaveLength(["line", "connector"].includes(graphicShapeType(shape)!) ? 0 : 4)
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(document.body.querySelector('[data-graphic-handle]')).toBeNull()
    if(isGraphicPresetType(option.type)) expect(shape.localName === "g" ? shape.firstElementChild : shape).toHaveAttribute("fill-rule", graphicPresetFillRule(option.type))
    if(option.type === "text-box") expect(shape.querySelector("text")).toHaveTextContent("Text")
  })

  it("repairs an existing cylinder when filled and restores its old geometry on undo", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><path aria-label="Cylinder" d="M 5 18 C 5 2 95 2 95 18 L 95 84 C 95 98 5 98 5 84 Z M 5 18 C 5 34 95 34 95 18" fill="#fff" fill-rule="evenodd"/><g><title>Other content</title></g>'
    const path = graphic.querySelector("path")!
    const original = path.getAttribute("d")!
    const sibling = graphic.lastElementChild!
    clickShape(path)
    await mutationsDelivered()
    editor.doc.stopCapturing()
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "fill", value: "#ef4444"})
    await mutationsDelivered()
    expect(path).toHaveAttribute("fill-rule", "nonzero")
    expect(path).toHaveAttribute("fill", "#ef4444")
    expect(path.getAttribute("d")).not.toBe(original)
    expect(readGraphicPreset(path)?.type).toBe("cylinder")
    expect(graphic.lastElementChild).toBe(sibling)
    expect(graphic.firstChild?.nodeType).toBe(Node.COMMENT_NODE)
    expect(editor.toHTML(true)).not.toContain("◆")
    editor.doc.undo()
    expect(graphic.querySelector("path")).toHaveAttribute("d", original)
    expect(graphic.querySelector("path")).toHaveAttribute("fill-rule", "evenodd")
    editor.doc.redo()
    expect(graphic.querySelector("path")).toHaveAttribute("fill-rule", "nonzero")
    expect(graphic.querySelector("path")).toHaveAttribute("fill", "#ef4444")
  })

  it.each([0, 90].flatMap(rotation => [.5, 2].map(scale => ({rotation, scale}))))("dodges resize handles at POI endpoints without a drag jump ($rotation degrees, scale $scale)", async ({rotation, scale}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "donut"})
    const graphic = document.querySelector("svg")!, shape = graphic.querySelector("path")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: scale, b: 0, c: 0, d: scale, e: 30, f: 40})})
    const bounds = {x: 120, y: 140, width: 240, height: 160}
    writeGraphicPreset(shape, readGraphicPreset(shape)!, bounds, [50])
    const center = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}
    if(rotation) shape.setAttribute("transform", `rotate(${rotation} ${center.x} ${center.y})`)
    const toClient = (point: {x: number, y: number}) => {
      const rotated = rotation ? {x: center.x - (point.y - center.y), y: center.y + (point.x - center.x)} : point
      return {x: rotated.x * scale + 30, y: rotated.y * scale + 40}
    }
    editor.features.graphic.refresh()
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="adjust-hole"]')!
    const natural = toClient(graphicPresetHandles(readGraphicPreset(shape)!)[0].point)
    const start = {x: parseFloat(handle.style.left), y: parseFloat(handle.style.top)}
    expect(start.x).toBeCloseTo(natural.x)
    expect(start.y).toBeCloseTo(natural.y - 16)
    const original = shape.getAttribute("d")!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 96}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: start.x, clientY: start.y}))
    const target = toClient(center)
    document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: target.x, clientY: target.y - 16}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!.values[0]).toBeCloseTo(0)
    expect(shape).toHaveAttribute("d", original)
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    expect(readGraphicPreset(shape)!.values[0]).toBeCloseTo(0)
    const edited = shape.getAttribute("d")!
    editor.doc.undo()
    expect(shape).toHaveAttribute("d", original)
    editor.doc.redo()
    expect(shape).toHaveAttribute("d", edited)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "adjust-hole", value: "25"})
    editor.features.graphic.refresh()
    const free = toClient(graphicPresetHandles(readGraphicPreset(shape)!)[0].point)
    expect(parseFloat(handle.style.left)).toBeCloseTo(free.x)
    expect(parseFloat(handle.style.top)).toBeCloseTo(free.y)
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
  })

  it.each([0, 50])("separates coincident corner POIs from each other and resize handles at radius %s", radius => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rounded-rectangle"})
    const graphic = document.querySelector("svg")!, shape = graphic.querySelector("path")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: .1, b: 0, c: 0, d: .1, e: 0, f: 0})})
    writeGraphicPreset(shape, readGraphicPreset(shape)!, {x: 120, y: 140, width: 240, height: 160}, [radius, radius, radius, radius])
    const original = shape.getAttribute("d")!
    editor.features.graphic.refresh()
    const point = (handle: HTMLElement) => ({x: parseFloat(handle.style.left), y: parseFloat(handle.style.top)})
    const handles = [...editor.appendix.querySelectorAll<HTMLElement>('[data-graphic-handle^="adjust-"]')]
    expect(handles).toHaveLength(4)
    const occupied = [...editor.appendix.querySelectorAll<HTMLElement>('[data-graphic-handle^="resize-"], [data-graphic-handle="rotate"]')].filter(handle => !handle.hidden).map(point)
    for(const handle of handles) {
      const displayed = point(handle)
      for(const other of occupied) expect(Math.hypot(displayed.x - other.x, displayed.y - other.y)).toBeGreaterThanOrEqual(16 - .0001)
      occupied.push(displayed)
    }
    expect(shape).toHaveAttribute("d", original)
  })

  it.each([
    {label: "Shift", shiftKey: true, metaKey: false, ctrlKey: false, affected: [0, 1], rotation: 0},
    {label: "Ctrl", shiftKey: false, metaKey: false, ctrlKey: true, affected: [0, 3], rotation: 0},
    {label: "Cmd", shiftKey: false, metaKey: true, ctrlKey: false, affected: [0, 3], rotation: 0},
    {label: "Shift+Ctrl", shiftKey: true, metaKey: false, ctrlKey: true, affected: [0, 1, 2, 3], rotation: 0},
    {label: "rotated Shift", shiftKey: true, metaKey: false, ctrlKey: false, affected: [0, 1], rotation: 90},
    {label: "rotated Cmd", shiftKey: false, metaKey: true, ctrlKey: false, affected: [0, 3], rotation: 90},
    {label: "rotated Shift+Cmd", shiftKey: true, metaKey: true, ctrlKey: false, affected: [0, 1, 2, 3], rotation: 90},
  ])("mirrors corner POIs with $label in local coordinates and one undo group", async modifiers => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rounded-rectangle"})
    const shape = graphic.querySelector("path")!
    const before = readGraphicPreset(shape)!, original = shape.getAttribute("d")!
    const {bounds} = before
    const cx = bounds.x + bounds.width / 2, cy = bounds.y + bounds.height / 2
    if(modifiers.rotation) shape.setAttribute("transform", `rotate(90 ${cx} ${cy})`)
    editor.features.graphic.refresh()
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="adjust-radius"]')!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 51, ...modifiers}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top)}))
    const target = {x: bounds.x + bounds.width * .3, y: bounds.y}
    const client = modifiers.rotation ? {x: cx - (target.y - cy), y: cy + (target.x - cx)} : target
    document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: client.x, clientY: client.y}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const expected = before.values.map((value, index) => modifiers.affected.includes(index) ? 30 : value)
    const preview = editor.appendix.querySelector(".◆graphic-preview path")!
    readGraphicPreset(preview)!.values.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 3))
    expect(shape).toHaveAttribute("d", original)
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    readGraphicPreset(shape)!.values.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 3))
    const edited = shape.getAttribute("d")!
    editor.doc.undo()
    expect(shape).toHaveAttribute("d", original)
    editor.doc.redo()
    expect(shape).toHaveAttribute("d", edited)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("updates mirrored POI previews when modifiers change during a stationary drag", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rounded-rectangle"})
    const graphic = document.querySelector("svg")!, shape = graphic.querySelector("path")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    const {bounds} = readGraphicPreset(shape)!
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="adjust-radius"]')!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 52}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: bounds.x + bounds.width * .12, clientY: bounds.y}))
    document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: bounds.x + bounds.width * .3, clientY: bounds.y}))
    const check = async (expected: number[]) => {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const preview = editor.appendix.querySelector(".◆graphic-preview path")!
      readGraphicPreset(preview)!.values.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 3))
    }
    await check([30, 12, 12, 12])
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Shift", shiftKey: true, bubbles: true}))
    await check([30, 30, 12, 12])
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Control", shiftKey: true, ctrlKey: true, bubbles: true}))
    await check([30, 30, 30, 30])
    document.dispatchEvent(new KeyboardEvent("keyup", {key: "Shift", ctrlKey: true, bubbles: true}))
    await check([30, 12, 12, 30])
    document.dispatchEvent(new KeyboardEvent("keyup", {key: "Control", bubbles: true}))
    await check([30, 12, 12, 12])
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    readGraphicPreset(shape)!.values.forEach((value, i) => expect(value).toBeCloseTo([30, 12, 12, 12][i], 3))
  })

  it.each([
    {type: "square-rectangle", handle: "path-point-0", right: 1, bottom: 3, diagonal: 2},
    {type: "hexagon", handle: "vertex-0", right: 1, bottom: 4, diagonal: 3},
    {type: "triangle", handle: "vertex-0", right: -1, bottom: -1, diagonal: -1},
  ] as const)("mirrors opposite $type vertex POIs while leaving unpaired vertices unchanged", async ({type, handle: name, right, bottom, diagonal}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: type})
    const shape = graphic.firstElementChild!
    const frame = readGraphicPreset(shape)?.bounds
    const before = type === "square-rectangle" && frame ? [
      {x: frame.x, y: frame.y}, {x: frame.x + frame.width, y: frame.y},
      {x: frame.x + frame.width, y: frame.y + frame.height}, {x: frame.x, y: frame.y + frame.height},
    ] : shape.getAttribute("points")!.split(" ").map(pair => {const [x, y] = pair.split(",").map(Number); return {x, y}})
    const original = shape.outerHTML
    const handle = editor.appendix.querySelector<HTMLElement>(`[data-graphic-handle="${name}"]`)!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 53, shiftKey: true, metaKey: true, altKey: true}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: before[0].x, clientY: before[0].y}))
    document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: before[0].x + 20, clientY: before[0].y + 10}))
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    const after = shape.localName === "path" ? graphicPathGeometry(shape)!.points
      : shape.getAttribute("points")!.split(" ").map(pair => {const [x, y] = pair.split(",").map(Number); return {x, y}})
    after.forEach((point, i) => {
      const dx = i === 0 || i === bottom ? 20 : i === right || i === diagonal ? -20 : 0
      const dy = i === 0 || i === right ? 10 : i === bottom || i === diagonal ? -10 : 0
      expect(point.x).toBeCloseTo(before[i].x + dx, 4)
      expect(point.y).toBeCloseTo(before[i].y + dy, 4)
    })
    expect(shape.outerHTML).not.toBe(original)
    await mutationsDelivered()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("mirrors paired curve-control POIs without moving their anchors", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    graphic.innerHTML = '<g><!--keep--><path d="M 0 50 C 25 0 75 100 100 50" fill="none" stroke="black"/></g>'
    const shape = graphic.querySelector("path")!
    clickShape(shape)
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="path-point-1"]')!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 54, shiftKey: true, ctrlKey: true, altKey: true}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: 25, clientY: 0}))
    document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: 35, clientY: -10}))
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    expect(graphicPathGeometry(shape)!.points).toEqual([{x: 0, y: 50}, {x: 35, y: -10}, {x: 65, y: 110}, {x: 100, y: 50}])
    expect(graphic.querySelector("g")!.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
  })

  it.each((["rectangular-callout", "rounded-rectangular-callout", "oval-callout", "cloud-callout", "line-callout-1", "line-callout-2"] as const).flatMap(type => [0, 90].map(rotation => ({type, rotation}))))("drags one $type connector tip at rotation $rotation with coupled attachment, preview and undo", async ({type, rotation}) => {
    editor.features.graphic.actions.insertGraphic({type:"insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic,"getScreenCTM",{configurable:true,value:() => ({a:1,b:0,c:0,d:1,e:0,f:0})})
    editor.features.graphic.actions.addGraphicShape({type:"addGraphicShape",shape:type})
    const shape = graphic.querySelector("path")!, frame = readGraphicPreset(shape)!.bounds
    if(rotation) shape.setAttribute("transform",`rotate(${rotation} ${frame.x+frame.width/2} ${frame.y+frame.height/2})`)
    editor.features.graphic.refresh()
    graphic.prepend(document.createComment("keep"))
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const before = readGraphicPreset(shape)!, original = shape.getAttribute("d")!
    expect(before.values).toHaveLength(3)
    expect(editor.appendix.querySelectorAll(".◆graphic-specific-handles button")).toHaveLength(2)
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="adjust-end-x"]')!
    const start = {x:parseFloat(handle.style.left),y:parseFloat(handle.style.top)}
    const pointer = {bubbles:true,composed:true,button:0,pointerId:72}
    const delta = {x:frame.width*.12,y:-frame.height*.08}
    handle.dispatchEvent(new PointerEvent("pointerdown",{...pointer,clientX:start.x,clientY:start.y}))
    document.dispatchEvent(new PointerEvent("pointermove",{...pointer,buttons:1,
      clientX:start.x+(rotation ? -delta.y : delta.x),clientY:start.y+(rotation ? delta.x : delta.y)}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(shape).toHaveAttribute("d",original)
    const preview = readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!
    expect(preview.values[0]).toBeCloseTo(before.values[0]+12,3)
    expect(preview.values[1]).toBeCloseTo(before.values[1]-8,3)
    expect(preview.values[2]).toBeCloseTo(before.values[2],3)
    document.dispatchEvent(new PointerEvent("pointerup",pointer))
    await mutationsDelivered()
    const after = readGraphicPreset(shape)!, edited = shape.getAttribute("d")!
    expect(after.values[0]).toBeCloseTo(before.values[0]+12,3)
    expect(after.values[1]).toBeCloseTo(before.values[1]-8,3)
    expect(after.values[2]).toBeCloseTo(before.values[2],3)
    editor.doc.undo()
    expect(shape).toHaveAttribute("d",original)
    editor.doc.redo()
    expect(shape).toHaveAttribute("d",edited)
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })


  it.each([0, 35].flatMap(rotation => [
    {rotation, index: 0, start: 0, sweep: 240, samples: [330, 300, 240], expected: [240, 360]},
    {rotation, index: 1, start: 0, sweep: 240, samples: [300, 359, 360], expected: [0, 360]},
    {rotation, index: 0, start: 355, sweep: 90, samples: [358, 360, 370], expected: [10, 75]},
    {rotation, index: 1, start: 355, sweep: 90, samples: [470, 600, 714, 715], expected: [355, 360]},
    {rotation, index: 1, start: 0, sweep: 360, samples: [359, 300, 180, 90], expected: [0, 90]},
    {rotation, index: 1, start: 0, sweep: 45, samples: [10, .5], expected: [0, .5]},
  ]))("drags Chord endpoint $index from $start/$sweep at rotation $rotation with a fixed ellipse and undo", async ({rotation, index, start, sweep, samples, expected}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "chord"})
    const shape = graphic.querySelector("path")!, bounds = {x: 80, y: 60, width: 260, height: 170}
    writeGraphicPreset(shape, readGraphicPreset(shape)!, bounds, [start, sweep])
    shape.setAttribute("id", "authored-chord")
    const center = {x: bounds.x + bounds.width/2, y: bounds.y + bounds.height/2}, radians = rotation * Math.PI/180
    if(rotation) shape.setAttribute("transform", `rotate(${rotation} ${center.x} ${center.y})`)
    const at = (angle: number) => {
      const theta = angle * Math.PI/180
      const x = -Math.sin(theta)*bounds.width/2, y = -Math.cos(theta)*bounds.height/2
      return {x: center.x + x*Math.cos(radians) - y*Math.sin(radians), y: center.y + x*Math.sin(radians) + y*Math.cos(radians)}
    }
    graphic.prepend(document.createComment("keep"))
    editor.features.graphic.refresh()
    const controls = [...editor.appendix.querySelectorAll<HTMLElement>('.◆graphic-specific-handles [data-graphic-handle]')]
    expect(controls).toHaveLength(2)
    if(sweep === 360) expect(Math.hypot(parseFloat(controls[0].style.left) - parseFloat(controls[1].style.left),
      parseFloat(controls[0].style.top) - parseFloat(controls[1].style.top))).toBeGreaterThanOrEqual(16 - .0001)
    const guide = editor.appendix.querySelector<SVGEllipseElement>(".◆graphic-ellipse-guide")!
    expect(guide).toHaveAttribute("display", "none")
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const before = readGraphicPreset(shape)!, original = shape.getAttribute("d")!, fixed = graphicPresetHandles(before)[1-index].point
    const handle = controls[index], pointer = {bubbles: true, composed: true, button: 0, pointerId: 94}
    const natural = at(start + (index ? sweep : 0))
    const offset = {x: parseFloat(handle.style.left) - natural.x, y: parseFloat(handle.style.top) - natural.y}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top)}))
    expect(guide).not.toHaveAttribute("display", "none")
    const guideFrame = guide.getAttribute("transform")!.match(/[-+]?(?:\d*\.)?\d+/g)!.map(Number)
    for(const angle of samples) {
      const target = at(angle)
      document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: target.x + offset.x, clientY: target.y + offset.y}))
    }
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const preview = readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!
    preview.values.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 3))
    for(const key of ["x", "y", "width", "height"] as const) expect(preview.bounds[key]).toBeCloseTo(bounds[key], 4)
    const retained = graphicPresetHandles(preview)[1-index].point
    expect(retained.x).toBeCloseTo(fixed.x, 4)
    expect(retained.y).toBeCloseTo(fixed.y, 4)
    guide.getAttribute("transform")!.match(/[-+]?(?:\d*\.)?\d+/g)!.map(Number).forEach((value, i) => expect(value).toBeCloseTo(guideFrame[i], 4))
    expect(shape).toHaveAttribute("d", original)
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    readGraphicPreset(shape)!.values.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 3))
    const edited = shape.getAttribute("d")!
    editor.doc.undo()
    expect(shape).toHaveAttribute("d", original)
    editor.doc.redo()
    expect(shape).toHaveAttribute("d", edited)
    expect(guide).toHaveAttribute("display", "none")
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(shape).toHaveAttribute("id", "authored-chord")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["cancel", "replace"])("cleans the Chord ellipse guide and preview after %s", async outcome => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "chord"})
    const graphic = document.querySelector("svg")!, shape = graphic.querySelector("path")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.refresh()
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="adjust-sweep"]')!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 95}
    const original = shape.getAttribute("d")!
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top)}))
    document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: parseFloat(handle.style.left) + 30, clientY: parseFloat(handle.style.top) + 20}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    if(outcome === "cancel") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
    else shape.replaceWith(clearEditorMarkerClasses(shape.cloneNode(true)))
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    expect(graphic.querySelector("path")).toHaveAttribute("d", original)
    expect(editor.appendix.querySelector(".◆graphic-ellipse-guide")).toHaveAttribute("display", "none")
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each([
    ...[0, 90].flatMap(rotation => [0, 360].map(sweep => ({rotation, sweep, batched: false, centerRelease: false}))),
    {rotation: 90, sweep: 0, batched: true, centerRelease: false},
    {rotation: 0, sweep: 90, batched: true, centerRelease: true},
  ])("drags the Pie circularly to $sweep degrees at rotation $rotation with undo/redo (batched: $batched, center: $centerRelease)", async ({rotation, sweep, batched, centerRelease}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "pie"})
    const shape = graphic.querySelector("path")!, before = readGraphicPreset(shape)!, original = shape.getAttribute("d")!
    const {bounds} = before, center = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}
    expect(before.values[0]).toBeCloseTo(270)
    if(rotation) shape.setAttribute("transform", `rotate(90 ${center.x} ${center.y})`)
    editor.features.graphic.refresh()
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="adjust-sweep"]')!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 59}
    const natural = graphicPresetHandles(before)[0].point
    const initial = rotation ? {x: center.x - (natural.y - center.y), y: center.y + (natural.x - center.x)} : natural
    const offset = {x: parseFloat(handle.style.left) - initial.x, y: parseFloat(handle.style.top) - initial.y}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top)}))
    for(const angle of sweep === 360 ? [300, 359, 360] : sweep === 90 ? [180, 90] : [180, 90, 10, 0]) {
      const radians = angle * Math.PI / 180
      const local = {x: center.x - Math.sin(radians) * bounds.width / 2, y: center.y - Math.cos(radians) * bounds.height / 2}
      const target = rotation ? {x: center.x - (local.y - center.y), y: center.y + (local.x - center.x)} : local
      document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: target.x + offset.x, clientY: target.y + offset.y}))
      if(!batched) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        expect(readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!.values[0]).toBeCloseTo(angle, 3)
      }
      expect(shape).toHaveAttribute("d", original)
    }
    if(batched) {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      expect(readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!.values[0]).toBeCloseTo(sweep, 3)
    }
    if(centerRelease) {
      document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: center.x + offset.x, clientY: center.y + offset.y}))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      expect(readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!.values[0]).toBeCloseTo(sweep, 3)
    }
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    expect(readGraphicPreset(shape)!.values[0]).toBeCloseTo(sweep, 3)
    const edited = shape.getAttribute("d")!
    editor.doc.undo()
    expect(shape).toHaveAttribute("d", original)
    editor.doc.redo()
    expect(shape).toHaveAttribute("d", edited)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each([
    {label: "independent", shiftKey: false, ctrlKey: false, metaKey: false, rotation: 0},
    {label: "Shift", shiftKey: true, ctrlKey: false, metaKey: false, rotation: 0},
    {label: "Ctrl", shiftKey: false, ctrlKey: true, metaKey: false, rotation: 0},
    {label: "Cmd", shiftKey: false, ctrlKey: false, metaKey: true, rotation: 0},
    {label: "Shift+Ctrl", shiftKey: true, ctrlKey: true, metaKey: false, rotation: 0},
    {label: "rotated Shift", shiftKey: true, ctrlKey: false, metaKey: false, rotation: 90},
    {label: "rotated Cmd", shiftKey: false, ctrlKey: false, metaKey: true, rotation: 90},
  ].flatMap(modifiers => [0, 1].map(index => ({...modifiers, index}))))("drags Lightning bolt POI $index with $label and preserves undo/redo", async modifiers => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "lightning-bolt"})
    const shape = graphic.querySelector("path")!, before = readGraphicPreset(shape)!, original = shape.getAttribute("d")!
    const {bounds} = before, center = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}
    if(modifiers.rotation) shape.setAttribute("transform", `rotate(90 ${center.x} ${center.y})`)
    editor.features.graphic.refresh()
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handles = editor.appendix.querySelectorAll<HTMLElement>('[data-graphic-handle^="adjust-"]')
    expect(handles).toHaveLength(2)
    const handle = handles[modifiers.index]
    const points = graphicPathGeometry(shape)!.points
    const corner = points[modifiers.index === 0 ? 1 : 4]
    const toClient = (point: {x: number, y: number}) => modifiers.rotation ? {x: center.x - (point.y - center.y), y: center.y + (point.x - center.x)} : point
    const start = toClient(corner)
    expect(parseFloat(handle.style.left)).toBeCloseTo(start.x, 2)
    expect(parseFloat(handle.style.top)).toBeCloseTo(start.y, 2)
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 58, shiftKey: modifiers.shiftKey, ctrlKey: modifiers.ctrlKey, metaKey: modifiers.metaKey}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: start.x, clientY: start.y}))
    const target = toClient({x: corner.x + (modifiers.index === 0 ? 1 : -1) * bounds.width * .05, y: corner.y + bounds.height * .2})
    document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: target.x, clientY: target.y}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const mirrored = modifiers.shiftKey || modifiers.ctrlKey || modifiers.metaKey
    const expected = before.values.map((value, i) => value + (i === modifiers.index || mirrored ? 5 : 0))
    readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!.values.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 3))
    expect(shape).toHaveAttribute("d", original)
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    readGraphicPreset(shape)!.values.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 3))
    const edited = shape.getAttribute("d")!
    editor.doc.undo()
    expect(shape).toHaveAttribute("d", original)
    editor.doc.redo()
    expect(shape).toHaveAttribute("d", edited)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each([0, 90])("drags the Moon's arc midpoint through to a full Moon at rotation %s with undo and redo", async rotation => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "moon"})
    const shape = graphic.querySelector("path")!, before = readGraphicPreset(shape)!, original = shape.getAttribute("d")!
    const {bounds} = before, center = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}
    if(rotation) shape.setAttribute("transform", `rotate(90 ${center.x} ${center.y})`)
    editor.features.graphic.refresh()
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="adjust-phase"]')!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 57}
    const toClient = (point: {x: number, y: number}) => rotation ? {x: center.x - (point.y - center.y), y: center.y + (point.x - center.x)} : point
    const start = toClient({x: bounds.x + bounds.width * .2, y: center.y})
    expect(parseFloat(handle.style.left)).toBeCloseTo(start.x, 2)
    expect(parseFloat(handle.style.top)).toBeCloseTo(start.y, 2)
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: start.x, clientY: start.y}))
    const move = async (phase: number) => {
      const target = toClient({x: bounds.x + bounds.width * phase / 100, y: bounds.y + bounds.height * .8})
      document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: target.x, clientY: target.y}))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    }
    await move(20)
    expect(readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!.values[0]).toBeCloseTo(20)
    await move(100)
    expect(readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!.values[0]).toBeCloseTo(100)
    expect(shape).toHaveAttribute("d", original)
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    expect(readGraphicPreset(shape)!.values[0]).toBeCloseTo(100)
    const points = graphicPathGeometry(shape)!.points
    expect(points[9].x).toBeCloseTo(bounds.x + bounds.width)
    expect(points[9].y).toBeCloseTo(center.y)
    const edited = shape.getAttribute("d")!
    editor.doc.undo()
    expect(shape).toHaveAttribute("d", original)
    editor.doc.redo()
    expect(shape).toHaveAttribute("d", edited)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each([0, 90])("drags the Collate POI vertically at rotation %s with one undo step", async rotation => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "collate"})
    const shape = graphic.querySelector("path")!, before = readGraphicPreset(shape)!, original = shape.getAttribute("d")!
    const {bounds} = before, center = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}
    if(rotation) shape.setAttribute("transform", `rotate(90 ${center.x} ${center.y})`)
    const sibling = document.createComment("keep")
    graphic.append(sibling)
    editor.features.graphic.refresh()
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="adjust-waist"]')!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 56}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top)}))
    const move = async (height: number) => {
      const target = {x: bounds.x + bounds.width * .9, y: bounds.y + bounds.height * height / 100}
      const point = rotation ? {x: center.x - (target.y - center.y), y: center.y + (target.x - center.x)} : target
      document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: point.x, clientY: point.y}))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    }
    await move(50)
    expect(readGraphicPreset(editor.appendix.querySelector(".◆graphic-preview path"))!.values[0]).toBeCloseTo(50)
    await move(65)
    expect(shape).toHaveAttribute("d", original)
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    expect(readGraphicPreset(shape)!.values[0]).toBeCloseTo(65)
    const points = graphicPathGeometry(shape)!.points
    for(const index of [2, 5]) {
      expect(points[index].x).toBeCloseTo(center.x)
      expect(points[index].y).toBeCloseTo(bounds.y + bounds.height * .65)
    }
    const edited = shape.getAttribute("d")!
    editor.doc.undo()
    expect(shape).toHaveAttribute("d", original)
    editor.doc.redo()
    expect(shape).toHaveAttribute("d", edited)
    expect(graphic.lastChild).toBe(sibling)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["commit", "cancel", "replace", "mutate"])("adjusts mirrored preset handles safely on %s", async outcome => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rounded-rectangle"})
    const graphic = document.querySelector("svg")!
    const shape = graphic.querySelector("path")!
    Object.defineProperty(graphic, "getScreenCTM", {
      configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
    })
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const original = shape.getAttribute("d")!
    const state = readGraphicPreset(shape)!
    const handle = editor.appendix.querySelector('[data-graphic-handle="adjust-radius"]')!
    const pointer = {bubbles: true, composed: true, button: 0, pointerId: 19}
    handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: state.bounds.x + 28.8, clientY: state.bounds.y}))
    document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, shiftKey: true, ctrlKey: true, clientX: state.bounds.x + 72, clientY: state.bounds.y}))
    expect(editor.appendix.querySelector(".◆graphic-preview")).not.toBeNull()
    expect(shape.getAttribute("d")).toBe(original)
    if(outcome === "cancel") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
    if(outcome === "replace") {
      const replacement = shape.cloneNode(true) as Element
      replacement.removeAttribute("class")
      shape.replaceWith(replacement)
    }
    const externalPath = "M 0 0 C 10 10 30 70 99 35 Z"
    if(outcome === "mutate") shape.setAttribute("d", externalPath)
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(presentationStateElements(document, "graphic-preview-source")).toHaveLength(0)
    if(outcome === "commit") {
      expect(readGraphicPreset(shape)!.values[0]).toBeCloseTo(30)
      readGraphicPreset(shape)!.values.forEach(value => expect(value).toBeCloseTo(30))
      editor.features.history.actions.undo({type: "undo"})
      expect(shape.getAttribute("d")).toBe(original)
      editor.features.history.actions.redo({type: "redo"})
      expect(readGraphicPreset(shape)!.values[0]).toBeCloseTo(30)
    }
    else expect(shape.getAttribute("d")).toBe(outcome === "mutate" ? externalPath : original)
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(document.body.querySelector("[data-graphic-handle]")).toBeNull()
  })

  it("adjusts a labeled preset in an irregular SVG group without changing siblings", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rounded-rectangle"})
    const shape = graphic.querySelector("path")!
    const group = document.createElementNS(SVG_NAMESPACE, "g")
    group.innerHTML = '<!--preserve--><foreignObject><custom-widget xmlns="http://www.w3.org/1999/xhtml" title="keep"/></foreignObject>'
    const sibling = group.innerHTML
    graphic.append(group)
    group.append(shape)
    clickShape(shape)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: "Caption"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "adjust-radius", value: "35"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "420"})
    expect(readGraphicPreset(shape)?.values[0]).toBeCloseTo(35)
    expect(readGraphicPreset(shape)?.bounds.width).toBeCloseTo(420)
    expect(group.querySelector("text")?.textContent).toBe("Caption")
    expect(group.innerHTML.startsWith(sibling)).toBe(true)
    expect(shape.attributes).not.toEqual(expect.arrayContaining([expect.objectContaining({name: "data-shape"})]))
  })

  it("capture-selects a drawing-area click and adds a shape to that live SVG", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!

    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))

    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(hasPresentationState(graphic, "element-selected") && hasPresentationState(graphic, "element-capture-selected")).toBe(true)
    expect(editor.features.graphic.getState()).toEqual({
      active: true,
      capture: true,
      mode: "select",
      selectionCount: 0,
      options: {grid: true, snap: true, guides: true},
    })

    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const rectangle = graphic.querySelector("rect")!
    expect(hasPresentationState(rectangle, "graphic-shape-selected")).toBe(true)
    expect(editor.features.graphic.getState()).toMatchObject({
      active: true,
      capture: true,
      shape: "rectangle",
      parameters: {x: "680", y: "330", width: "240", height: "240"},
    })
  })

  it("fits a standalone rectangle to its stroke and reselects it through the element path", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    expect(graphic).toHaveAttribute("viewBox", "678 328 244 244")
    expect(graphic).toHaveAttribute("width", "244")
    expect(graphic).toHaveAttribute("height", "244")
    const paragraph = document.createElement("p")
    paragraph.textContent = "Other content"
    document.body.append(paragraph)
    $.move(paragraph.firstChild!)
    editor.features.selection.processSelection()
    expect(editor.appendix.querySelector('.◆graphic-overlay')).toHaveAttribute("hidden")

    clickShape(graphic.firstElementChild!)
    document.dispatchEvent(new Event("selectionchange"))

    expect($.selectedElement).toBe(graphic)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(editor.features.transformation.target).toBe(graphic)
    expect(editor.appendix.querySelector('.◆graphic-overlay')).not.toHaveAttribute("hidden")
    expect(hasPresentationState(graphic, "graphic-grid-visible")).toBe(false)
  })

  it.each(["Delete", "Backspace"])("deletes the whole standalone shape with %s and supports undo", async key => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    editor.features.selection.selectElement(document.querySelector("svg")!)
    await mutationsDelivered()
    editor.doc.stopCapturing()
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key}))
    await mutationsDelivered()
    expect(document.querySelector("svg")).toBeNull()
    expect(editor.appendix.querySelector('.◆graphic-overlay')).toHaveAttribute("hidden")
    editor.features.history.actions.undo({type: "undo"})
    const graphic = document.querySelector("svg")!
    expect(graphic.querySelector("rect")).not.toBeNull()
    expect($.selectedElement).toBe(graphic)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    clickShape(graphic.querySelector("rect")!)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(editor.features.graphic.selectedShape).toBe(graphic.querySelector("rect"))
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["commit", "cancel", "replace"])("edits standalone yellow affordances safely on %s", async outcome => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    editor.features.selection.selectElement(document.querySelector("svg")!)
    const graphic = document.querySelector("svg")!
    const shape = graphic.querySelector("rect")!
    Object.defineProperty(graphic, "getScreenCTM", {
      configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: -678, f: -328}),
    })
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector('[data-graphic-handle="roundness"]')!
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: 14, clientY: 2}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: 62, clientY: 2}))
    expect(editor.appendix.querySelector('.◆graphic-preview')).not.toBeNull()
    if(outcome === "cancel") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
    if(outcome === "replace") {
      const replacement = shape.cloneNode(true) as Element
      replacement.removeAttribute("class")
      shape.replaceWith(replacement)
    }
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    await mutationsDelivered()
    expect(shape).toHaveAttribute("rx", outcome === "commit" ? "60" : "12")
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(editor.appendix.querySelector('.◆graphic-preview')).toBeNull()
    expect(presentationStateElements(document, "graphic-preview-source")).toHaveLength(0)
    if(outcome === "commit") {
      editor.features.history.actions.undo({type: "undo"})
      expect(shape).toHaveAttribute("rx", "12")
      editor.features.history.actions.redo({type: "redo"})
      expect(shape).toHaveAttribute("rx", "60")
    }
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each([[300, 100], [100, 300]])("moves a native rectangle's rounding POI from its left corner to its top midpoint at %s × %s", async (width, height) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const rectangle = graphic.querySelector("rect")!
    for(const [name, value] of Object.entries({x: 100, y: 100, width, height})) rectangle.setAttribute(name, String(value))
    clickShape(rectangle)
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector('[data-graphic-handle="roundness"]')!
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: 112, clientY: 100}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: 100 + width, clientY: 100}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    await mutationsDelivered()
    expect(rectangle).toHaveAttribute("rx", String(width / 2))
    expect((handle as HTMLElement).style.left).toBe(`${100 + width / 2}px`)
    editor.doc.undo()
    expect(rectangle).toHaveAttribute("rx", "12")
    editor.doc.redo()
    expect(rectangle).toHaveAttribute("rx", String(width / 2))
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "corner-radius", value: "-20"})
    expect(rectangle).toHaveAttribute("rx", "0")
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "corner-radius", value: "1000"})
    expect(rectangle).toHaveAttribute("rx", String(width / 2))
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each([
    ["square-rectangle", 4],
    ["right-triangle", 3], ["pentagon", 5],
    ["heptagon", 7], ["octagon", 8], ["decagon", 10], ["dodecagon", 12],
  ] as const)("gives each %s vertex an independent POI", async (type, count) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: type})
    const shape = graphic.querySelector("path")!
    const name = shape.getAttribute("aria-label")
    const container = () => editor.appendix.querySelector('.◆graphic-specific-handles')!
    expect(container().querySelectorAll('[data-graphic-handle^="adjust-"]')).toHaveLength(0)
    expect(container().querySelectorAll('[data-graphic-handle^="path-point-"]')).toHaveLength(count)
    for(let index = 0; index < count; index++) {
      const handles = [...container().querySelectorAll<HTMLElement>('[data-graphic-handle^="path-point-"]')]
      const before = handles.map(handle => ({x: parseFloat(handle.style.left), y: parseFloat(handle.style.top)}))
      expect(handles[index].getAttribute("part")).toContain("graphic-affordance")
      // Distinct moves avoid turning the square into a recognized parallelogram.
      const dx = 11 * (index + 1), dy = 17 * (index + 1)
      handles[index].dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: before[index].x, clientY: before[index].y}))
      document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, altKey: true, clientX: before[index].x + dx, clientY: before[index].y + dy}))
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
      const points = graphicPathGeometry(shape)!.points
      expect(points).toHaveLength(count)
      points.forEach((point, i) => {
        expect(point.x).toBeCloseTo(before[i].x + (i === index ? dx : 0), 4)
        expect(point.y).toBeCloseTo(before[i].y + (i === index ? dy : 0), 4)
      })
      expect(graphic.querySelector("path")).toBe(shape)
      expect(shape).toHaveAttribute("aria-label", name!)
      await mutationsDelivered()
    }
    const source = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
    expect(graphicPathGeometry(source.querySelector("path")!)!.points).toHaveLength(count)
    expect(source.body.innerHTML).not.toContain("◆")
  })

  it.each([
    ["rounded-rectangle", 4], ["snip-one", 1], ["snip-same-side", 2], ["snip-diagonal", 2],
    ["snip-round", 2], ["round-one", 1], ["round-same-side", 2], ["round-diagonal", 2],
  ] as const)("gives %s one independent POI per rounded or slanted corner", async (type, count) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: type})
    const shape = graphic.querySelector("path")!
    const container = () => editor.appendix.querySelector('.◆graphic-specific-handles')!
    expect(container().querySelectorAll('[data-graphic-handle]')).toHaveLength(count)
    expect(container().querySelector('[data-graphic-handle^="path-point-"]')).toBeNull()
    for(let index = 0; index < count; index++) {
      await mutationsDelivered()
      editor.doc.stopCapturing()
      const before = readGraphicPreset(shape)!, original = shape.getAttribute("d")!
      const adjustment = before.definition.adjustments[index]
      const values = [...before.values]; values[index] = 30 + index
      const point = adjustment.point(values)
      const handle = container().querySelector<HTMLElement>(`[data-graphic-handle="adjust-${adjustment.name}"]`)!
      handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top)}))
      document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: before.bounds.x + point.x / 100 * before.bounds.width, clientY: before.bounds.y + point.y / 100 * before.bounds.height}))
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
      await mutationsDelivered()
      const after = readGraphicPreset(shape)!, edited = shape.getAttribute("d")!
      expect(after.type).toBe(type)
      after.values.forEach((value, i) => expect(value).toBeCloseTo(values[i], 3))
      expect(container().querySelectorAll('[data-graphic-handle]')).toHaveLength(count)
      editor.doc.undo()
      expect(shape).toHaveAttribute("d", original)
      editor.doc.redo()
      expect(shape).toHaveAttribute("d", edited)
      expect(graphic.querySelector("path")).toBe(shape)
    }
    const source = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
    const reloaded = readGraphicPreset(source.querySelector("path")!)!
    reloaded.values.forEach((value, i) => expect(value).toBeCloseTo(30 + i, 3))
    expect(source.body.innerHTML).not.toContain("◆")
  })

  it.each(["parallelogram", "trapezoid"] as const)("adjusts %s slant with one POI from the left corner to the top midpoint", async type => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: type})
    const shape = graphic.querySelector("path")!, {bounds} = readGraphicPreset(shape)!
    const name = type === "parallelogram" ? "adjust-slant" : "adjust-top-inset"
    for(const [input, expected] of [[100, 50], [-20, 0], [25, 25]]) {
      await mutationsDelivered()
      editor.doc.stopCapturing()
      const original = shape.getAttribute("d")!
      const container = editor.appendix.querySelector('.◆graphic-specific-handles')!
      expect(container.querySelectorAll('[data-graphic-handle]')).toHaveLength(1)
      const handle = container.querySelector<HTMLElement>(`[data-graphic-handle="${name}"]`)!
      handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top)}))
      document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: bounds.x + bounds.width * input / 100, clientY: bounds.y + 40}))
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
      await mutationsDelivered()
      expect(readGraphicPreset(shape)?.values[0]).toBeCloseTo(expected)
      expect(parseFloat(handle.style.left)).toBeCloseTo(bounds.x + bounds.width * expected / 100)
      expect(parseFloat(handle.style.top)).toBeCloseTo(bounds.y - (expected === 50 ? 40 : expected === 0 ? 16 : 0))
      const offset = bounds.width * expected / 100
      expect(graphicPathGeometry(shape)!.points).toEqual([
        {x: bounds.x + offset, y: bounds.y},
        {x: bounds.x + bounds.width - (type === "trapezoid" ? offset : 0), y: bounds.y},
        {x: bounds.x + bounds.width - (type === "parallelogram" ? offset : 0), y: bounds.y + bounds.height},
        {x: bounds.x, y: bounds.y + bounds.height},
      ])
      const edited = shape.getAttribute("d")!
      editor.doc.undo()
      expect(shape).toHaveAttribute("d", original)
      editor.doc.redo()
      expect(shape).toHaveAttribute("d", edited)
      expect(graphic.querySelector("path")).toBe(shape)
    }
    expect(editor.toHTML(true)).not.toContain("◆")
  })

})
