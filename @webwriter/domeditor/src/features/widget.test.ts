// @vitest-environment happy-dom
import {afterAll, afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import * as Y from "yjs"
import {LitElement} from "lit"
import {DOMEditor} from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import {Schema} from "../schema"
import {$, isWidgetShadowInteraction} from "../utility"
import {isDataBlockType, stripActiveContent} from "../active-content"
import {isWidgetOptionsState} from "../widget-options"
import {effectiveDistribution} from "../distribution-dom"
import {hasPresentationState} from "../presentation-state.js"
import {language, setLanguage} from "../site-language"
import type {OptionDeclaration} from "../../../lit/index"

class OptionsWidget extends HTMLElement {
  options = {
    count: {type: "number", label: {_: "Count", de: "Anzahl"}, min: 0},
    shuffled: {type: "checkbox"},
    data: {type: "object", attribute: "widget-data"},
    mode: {type: "select", options: [{value: "a", label: {_: "A"}}, {value: "b"}]},
    handler: {type: "text", attribute: "onclick"},
    internal: {type: "text", attribute: false},
    reset: {type: "button", label: {_: "Reset"}},
    missing: {type: "button"},
  }
  internal = ""
  get count() { return Number(this.getAttribute("count") ?? 0) }
  get shuffled() { return this.hasAttribute("shuffled") }
  get data() { return JSON.parse(this.getAttribute("widget-data") ?? "null") }
  get mode() { return this.getAttribute("mode") }
  reset() {
    this.setAttribute("count", "0")
    this.removeAttribute("shuffled")
  }
}
customElements.define("demo-options", OptionsWidget)

class LitOptionsWidget extends LitElement {
  static properties = {
    fooBar: {type: String, attribute: "foo-bar", reflect: true},
    explicit: {type: String, attribute: "lit-name", reflect: true},
    notAllowed: {type: Boolean, attribute: "not-allowed", reflect: true},
    localOnly: {type: String, attribute: false},
    stateOnly: {state: true},
    allowRetry: {type: Boolean, attribute: "allow-retry", reflect: true},
  }
  options = {
    fooBar: {type: "text"},
    explicit: {type: "text", attribute: "option-name"},
    localOnly: {type: "text"},
    stateOnly: {type: "text"},
    allowRetry: {type: "checkbox", permission: true, label: {_: "Allow retry", de: "Erneut versuchen"}},
    hidden: {type: "checkbox", permission: true, hidden: true},
    localPermission: {type: "checkbox", permission: true, attribute: false},
  } satisfies Record<string, OptionDeclaration>
  declare allowRetry: boolean
  declare fooBar: string
  declare explicit: string
  declare notAllowed: boolean
  localOnly = "local"
  stateOnly = "state"
  protected createRenderRoot() { return this }
}
customElements.define("demo-lit-options", LitOptionsWidget)

class NumericIdWidget extends HTMLElement {}
Object.defineProperty(NumericIdWidget.prototype, "id", {
  get(this: Element) { return Number(this.getAttribute("id") ?? 0) },
  set(this: Element, value: number) { this.setAttribute("id", String(value)) },
})
customElements.define("demo-numeric-id", NumericIdWidget)

const editor = new DOMEditor()

const installWidgets = () => {
  editor.schema = new Schema()
  editor.schema.extendWidgets([
    {tagName: "demo-widget"},
    {tagName: "demo-note", editingConfig: {content: "p+", marks: "b i", propagateEvents: ["keydown"]}},
    {tagName: "demo-plain", editingConfig: {content: "p+", marks: ""}},
    {tagName: "demo-options"},
    {tagName: "demo-lit-options"},
  ])
  editor.features.widget.refresh()
}

const sharedHTML = () => {
  editor.doc.syncFromDOM()
  return sharedDOMBody(editor.doc.doc).toString()
}

beforeEach(() => {
  document.body.innerHTML = ""
  installWidgets()
})

afterAll(() => editor.destroy())

function beginWidgetTransaction(widget: Element, signal: AbortSignal) {
  widget.dispatchEvent(new CustomEvent("ww-transaction", {bubbles: true, composed: true, detail: {signal}}))
}

describe("widget undo lifetimes", () => {
  it("groups changes across sync boundaries and finishes at abort", () => {
    document.body.innerHTML = '<demo-widget id="w"></demo-widget>'
    const widget = document.body.firstElementChild!
    editor.doc.syncFromDOM()
    const original = editor.toHTML(true)
    const lifetime = new AbortController()
    beginWidgetTransaction(widget, lifetime.signal)
    widget.setAttribute("first", "1")
    editor.doc.syncFromDOM()
    widget.setAttribute("second", "2")
    editor.doc.syncFromDOM()
    lifetime.abort()
    const changed = editor.toHTML(true)
    expect(changed).toContain('second="2"')
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it("ignores invalid starts, closes on removal and expires abandoned lifetimes", async () => {
    document.body.innerHTML = "<demo-widget></demo-widget>"
    const widget = document.body.firstElementChild!
    const close = vi.fn()
    const group = vi.spyOn(editor.doc, "beginUndoGroup").mockReturnValue(close)
    try {
      beginWidgetTransaction(widget, AbortSignal.abort())
      widget.dispatchEvent(new Event("ww-transaction", {bubbles: true}))
      beginWidgetTransaction(document.body, new AbortController().signal)
      expect(group).not.toHaveBeenCalled()
      const lifetime = new AbortController()
      beginWidgetTransaction(widget, lifetime.signal)
      beginWidgetTransaction(widget, new AbortController().signal)
      expect(group).toHaveBeenCalledOnce()
      widget.remove()
      editor.features.widget.flushMutations()
      await Promise.resolve()
      expect(close).toHaveBeenCalledOnce()
      document.body.append(widget)
      vi.useFakeTimers()
      beginWidgetTransaction(widget, new AbortController().signal)
      lifetime.abort()
      expect(close).toHaveBeenCalledOnce()
      vi.advanceTimersByTime(10_000)
      expect(close).toHaveBeenCalledTimes(2)
    }
    finally { group.mockRestore(); vi.useRealTimers() }
  })
})

describe("WidgetFeature fullscreen widget presentation", () => {
  async function withFullscreen(run: (change: (element: Element | null, origin?: EventTarget) => void) => void | Promise<void>) {
    const previous = Object.getOwnPropertyDescriptor(document, "fullscreenElement")
    let fullscreenElement: Element | null = null
    Object.defineProperty(document, "fullscreenElement", {configurable: true, get: () => fullscreenElement})
    const change = (element: Element | null, origin: EventTarget = document) => {
      fullscreenElement = element
      origin.dispatchEvent(new Event("fullscreenchange", {bubbles: true, composed: true}))
    }
    try { await run(change) }
    finally {
      fullscreenElement = null
      editor.features.widget.enable()
      document.dispatchEvent(new Event("fullscreenchange", {bubbles: true, composed: true}))
      if(previous) Object.defineProperty(document, "fullscreenElement", previous)
      else Reflect.deleteProperty(document, "fullscreenElement")
    }
  }

  it("handles native fullscreen changes originating on the widget host", async () => {
    await withFullscreen(change => {
      const widget = document.createElement("demo-widget")
      document.body.append(widget)
      editor.features.widget.refresh()
      change(widget, widget)
      expect(hasPresentationState(widget, "fullscreen-widget")).toBe(true)
      change(null, widget)
      expect(hasPresentationState(widget, "fullscreen-widget")).toBe(false)
    })
  })

  it("marks installed fullscreen widgets and clears the previous target across transitions", async () => {
    await withFullscreen(change => {
      document.body.innerHTML = '<demo-widget id="one"></demo-widget><demo-options id="two"></demo-options>'
      const one = document.querySelector("#one")!, two = document.querySelector("#two")!
      change(one)
      expect(hasPresentationState(one, "fullscreen-widget")).toBe(true)
      expect(hasPresentationState(two, "fullscreen-widget")).toBe(false)
      change(two)
      expect(hasPresentationState(one, "fullscreen-widget")).toBe(false)
      expect(hasPresentationState(two, "fullscreen-widget")).toBe(true)
      change(null)
      expect(hasPresentationState(two, "fullscreen-widget")).toBe(false)
    })
  })

  it("ignores nonwidgets and disconnected fullscreen targets", async () => {
    await withFullscreen(change => {
      document.body.innerHTML = '<demo-widget id="widget"></demo-widget><section></section><unknown-widget></unknown-widget>'
      const widget = document.querySelector("demo-widget")!
      change(widget)
      expect(hasPresentationState(widget, "fullscreen-widget")).toBe(true)
      for(const target of [document.querySelector("section")!, document.querySelector("unknown-widget")!]) {
        change(target)
        expect(hasPresentationState(widget, "fullscreen-widget")).toBe(false)
        expect(hasPresentationState(target, "fullscreen-widget")).toBe(false)
      }
      change(widget)
      widget.remove()
      change(widget)
      expect(hasPresentationState(widget, "fullscreen-widget")).toBe(false)
      const disconnected = document.createElement("demo-options")
      change(disconnected)
      expect(hasPresentationState(disconnected, "fullscreen-widget")).toBe(false)
    })
  })

  it("refreshes fullscreen presentation when a widget is installed or uninstalled", async () => {
    await withFullscreen(change => {
      const widget = document.body.appendChild(document.createElement("late-fullscreen-widget"))
      change(widget)
      expect(hasPresentationState(widget, "fullscreen-widget")).toBe(false)
      editor.schema.extendWidgets([{tagName: "late-fullscreen-widget"}])
      editor.features.widget.refresh()
      expect(hasPresentationState(widget, "fullscreen-widget")).toBe(true)
      const previousSchema = editor.schema
      editor.schema = new Schema()
      editor.features.widget.refresh(previousSchema)
      expect(hasPresentationState(widget, "fullscreen-widget")).toBe(false)
    })
  })

  it("clears fullscreen state on disable and restores the current target when reenabled", async () => {
    await withFullscreen(change => {
      document.body.innerHTML = '<demo-widget id="one"></demo-widget><demo-options id="two"></demo-options>'
      const one = document.querySelector("#one")!, two = document.querySelector("#two")!
      change(one)
      editor.features.widget.disable()
      expect(hasPresentationState(one, "fullscreen-widget")).toBe(false)
      change(two)
      expect(hasPresentationState(two, "fullscreen-widget")).toBe(false)
      editor.features.widget.enable()
      expect(hasPresentationState(one, "fullscreen-widget")).toBe(false)
      expect(hasPresentationState(two, "fullscreen-widget")).toBe(true)
    })
  })

  it("preserves authored styles and excludes fullscreen presentation from shared and serialized HTML", async () => {
    await withFullscreen(change => {
      document.body.innerHTML = '<demo-widget id="styled-fullscreen" style="padding-top: 7px; color: red" data-authored="keep"><!--keep--></demo-widget>'
      editor.features.widget.refresh()
      const widget = document.querySelector<HTMLElement>("demo-widget")!
      const attributes = Array.from(widget.attributes, ({name, value}) => [name, value])
      const shared = sharedHTML()
      const serialized = editor.toHTML(true)
      change(widget)
      expect(hasPresentationState(widget, "fullscreen-widget")).toBe(true)
      expect(widget.style.paddingTop).toBe("7px")
      expect(Array.from(widget.attributes, ({name, value}) => [name, value])).toEqual(attributes)
      expect(sharedHTML()).toBe(shared)
      expect(editor.toHTML(true)).toBe(serialized)
      expect(sharedHTML()).not.toContain("fullscreen-widget")
      expect(editor.toHTML(true)).not.toContain("fullscreen-widget")
      change(null)
      expect(widget.style.paddingTop).toBe("7px")
      expect(Array.from(widget.attributes, ({name, value}) => [name, value])).toEqual(attributes)
    })
  })

  it("leaves fullscreen widgets unchanged in reader sessions", async () => {
    await withFullscreen(change => {
      const widget = document.body.appendChild(document.createElement("demo-widget"))
      const previousReader = editor.options.reader
      try {
        editor.options.reader = {allows: () => true}
        change(widget)
        expect(hasPresentationState(widget, "fullscreen-widget")).toBe(false)
        editor.features.widget.refresh()
        expect(hasPresentationState(widget, "fullscreen-widget")).toBe(false)
      }
      finally { editor.options.reader = previousReader }
    })
  })
})

describe("WidgetFeature", () => {
  it("groups delayed widget changes and participant data until the last nested lifetime ends, excluding remote changes", async () => {
    editor.schema.extendWidgets([{tagName: "demo-widget", editingConfig: {sharedData: true}}])
    document.body.innerHTML = '<demo-widget id="outer"><demo-widget id="inner"><script type="application/json" slot="data">{"answer":0}</script></demo-widget></demo-widget>'
    editor.features.widget.refresh()
    editor.doc.syncFromDOM()
    const outer = document.querySelector("#outer")!, inner = document.querySelector("#inner")!
    const data = inner.querySelector("script")!
    await editor.doc.widgetData.whenReady()
    const outerLifetime = new AbortController()
    beginWidgetTransaction(outer, outerLifetime.signal)
    outer.setAttribute("status", "updated")
    const innerLifetime = new AbortController()
    beginWidgetTransaction(inner, innerLifetime.signal)
    outerLifetime.abort()
    await new Promise(resolve => setTimeout(resolve))
    editor.doc.doc.transact(() => {
      const shared = sharedDOMBody(editor.doc.doc).toArray().find(node => node instanceof Y.XmlElement && node.getAttribute("id") === "outer") as Y.XmlElement
      shared.setAttribute("remote", "retained")
    }, "remote")
    inner.setAttribute("status", "updated")
    data.textContent = '{"answer":1}'
    innerLifetime.abort()

    editor.doc.undo()
    await new Promise(resolve => setTimeout(resolve))
    expect(outer.getAttribute("remote")).toBe("retained")
    expect(outer.hasAttribute("status")).toBe(false)
    expect(inner.hasAttribute("status")).toBe(false)
    expect(data.textContent).toBe('{"answer":0}')
    editor.doc.redo()
    await new Promise(resolve => setTimeout(resolve))
    expect(outer.getAttribute("status")).toBe("updated")
    expect(inner.getAttribute("status")).toBe("updated")
    expect(data.textContent).toBe('{"answer":1}')
  })

  it("closes abandoned groups after removal, timeout, and feature teardown", async () => {
    document.body.innerHTML = '<demo-widget id="removed"></demo-widget><demo-widget id="retained"></demo-widget><p>Text</p>'
    const removed = document.querySelector("#removed")!, retained = document.querySelector("#retained")!
    const p = document.querySelector("p")!
    editor.doc.syncFromDOM()
    beginWidgetTransaction(removed, new AbortController().signal)
    removed.remove()
    await new Promise(resolve => setTimeout(resolve))
    p.setAttribute("title", "separate")
    editor.doc.undo()
    expect(p.hasAttribute("title")).toBe(false)
    expect(document.querySelector("#removed")).toBeNull()

    vi.useFakeTimers()
    try {
      beginWidgetTransaction(retained, new AbortController().signal)
      retained.setAttribute("status", "timed out")
      vi.advanceTimersByTime(10_000)
      p.setAttribute("title", "after timeout")
      editor.doc.undo()
      expect(retained.getAttribute("status")).toBe("timed out")
      expect(p.hasAttribute("title")).toBe(false)

      beginWidgetTransaction(retained, new AbortController().signal)
      retained.setAttribute("status", "closed on teardown")
      editor.features.widget.disable()
      p.setAttribute("title", "after teardown")
      editor.doc.undo()
      expect(retained.getAttribute("status")).toBe("closed on teardown")
      expect(p.hasAttribute("title")).toBe(false)
    }
    finally {
      vi.useRealTimers()
      editor.features.widget.enable()
    }
  })

  it("leaves history untouched for an empty widget transaction", () => {
    document.body.innerHTML = '<demo-widget id="empty"></demo-widget>'
    const widget = document.querySelector("#empty")!
    editor.doc.syncFromDOM()
    const widgetLifetime = new AbortController()
    beginWidgetTransaction(widget, widgetLifetime.signal)
    widgetLifetime.abort()
    editor.doc.undo()
    expect(document.querySelector("#empty")).toBeNull()
  })

  it("prefills newly connected empty widgets recursively from their content rules", async () => {
    editor.schema.extendWidgets([
      {tagName: "demo-choice", editingConfig: {content: "demo-choice-item+"}},
      {tagName: "demo-choice-item", editingConfig: {content: "p+"}},
    ])
    const choice = document.createElement("demo-choice")
    document.body.append(choice)
    await new Promise(resolve => setTimeout(resolve))
    expect(choice.querySelectorAll(":scope > demo-choice-item > p")).toHaveLength(1)
    const item = choice.firstElementChild!
    expect(item.id).toMatch(/^ww[0-9a-f]/)
    expect(item.hasAttribute("contenteditable")).toBe(true)
    expect(editor.schema.isContentValid(choice)).toBe(true)
    expect(editor.schema.isContentValid(item)).toBe(true)
    expect(sharedHTML()).toContain(`<demo-choice-item id="${item.id}"><p></p></demo-choice-item>`)
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(sharedHTML()).not.toContain("contenteditable")
    editor.features.widget.refresh()
    expect(choice.firstElementChild).toBe(item)
    expect(choice.children).toHaveLength(1)
  })

  it("checks exclusions after prefilling a detached child widget", () => {
    editor.schema.extendWidgets([
      {tagName: "demo-choice", editingConfig: {content: "demo-choice-item", excludedDescendants: ["table"]}},
      {tagName: "demo-choice-item", editingConfig: {content: "table"}},
    ])
    document.body.innerHTML = "<demo-choice><!--keep--></demo-choice>"
    const choice = document.querySelector("demo-choice")!

    editor.features.widget.refresh()

    expect(choice.innerHTML).toBe("<!--keep-->")
  })

  it("preserves comments, data, and authored irregular content when prefilling", () => {
    document.body.innerHTML = '<demo-note><!--keep--><script type="application/json" slot="data">{}</script></demo-note><demo-note><unknown-node title="keep"><!--inside--></unknown-node></demo-note><demo-note contenteditable="false"></demo-note>'
    const [empty, authored, locked] = Array.from(document.querySelectorAll("demo-note"))
    const comment = empty.firstChild!, data = empty.lastChild!, unknown = authored.firstChild!
    editor.features.widget.refresh()
    expect(empty.firstChild).toBe(comment)
    expect(empty.childNodes[1]).toBe(data)
    expect(empty.lastChild!.nodeName).toBe("P")
    expect(authored.childNodes).toHaveLength(1)
    expect(authored.firstChild).toBe(unknown)
    expect(unknown).toMatchObject({outerHTML: '<unknown-node title="keep"><!--inside--></unknown-node>'})
    expect(locked.childNodes).toHaveLength(0)
  })

  it("keeps a single required child after edits, undo/redo, refresh, and reconnection", async () => {
    const note = document.createElement("demo-note")
    document.body.append(note)
    await new Promise(resolve => setTimeout(resolve))
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    note.firstChild!.remove()
    editor.doc.syncFromDOM()
    await new Promise(resolve => setTimeout(resolve))
    editor.features.widget.refresh()
    expect(note.children).toHaveLength(1)
    editor.doc.undo()
    expect(note.querySelector("p")).not.toBeNull()
    editor.doc.redo()
    await new Promise(resolve => setTimeout(resolve))
    expect(note.children).toHaveLength(1)
    note.remove()
    document.body.append(note)
    await new Promise(resolve => setTimeout(resolve))
    expect(note.children).toHaveLength(1)
  })

  it("shares prefilling with the insertion and restores both in one undo step", async () => {
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const snapshots: string[] = []
    const updated = () => snapshots.push(sharedDOMBody(editor.doc.doc).toString())
    editor.doc.doc.on("update", updated)
    try {
      document.body.append(document.createElement("demo-note"))
      editor.doc.syncFromDOM()
      expect(snapshots).toHaveLength(1)
      expect(snapshots[0]).toMatch(/<demo-note[^>]*><p><\/p><\/demo-note>/)
      editor.doc.undo()
      expect(document.querySelector("demo-note")).toBeNull()
      editor.doc.redo()
      await new Promise(resolve => setTimeout(resolve))
      expect(document.querySelectorAll("demo-note > p")).toHaveLength(1)
    }
    finally { editor.doc.doc.off("update", updated) }
  })

  it("does not prefill empty widgets arriving through collaboration", async () => {
    editor.doc.syncFromDOM()
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const note = new Y.XmlElement("demo-note")
      note.setAttribute("id", "remote-empty-widget")
      sharedDOMBody(remote).push([note])
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote")
      await new Promise(resolve => setTimeout(resolve))
      editor.features.widget.refresh()
      expect(document.getElementById("remote-empty-widget")!.children).toHaveLength(0)
    }
    finally { remote.destroy() }
  })

  it("leaves recursive unfillable schemas and disconnected widgets untouched", async () => {
    editor.schema.extendWidgets([
      {tagName: "demo-cycle-a", editingConfig: {content: "demo-cycle-b+"}},
      {tagName: "demo-cycle-b", editingConfig: {content: "demo-cycle-a+"}},
    ])
    document.body.innerHTML = '<demo-cycle-a></demo-cycle-a>'
    editor.features.widget.refresh()
    await new Promise(resolve => setTimeout(resolve))
    expect(document.querySelector("demo-cycle-a")!.childNodes).toHaveLength(0)
    const disconnected = document.createElement("demo-note")
    document.body.append(disconnected)
    disconnected.remove()
    await new Promise(resolve => setTimeout(resolve))
    expect(disconnected.childNodes).toHaveLength(0)
  })

  it("prunes concurrent pristine repairs while respecting a bounded widget schema", () => {
    editor.schema.extendWidgets([{tagName: "two-paragraphs", editingConfig: {content: "p{2}"}}])
    document.body.innerHTML = '<two-paragraphs><p></p><p></p><p></p><p></p></two-paragraphs>'
    const widget = document.querySelector("two-paragraphs")!
    editor.features.widget.refresh()
    const original = Array.from(widget.children)
    original.forEach(child => editor.doc.markMinimumContentRepair(child))
    editor.doc.syncFromDOM()
    expect(Array.from(widget.children)).toEqual(original.slice(0, 2))
    expect(editor.schema.isContentValid(widget)).toBe(true)
    expect(editor.toHTML(true)).not.toContain("__domeditor_minimum_repair")
  })

  it("sets options on all currently selected widgets of one type as one undo step", () => {
    document.body.innerHTML = '<demo-options count="1"></demo-options><demo-options count="2"></demo-options><demo-options count="3"></demo-options><p>Other</p>'
    editor.features.widget.refresh()
    editor.setDocumentLayout("canvas", editor.getDocumentLayoutState().mode)
    expect(editor.getDocumentLayoutState().mode).toBe("canvas")
    const widgets = Array.from(document.querySelectorAll("demo-options"))
    $.selectElements([widgets[0], widgets[1], document.querySelector("p")!])
    const selectionType = {localName: "demo-options", namespaceURI: "http://www.w3.org/1999/xhtml"}
    const groups = editor.features.manipulation.getSelectedElementTypes()
    expect(groups.filter(group => group.element.localName === "demo-options").map(group => [group.count, group.widget!.options.find(option => option.name === "count")!.value])).toEqual([[1, 1], [1, 2]])
    editor.features.widget.actions.setSelectedWidgetOption({type: "setSelectedWidgetOption", selectionType, name: "count", value: 7})
    expect(widgets.map(widget => widget.getAttribute("count"))).toEqual(["7", "7", "3"])
    editor.doc.undo()
    expect(Array.from(document.querySelectorAll("demo-options"), widget => widget.getAttribute("count"))).toEqual(["1", "2", "3"])
    editor.doc.redo()
    expect(Array.from(document.querySelectorAll("demo-options"), widget => widget.getAttribute("count"))).toEqual(["7", "7", "3"])
    $.selectElement(document.querySelector("p")!, false)
    expect(editor.features.widget.actions.setSelectedWidgetOption({type: "setSelectedWidgetOption", selectionType, name: "count", value: 8})).toBe(false)
    expect(Array.from(document.querySelectorAll("demo-options"), widget => widget.getAttribute("count"))).toEqual(["7", "7", "3"])
  })

  it("projects separate widget drawers with package icons and scopes all edits to one live instance", async () => {
    document.body.innerHTML = '<demo-options id="first" count="1"></demo-options><demo-options id="second" count="2"></demo-options>'
    editor.features.widget.refresh()
    editor.setDocumentLayout("canvas", editor.getDocumentLayoutState().mode)
    const [first, second] = Array.from(document.querySelectorAll("demo-options"))
    $.selectElements([first, second])
    const packages = globalThis.DOMEDITOR_PACKAGE_ITEMS
    globalThis.DOMEDITOR_PACKAGE_ITEMS = [{section: "Packages", name: "Quiz", packageName: "@example/quiz", kind: "widget", tag: "demo-options", iconUrl: "https://example.com/quiz.svg"}]
    try {
      const groups = editor.features.manipulation.getSelectedElementTypes()
      expect(groups).toHaveLength(2)
      expect(groups.map(group => group.element)).toMatchObject([
        {name: "Quiz", icon: "Packages", iconUrl: "https://example.com/quiz.svg", attributes: {id: "first"}},
        {name: "Quiz", icon: "Packages", iconUrl: "https://example.com/quiz.svg", attributes: {id: "second"}},
      ])
      expect(groups.map(group => group.count)).toEqual([1, 1])
      const selectionType = {localName: "demo-options", namespaceURI: first.namespaceURI, id: "second"}
      // Identity continues to address the same selected widget after a DOM reorder.
      document.body.insertBefore(second, first)
      editor.features.widget.actions.setSelectedWidgetOption({type: "setSelectedWidgetOption", selectionType, name: "count", value: 7})
      editor.features.manipulation.actions.setSelectedElementAttribute({type: "setSelectedElementAttribute", selectionType, name: "lang", value: "de"})
      editor.features.manipulation.actions.setSelectedElementStyles({type: "setSelectedElementStyles", selectionType, styles: {color: "red"}})
      expect(first.getAttribute("count")).toBe("1")
      expect(first.hasAttribute("lang")).toBe(false)
      expect((first as HTMLElement).style.color).toBe("")
      expect(second.getAttribute("count")).toBe("7")
      expect(second.getAttribute("lang")).toBe("de")
      expect((second as HTMLElement).style.color).toBe("red")
      await editor.features.widget.actions.runSelectedWidgetAction({type: "runSelectedWidgetAction", selectionType, name: "reset"})
      expect(second.getAttribute("count")).toBe("0")
      expect(first.getAttribute("count")).toBe("1")
      second.remove()
      expect(editor.features.widget.actions.setSelectedWidgetOption({type: "setSelectedWidgetOption", selectionType, name: "count", value: 8})).toBe(false)
      expect(editor.features.manipulation.actions.setSelectedElementAttribute({type: "setSelectedElementAttribute", selectionType, name: "lang", value: "en"})).toBe(false)
    }
    finally { globalThis.DOMEDITOR_PACKAGE_ITEMS = packages }
  })

  it("does not partially edit a widget type when a current instance no longer declares the option", () => {
    document.body.innerHTML = '<demo-options count="1"></demo-options><demo-options count="2"></demo-options>'
    editor.features.widget.refresh()
    editor.setDocumentLayout("canvas", editor.getDocumentLayoutState().mode)
    expect(editor.getDocumentLayoutState().mode).toBe("canvas")
    const widgets = Array.from(document.querySelectorAll("demo-options"))
    $.selectElements(widgets)
    Object.defineProperty(widgets[1], "options", {value: {mode: {type: "select"}}})
    expect(editor.features.widget.actions.setSelectedWidgetOption({type: "setSelectedWidgetOption",
      selectionType: {localName: "demo-options", namespaceURI: "http://www.w3.org/1999/xhtml"}, name: "count", value: 7,
    })).toBe(false)
    expect(widgets.map(widget => widget.getAttribute("count"))).toEqual(["1", "2"])
  })

  it("assigns distinct UUIDv4 IDs to connected widgets, including nested and inline widgets", async () => {
    editor.schema.extendWidgets([{tagName: "demo-inline", editingConfig: {inline: true}}])
    document.body.innerHTML = '<blockquote><!--keep--><demo-note><p><demo-inline id=""></demo-inline></p></demo-note><unknown-element></unknown-element></blockquote>'
    editor.features.widget.refresh()
    const inserted = document.createElement("demo-widget")
    expect(inserted.id).toBe("")
    document.querySelector("blockquote")!.append(inserted)
    await new Promise(resolve => setTimeout(resolve))

    const widgets = [...document.querySelectorAll("demo-note, demo-inline, demo-widget")]
    const ids = widgets.map(widget => widget.id)
    ids.forEach(id => expect(id).toMatch(/^ww[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/))
    expect(new Set(ids).size).toBe(3)
    expect(document.querySelector("unknown-element")!.hasAttribute("id")).toBe(false)
    expect(document.querySelector("blockquote")!.hasAttribute("id")).toBe(false)
    ids.forEach(id => {
      expect(editor.toHTML(true)).toContain(`id="${id}"`)
      expect(sharedHTML()).toContain(`id="${id}"`)
    })
  })

  it("preserves numeric zero IDs on refresh and insertion without serializing editor markers", async () => {
    editor.schema.extendWidgets([{tagName: "demo-numeric-id"}])
    const existing = document.createElement("demo-numeric-id")
    existing.setAttribute("id", "0")
    document.body.append(existing)
    editor.features.widget.refresh()
    expect(existing.getAttribute("id")).toBe("0")

    const inserted = document.createElement("demo-numeric-id")
    inserted.setAttribute("id", "0")
    document.body.append(inserted)
    await new Promise(resolve => setTimeout(resolve))
    editor.features.widget.refresh()

    expect(inserted.getAttribute("id")).toBe("0")
    expect(editor.toHTML(true)).toContain('<demo-numeric-id id="0"></demo-numeric-id>')
    expect(sharedHTML()).toContain('<demo-numeric-id id="0"></demo-numeric-id>')
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(sharedHTML()).not.toContain("contenteditable")
  })

  it("preserves IDs through refresh, reconnection, disabling, and undo/redo", async () => {
    document.body.innerHTML = '<demo-widget></demo-widget><demo-options id="authored-id"></demo-options>'
    editor.features.widget.refresh()
    const widget = document.querySelector("demo-widget")!
    const id = widget.id
    widget.remove()
    await new Promise(resolve => setTimeout(resolve))
    document.body.append(widget)
    await new Promise(resolve => setTimeout(resolve))
    editor.features.widget.refresh()
    editor.features.widget.disable()
    expect(widget.id).toBe(id)
    editor.features.widget.enable()
    expect(widget.id).toBe(id)
    expect(document.querySelector("demo-options")!.id).toBe("authored-id")

    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    widget.remove()
    editor.doc.syncFromDOM()
    editor.doc.undo()
    await new Promise(resolve => setTimeout(resolve))
    expect(document.querySelector("demo-widget")!.id).toBe(id)
    editor.doc.redo()
    expect(document.querySelector("demo-widget")).toBeNull()
  })

  it("ignores widgets removed before the connection observer runs and widgets in shadow DOM", async () => {
    const removed = document.createElement("demo-widget")
    document.body.append(removed)
    removed.remove()
    const host = document.createElement("demo-widget")
    const internal = host.attachShadow({mode: "open"}).appendChild(document.createElement("demo-widget"))
    document.body.append(host)
    await new Promise(resolve => setTimeout(resolve))
    expect(removed.id).toBe("")
    expect(internal.id).toBe("")
    expect(host.id).toMatch(/^ww[0-9a-f]/)
  })

  it("preserves widget IDs received through collaboration", async () => {
    editor.doc.syncFromDOM()
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const widget = new Y.XmlElement("demo-widget")
      const id = `ww${crypto.randomUUID()}`
      widget.setAttribute("id", id)
      sharedDOMBody(remote).push([widget])
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote")
      await new Promise(resolve => setTimeout(resolve))
      expect(document.querySelector("demo-widget")!.id).toBe(id)
      expect(sharedHTML()).toContain(`id="${id}"`)
    }
    finally {
      remote.destroy()
    }
  })

  it("marks installed widgets as editable without authoring the attribute", async () => {
    document.body.innerHTML = '<demo-widget answer="1"></demo-widget><unknown-element></unknown-element><p>Text</p>'
    editor.features.widget.refresh()
    const widget = document.querySelector("demo-widget")!
    expect(widget.getAttribute("contenteditable")).toBe("")
    expect(widget.hasAttribute("class")).toBe(false)
    expect(document.querySelector("unknown-element")!.hasAttribute("contenteditable")).toBe(false)

    const inserted = document.createElement("demo-widget")
    document.body.append(inserted)
    await new Promise(resolve => setTimeout(resolve))
    expect(inserted.getAttribute("contenteditable")).toBe("")

    expect(editor.toHTML(true)).toBe(`<demo-widget answer="1" id="${widget.id}"></demo-widget><unknown-element></unknown-element><p>Text</p><demo-widget id="${inserted.id}"></demo-widget>`)
    expect(sharedHTML()).not.toContain("contenteditable")
  })

  it("keeps an authored contenteditable value", () => {
    document.body.innerHTML = '<demo-widget contenteditable="false"></demo-widget>'
    editor.features.widget.refresh()
    expect(document.querySelector("demo-widget")!.getAttribute("contenteditable")).toBe("false")
    expect(editor.toHTML(true)).toBe(`<demo-widget contenteditable="false" id="${document.querySelector("demo-widget")!.id}"></demo-widget>`)
  })

  it("removes the attribute when the editor is disabled", () => {
    document.body.innerHTML = '<demo-widget></demo-widget><demo-widget contenteditable="false"></demo-widget><unknown-widget contenteditable=""></unknown-widget>'
    editor.features.widget.refresh()
    editor.features.widget.disable()
    expect(document.querySelector("demo-widget")!.hasAttribute("contenteditable")).toBe(false)
    expect(document.querySelector("demo-widget + demo-widget")!.getAttribute("contenteditable")).toBe("false")
    expect(document.querySelector("unknown-widget")!.getAttribute("contenteditable")).toBe("")
    editor.features.widget.enable()
    expect(document.querySelector("demo-widget")!.getAttribute("contenteditable")).toBe("")
  })

})

describe("native printing", () => {
  it("leaves widget classes untouched throughout printing, including widgets inserted during printing", async () => {
    document.body.innerHTML = '<demo-widget class="keep ww-full-width"></demo-widget>'
    editor.features.widget.refresh()
    const widget = document.querySelector("demo-widget")!
    const added = document.createElement("demo-widget")
    const mutations: MutationRecord[] = []
    const observer = new MutationObserver(records => mutations.push(...records))
    observer.observe(document.body, {subtree: true, attributeFilter: ["class"]})
    try {
      window.dispatchEvent(new Event("beforeprint"))
      document.body.append(added)
      await new Promise(resolve => setTimeout(resolve))
      expect(widget.className).toBe("keep ww-full-width")
      expect(added.hasAttribute("class")).toBe(false)
    }
    finally {
      window.dispatchEvent(new Event("afterprint"))
      mutations.push(...observer.takeRecords())
      observer.disconnect()
    }
    expect(mutations).toEqual([])
    expect(sharedHTML()).toContain('class="keep ww-full-width"')
    expect(editor.toHTML(true)).toContain('class="keep ww-full-width"')
  })

  it("treats a class matching the former print marker as authored through sync, undo and export", () => {
    document.body.innerHTML = '<demo-widget class="ww-beforeprint"></demo-widget>'
    editor.features.widget.refresh()
    expect(sharedHTML()).toContain('class="ww-beforeprint"')
    editor.doc.stopCapturing()
    document.querySelector("demo-widget")!.removeAttribute("class")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(document.querySelector("demo-widget")!.className).toBe("ww-beforeprint")
    expect(editor.toHTML(true)).toContain('class="ww-beforeprint"')
  })
})

describe("widget editing config", () => {
  it("lets listed shadow events reach editor features", () => {
    document.body.innerHTML = "<demo-note><p>Text</p></demo-note><demo-widget></demo-widget>"
    const events: Record<string, Event> = {}
    for(const tag of ["demo-note", "demo-widget"]) {
      const host = document.querySelector(tag)!
      const button = host.attachShadow({mode: "open"}).appendChild(document.createElement("button"))
      for(const type of ["keydown", "keyup"]) {
        const listener = (event: Event) => { events[`${tag}:${type}`] = event }
        document.addEventListener(type, listener, {once: true})
        button.dispatchEvent(new KeyboardEvent(type, {bubbles: true, composed: true}))
      }
    }
    expect(isWidgetShadowInteraction(events["demo-note:keydown"], editor.schema)).toBe(false)
    expect(isWidgetShadowInteraction(events["demo-note:keyup"], editor.schema)).toBe(true)
    expect(isWidgetShadowInteraction(events["demo-widget:keydown"], editor.schema)).toBe(true)
  })

  it("restricts marks inside widget content", () => {
    document.body.innerHTML = "<demo-note><p>Text</p></demo-note><p>Outside</p>"
    const text = document.querySelector("demo-note p")!.firstChild as Text
    $.selectRange(text, 0, text, 4)
    const mark = editor.features.mark
    expect(mark.getState()).toMatchObject({canMark: true, allowedMarks: ["b", "i"]})
    expect(mark.addMark("u")).toBe(false)
    expect(mark.setStyleMark("color", "red")).toBe(false)
    expect(mark.toggleMark("b")).toBe(true)
    expect(document.querySelector("demo-note p")!.innerHTML).toBe("<b>Text</b>")

    const outside = document.querySelector("body > p")!.firstChild as Text
    $.selectRange(outside, 0, outside, 3)
    expect(mark.getState().allowedMarks).toBeUndefined()
    expect(mark.addMark("u")).toBe(true)
  })

  it("disables marks in widgets that allow none", () => {
    document.body.innerHTML = "<demo-plain><p>Text</p></demo-plain>"
    const text = document.querySelector("demo-plain p")!.firstChild as Text
    $.selectRange(text, 0, text, 4)
    expect(editor.features.mark.getState()).toMatchObject({canMark: false, allowedMarks: []})
    expect(editor.features.mark.addMark("b")).toBe(false)
  })
})

describe("widget options", () => {
  it("keeps a saved effect link whose signal shape the effect does not accept in the choices", () => {
    customElements.define("demo-shape-source", class extends HTMLElement {
      signals = {
        total: {shape: "number", signal: {get: () => 1}},
        rows: {shape: "table", signal: {get: () => ({columns: [], rows: []})}},
      }
    })
    customElements.define("demo-shape-receiver", class extends HTMLElement {
      effects = {"data-from": {label: {_: "Data"}, accepts: ["table"], connect() {}}}
    })
    editor.schema.extendWidgets([{tagName: "demo-shape-source"}, {tagName: "demo-shape-receiver"}])
    document.body.innerHTML = '<demo-shape-source id="s"></demo-shape-source><demo-shape-receiver id="r" data-from="#s[total]"></demo-shape-receiver>'
    const option = editor.features.widget.getOptionsState([document.getElementById("r")!])!.options.find(option => option.name === "effect:data-from")!
    const values = option.choices!.map(choice => choice.value)
    expect(values).toContain("#s[rows]")
    expect(values).toContain("#s[total]")
    expect(option.value).toBe("#s[total]")
  })

  it("authors declared effect attributes through the options panel and rejects circular edits", () => {
    customElements.define("demo-effect-options", class extends HTMLElement {
      effects = {
        effect: {label: {_: "Primary input"}, connect() {}},
        "effect-secondary": {label: {_: "Secondary input"}, connect() {}},
      }
      signals = {output: {signal: {get: () => 1}}}
    })
    editor.schema.extendWidgets([{tagName: "demo-effect-options"}])
    document.body.innerHTML = '<demo-effect-options id="a"></demo-effect-options><demo-effect-options id="b"></demo-effect-options>'
    const a = document.getElementById("a")!
    const b = document.getElementById("b")!
    const feature = editor.features.widget
    const state = (widget: Element) => feature.getOptionsState([widget])!
    expect(isWidgetOptionsState(state(a))).toBe(true)
    expect(state(a).options).toMatchObject([
      {name: "effect:effect", label: "Primary input", choices: expect.arrayContaining([expect.objectContaining({value: "#b[output]"})])},
      {name: "effect:effect-secondary", label: "Secondary input"},
    ])
    $.selectElement(a, false)
    expect(feature.actions.setSelectedWidgetOption({type: "setSelectedWidgetOption",
      selectionType: {localName: a.localName, namespaceURI: a.namespaceURI, id: "a"},
      name: "effect:effect-secondary", value: "#b[output]",
    })).toBe(true)
    expect(sharedHTML()).toContain('effect-secondary="#b[output]"')
    expect(editor.toHTML(true)).toContain('effect-secondary="#b[output]"')
    expect(feature.setOption(b, "effect:effect", "#a[output]")).toBe(false)
    expect(state(b).options[0].description).toBe("Circular signal connection: b → a → b")
    expect(b.hasAttribute("effect")).toBe(false)
    editor.doc.undo()
    expect(document.getElementById("a")?.hasAttribute("effect-secondary")).toBe(false)
    editor.doc.redo()
    expect(document.getElementById("a")?.getAttribute("effect-secondary")).toBe("#b[output]")
  })

  it("projects widget permissions only for the distribution target and authors their boolean attributes", async () => {
    document.body.innerHTML = '<demo-lit-options id="activity"><em>Prompt</em></demo-lit-options>'
    const widget = document.querySelector("demo-lit-options") as LitOptionsWidget
    await widget.updateComplete
    const distribution = editor.features.distribution
    const state = () => distribution.getState(widget)!
    const set = (value: boolean) => distribution.actions.setWidgetPermission({
      type: "setWidgetPermission", path: [0], identity: state().identity, name: "allowRetry", value,
    })
    expect(state().widgetPermissions).toEqual([expect.objectContaining({name: "allowRetry", label: "Allow retry", value: false})])
    expect(distribution.getState(widget.firstElementChild!)?.widgetPermissions).toBeUndefined()
    expect(editor.features.widget.getOptionsState([widget])?.options.some(option => option.name === "allowRetry")).toBe(false)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(set(true)).toBe(true)
    await widget.updateComplete
    expect(widget.allowRetry).toBe(true)
    expect(state().widgetPermissions?.[0].value).toBe(true)
    expect(editor.toHTML(true)).toContain('allow-retry=""')
    expect(sharedHTML()).toContain('allow-retry=""')
    editor.doc.undo()
    expect(editor.toHTML(true)).not.toContain("allow-retry")
    editor.doc.redo()
    expect(widget.hasAttribute("allow-retry")).toBe(true)
    expect(set(false)).toBe(true)
    expect(widget.hasAttribute("allow-retry")).toBe(false)

    expect(() => editor.features.widget.setOption(widget, "allowRetry", true)).toThrow("no option")
    expect(editor.features.widget.setPermission(widget, "fooBar", true)).toBe(false)
    Object.defineProperty(widget, "options", {configurable: true, get: () => ({allowRetry: {type: "checkbox", permission: true, disabled: true}})})
    expect(set(true)).toBe(false)
    Object.defineProperty(widget, "options", {value: {}})
    expect(state().widgetPermissions).toBeUndefined()
    expect(set(true)).toBe(false)

    const {identity} = state()
    const replacement = document.createElement("demo-lit-options")
    widget.replaceWith(replacement)
    expect(distribution.actions.setWidgetPermission({
      type: "setWidgetPermission", path: [0], identity, name: "allowRetry", value: true,
    })).toBe(false)
    expect(replacement.hasAttribute("allow-retry")).toBe(false)
  })

  it("reports selected widgets even without optional dynamic declarations", () => {
    document.body.innerHTML = "<demo-plain><p>Nested content</p></demo-plain>"
    const widget = document.querySelector("demo-plain")!
    expect(editor.features.widget.getOptionsState([document.body, widget, widget.firstElementChild!])).toMatchObject({
      path: [0], localName: "demo-plain", options: [], actions: [],
    })
    widget.replaceWith(document.createElement("demo-plain"))
    expect(editor.features.widget.getOptionsState([document.body, widget])).toBeNull()
  })

  it("describes the options and actions of the selected widget", () => {
    document.body.innerHTML = '<p>Before</p><demo-options count="3" shuffled widget-data="[1,2]" mode="b"></demo-options>'
    const widget = document.querySelector("demo-options")!
    const originalLanguage = language()
    setLanguage("de", false)
    const state = editor.features.widget.getOptionsState([document.body, widget])!
    setLanguage(originalLanguage, false)
    expect(state.path).toEqual([1])
    expect(state.options).toMatchObject([
      {name: "count", type: "number", label: "Anzahl", attribute: "count", value: 3, min: 0},
      {name: "shuffled", type: "checkbox", label: "Shuffled", attribute: "shuffled", value: true},
      {name: "data", type: "object", label: "Data", attribute: "widget-data", value: [1, 2]},
      {name: "mode", type: "select", label: "Mode", attribute: "mode", value: "b", choices: [{value: "a", label: "A"}, {value: "b", label: "b"}]},
      {name: "handler", type: "text", label: "Handler", attribute: "onclick", value: null},
      {name: "internal", type: "text", label: "Internal", attribute: null, value: ""},
    ])
    expect(state.actions).toEqual([{name: "reset", type: "button", label: "Reset", order: 6}])
    expect(editor.features.widget.getOptionsState([document.body, document.querySelector("p")!])).toBeNull()
  })

  it("writes options to their reflected attributes", () => {
    document.body.innerHTML = '<demo-options id="options-widget" count="3" shuffled></demo-options>'
    const widget = document.querySelector("demo-options") as OptionsWidget
    const set = editor.getActionHandler("setWidgetOption")
    set({type: "setWidgetOption", path: [0], localName: "demo-options", name: "count", value: 5})
    set({type: "setWidgetOption", path: [0], localName: "demo-options", name: "shuffled", value: false})
    set({type: "setWidgetOption", path: [0], localName: "demo-options", name: "data", value: {a: [1]}})
    set({type: "setWidgetOption", path: [0], localName: "demo-options", name: "internal", value: "kept"})
    expect(editor.toHTML(true)).toBe('<demo-options id="options-widget" count="5" widget-data="{&quot;a&quot;:[1]}"></demo-options>')
    expect(widget.internal).toBe("kept")
    expect(() => set({type: "setWidgetOption", path: [0], localName: "demo-options", name: "handler", value: "evil()"})).toThrow("cannot be set")
    expect(() => set({type: "setWidgetOption", path: [0], localName: "demo-options", name: "unknown", value: 1})).toThrow("no option")
    expect(() => set({type: "setWidgetOption", path: [0], localName: "other-widget", name: "count", value: 1})).toThrow("changed")
  })

  it("writes the negative attribute for an inverted boolean option", async () => {
    document.body.innerHTML = '<demo-lit-options id="options-widget"></demo-lit-options>'
    const widget = document.querySelector("demo-lit-options") as LitOptionsWidget
    await widget.updateComplete
    Object.defineProperty(widget, "options", {value: {notAllowed: {type: "checkbox", inverted: true}}})
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const options = () => editor.features.widget.getOptionsState([widget])!.options
    expect(options().find(option => option.name === "notAllowed")!.value).toBe(true)
    expect(widget.hasAttribute("not-allowed")).toBe(false)

    editor.getActionHandler("setWidgetOption")({type: "setWidgetOption", path: [0], localName: "demo-lit-options", name: "notAllowed", value: false})
    expect(widget.hasAttribute("not-allowed")).toBe(true)
    expect(options().find(option => option.name === "notAllowed")!.value).toBe(false)
    await widget.updateComplete
    editor.doc.undo()
    expect(widget.hasAttribute("not-allowed")).toBe(false)
    expect(options().find(option => option.name === "notAllowed")!.value).toBe(true)
  })

  it("captures attributes reflected in a Lit update after a property-only drawer write", async () => {
    document.body.innerHTML = '<demo-lit-options id="options-widget"></demo-lit-options>'
    const widget = document.querySelector("demo-lit-options") as LitOptionsWidget
    await widget.updateComplete
    Object.defineProperty(widget, "options", {value: {notAllowed: {type: "checkbox", attribute: false}}})
    editor.doc.syncFromDOM()
    editor.getActionHandler("setWidgetOption")({type: "setWidgetOption", path: [0], localName: "demo-lit-options", name: "notAllowed", value: true})
    expect(widget.hasAttribute("not-allowed")).toBe(false)
    await widget.updateComplete
    expect(widget.hasAttribute("not-allowed")).toBe(true)

    widget.setAttribute("title", "separate edit")
    editor.doc.undo()
    expect(widget.hasAttribute("title")).toBe(false)
    expect(widget.hasAttribute("not-allowed")).toBe(true)
    editor.doc.undo()
    expect(widget.hasAttribute("not-allowed")).toBe(false)
  })

  it("uses Lit attribute metadata unless the option overrides it", async () => {
    document.body.innerHTML = '<demo-lit-options foo-bar="before"></demo-lit-options>'
    const widget = document.querySelector("demo-lit-options") as LitOptionsWidget
    await widget.updateComplete
    const options = editor.features.widget.getOptionsState([widget])!.options
    expect(options.map(option => [option.name, option.attribute])).toEqual([
      ["fooBar", "foo-bar"], ["explicit", "option-name"],
      ["localOnly", null], ["stateOnly", null],
    ])
    expect(options.find(option => option.name === "fooBar")!.value).toBe("before")
    editor.features.widget.setOption(widget, "fooBar", "after")
    editor.features.widget.setOption(widget, "explicit", "override")
    editor.features.widget.setOption(widget, "localOnly", "changed")
    editor.features.widget.setOption(widget, "stateOnly", "changed")
    expect(widget.getAttribute("foo-bar")).toBe("after")
    expect(widget.hasAttribute("foobar")).toBe(false)
    expect(widget.getAttribute("option-name")).toBe("override")
    expect(widget.hasAttribute("lit-name")).toBe(false)
    expect(widget.localOnly).toBe("changed")
    expect(widget.stateOnly).toBe("changed")
    expect(editor.toHTML(true)).toContain('foo-bar="after"')
    expect(editor.toHTML(true)).not.toContain("local-only")
    expect(sharedHTML()).toContain('foo-bar="after"')
    expect(sharedHTML()).not.toContain("foobar=")
  })

  it("reads current reflected values through the instance options getter", () => {
    document.body.innerHTML = '<demo-options detailed-feedback grading-method="partial" count="3"></demo-options>'
    const widget = document.querySelector("demo-options")!
    const {count} = (widget as OptionsWidget).options
    Object.defineProperty(widget, "options", {get: () => ({
      "detailed-feedback": {type: "checkbox", label: {_: "Show detailed feedback"}},
      "grading-method": {type: "select", options: [{value: "pass-fail"}, {value: "partial"}]},
      count,
    })})
    const options = () => editor.features.widget.getOptionsState([widget])!.options
    expect(options().find(option => option.name === "detailed-feedback")).toMatchObject({type: "checkbox", value: true})
    expect(options().find(option => option.name === "grading-method")).toMatchObject({value: "partial"})
    expect(options().find(option => option.name === "count")).toMatchObject({type: "number", value: 3})
    editor.features.widget.setOption(widget, "detailed-feedback", false)
    editor.features.widget.setOption(widget, "grading-method", "pass-fail")
    expect(widget.hasAttribute("detailed-feedback")).toBe(false)
    expect(options().find(option => option.name === "detailed-feedback")!.value).toBe(false)
    expect(options().find(option => option.name === "grading-method")!.value).toBe("pass-fail")
  })

  it("runs an action as one undo step", async () => {
    document.body.innerHTML = '<demo-options count="3" shuffled id="existing-id"></demo-options>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const run = editor.getActionHandler("runWidgetAction")
    await expect(run({type: "runWidgetAction", path: [0], localName: "demo-options", name: "reset"})).resolves.toBe(true)
    expect(editor.toHTML(true)).toBe('<demo-options count="0" id="existing-id"></demo-options>')
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe('<demo-options count="3" id="existing-id" shuffled=""></demo-options>')
    await expect(run({type: "runWidgetAction", path: [0], localName: "demo-options", name: "missing"})).rejects.toThrow("not a method")
  })
})

describe("widget element conversions", () => {
  class ConversionWidget extends HTMLElement {
    options = {loadFile: {type: "file", accept: ".quiz,text/plain"}, toFile: {type: "button"}}
    static conversions = {
      ul: {from: "loadList", to: "toList"},
      details: {to: "toDetails"},
    }

    async loadFile([file]: File[]) {
      const text = await file.text()
      if(!text.trim()) throw new Error("The quiz file is empty.")
      const item = this.ownerDocument.createElement("li")
      item.textContent = text
      return () => this.replaceChildren(item)
    }

    async toFile() {
      return new File([this.textContent ?? ""], "lesson.quiz", {type: "text/plain"})
    }

    loadList(fragment: DocumentFragment) {
      const list = fragment.firstElementChild!
      this.replaceChildren(...list.childNodes)
      if(list.hasAttribute("data-decline")) return false
      if(list.hasAttribute("data-throw")) throw new Error("Cannot read list")
    }

    toList() {
      const list = this.ownerDocument.createElement("ul")
      list.append(...Array.from(this.childNodes, node => node.cloneNode(true)))
      return list
    }

    toDetails() {
      if(this.hasAttribute("disable-export")) return null
      if(this.hasAttribute("data-live")) return document.querySelector("details")
      const result = this.ownerDocument.createDocumentFragment()
      for(const item of Array.from(this.children)) {
        const details = document.createElement(this.hasAttribute("data-mismatch") ? "p" : "details")
        const summary = document.createElement("summary")
        summary.append(...Array.from(item.childNodes, node => node.cloneNode(true)))
        const content = document.createElement("p")
        content.textContent = "Timeline entry"
        details.append(summary, content)
        result.append(details, document.createComment("entry"))
      }
      return result
    }
  }
  customElements.define("demo-conversion", ConversionWidget)

  const feature = editor.features.widget
  const run = (sourceId: string, target: string) => editor.getActionHandler("convertWidgetElement")({type: "convertWidgetElement", sourceId, target})
  beforeEach(() => editor.schema.extendWidgets([{tagName: "demo-conversion", editingConfig: {content: "li+"}}]))
  afterEach(() => document.getSelection()?.removeAllRanges())

  it("converts a native list to a widget as one undo step, preserving surrounding DOM", () => {
    document.body.innerHTML = '<article><p>Before</p><!--adjacent--><ul><li><b>First</b></li><!--keep--><li>Second</li></ul><p>After</p></article>'
    const list = document.querySelector("ul")!
    const before = list.previousSibling, after = list.nextSibling
    editor.doc.syncFromDOM()
    const original = editor.toHTML(true)
    $.move(list.querySelector("b")!.firstChild!, 2)
    const state = feature.getConversionState()!
    expect(state.targets.map(target => target.tag)).toEqual(["demo-conversion"])
    expect(run(state.sourceId, "demo-conversion")).toBe(true)
    const widget = document.querySelector("demo-conversion")!
    expect(widget.innerHTML).toBe('<li><b>First</b></li><!--keep--><li>Second</li>')
    expect(widget.previousSibling).toBe(before)
    expect(widget.nextSibling).toBe(after)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    const converted = editor.toHTML(true)
    expect(sharedHTML()).toContain("<demo-conversion")
    expect(converted).not.toMatch(/◆|contenteditable/)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(converted)
    editor.features.selection.captureElement(document.querySelector("demo-conversion")!)
    expect(run(feature.getConversionState()!.sourceId, "ul")).toBe(true)
    expect(editor.toHTML(true)).toBe(original)
  })

  it("exports a fragment of sibling elements with their comments and undoes it together", () => {
    document.body.innerHTML = '<blockquote><demo-conversion id="quiz"><li>One</li><li>Two</li></demo-conversion><p>After</p></blockquote>'
    const widget = document.querySelector("demo-conversion")!
    feature.refresh()
    editor.doc.syncFromDOM()
    const original = editor.toHTML(true)
    editor.features.selection.captureElement(widget)
    const state = feature.getConversionState()!
    expect(state.targets.map(target => target.tag)).toEqual(["ul", "details"])
    expect(run(state.sourceId, "details")).toBe(true)
    const converted = editor.toHTML(true)
    expect(converted).toBe("<blockquote><details><summary>One</summary><p>Timeline entry</p></details><!--entry--><details><summary>Two</summary><p>Timeline entry</p></details><!--entry--><p>After</p></blockquote>")
    expect(sharedHTML()).toContain("<details><summary>Two</summary><p>Timeline entry</p></details>")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(converted)
  })

  it("uses a statically advertised importer and preserves an existing media caption", () => {
    class InteractiveVideo extends HTMLElement {
      static conversions = {video: {from: "loadVideo"}}
      loadVideo(fragment: DocumentFragment) {
        this.setAttribute("src", fragment.firstElementChild!.getAttribute("src")!)
      }
    }
    customElements.define("demo-interactive-video", InteractiveVideo)
    editor.schema.extendWidgets([{tagName: "demo-interactive-video"}])
    document.body.innerHTML = '<figure><figcaption>Keep this caption</figcaption><video src="movie.mp4" controls></video></figure>'
    const figure = document.querySelector("figure")!
    const caption = figure.firstElementChild
    editor.features.selection.selectElement(figure)
    const {sourceId, targets} = feature.getConversionState()!
    expect(targets.map(target => target.tag)).toEqual(["demo-interactive-video"])
    expect(run(sourceId, "demo-interactive-video")).toBe(true)
    expect(figure.firstElementChild).toBe(caption)
    expect(figure.lastElementChild?.localName).toBe("demo-interactive-video")
    expect(figure.lastElementChild?.getAttribute("src")).toBe("movie.mp4")
  })

  function selectFileWidget() {
    document.body.innerHTML = '<demo-conversion id="quiz"><li>Original</li></demo-conversion><p>After</p>'
    const widget = document.querySelector<ConversionWidget>("demo-conversion")!
    feature.refresh()
    editor.doc.syncFromDOM()
    editor.features.selection.captureElement(widget)
    return {widget, state: feature.getConversionState()!}
  }

  it("imports a file by extension in one undo step without replacing the widget", async () => {
    const {widget, state} = selectFileWidget()
    expect(state.targets.map(target => target.tag)).toEqual(["ul", "details"])
    const file = new File(["New question"], "lesson.QUIZ")
    expect(file.type).toBe("")
    await expect(feature.runAction(widget, "loadFile", false, [file])).resolves.toBe(true)
    expect(document.querySelector("demo-conversion")).toBe(widget)
    expect(sharedHTML()).toContain('<demo-conversion id="quiz"><li>New question</li></demo-conversion>')
    editor.doc.undo()
    expect(widget.textContent).toBe("Original")
    editor.doc.redo()
    expect(widget.textContent).toBe("New question")
  })

  it("rejects a mismatched file and leaves the DOM intact after a failed decode", async () => {
    const {widget, state} = selectFileWidget()
    const original = editor.toHTML(true)
    const method = vi.spyOn(widget, "loadFile")
    const runImport = (file: File) => feature.runAction(widget, "loadFile", false, [file])
    await expect(runImport(new File(["Wrong type"], "lesson.txt", {type: "image/png"}))).rejects.toThrow("Choose a file matching")
    expect(method).not.toHaveBeenCalled()
    await expect(runImport(new File([], "lesson.txt", {type: "text/plain"}))).rejects.toThrow("The quiz file is empty")
    expect(editor.toHTML(true)).toBe(original)
  })

  it("keeps edits that arrive while the file importer is preparing its changes", async () => {
    const {widget, state} = selectFileWidget()
    let finish!: (apply: () => void) => void
    const prepared = new Promise<() => void>(resolve => { finish = resolve })
    widget.loadFile = () => prepared
    const pending = feature.runAction(widget, "loadFile", false, [new File([], "lesson.quiz")])
    widget.firstElementChild!.textContent = "Concurrent edit"
    const apply = vi.fn()
    finish(apply)
    await expect(pending).rejects.toThrow("The widget changed")
    expect(apply).not.toHaveBeenCalled()
    expect(widget.textContent).toBe("Concurrent edit")
  })

  it.each([
    ["an empty Error", () => { throw new Error("") }, "The file could not be imported into the selected widget."],
    ["a thrown undefined", () => Promise.reject(undefined), "The file could not be imported into the selected widget."],
    ["a thrown string", () => Promise.reject("Not a quiz file."), "Not a quiz file."],
    ["a localized message", () => Promise.reject(new Error("Die Datei ist leer.")), "Die Datei ist leer."],
  ])("reports a failed import with the widget's message or a generic one (%s)", async (_name, handler, message) => {
    const {widget, state} = selectFileWidget()
    const original = editor.toHTML(true)
    Object.defineProperty(widget, "loadFile", {value: handler})
    await expect(feature.runAction(widget, "loadFile", false, [new File(["x"], "lesson.quiz")])).rejects.toThrow(message)
    expect(feature.getOptionsState([widget])?.actions[0].error).toBe(message)
    expect(editor.toHTML(true)).toBe(original)
  })

  it("reports declined imports without changing the widget", async () => {
    const {widget} = selectFileWidget()
    const original = editor.toHTML(true)
    Object.defineProperty(widget, "loadFile", {value: () => null})
    await expect(feature.runAction(widget, "loadFile", false, [new File(["x"], "lesson.quiz")]))
      .rejects.toThrow("The file could not be imported into the selected widget.")
    expect(editor.toHTML(true)).toBe(original)
  })

  it("gives a failed element conversion without a message a generic text", () => {
    const {widget, state} = selectFileWidget()
    Object.defineProperty(widget, "toList", {value: () => { throw new Error("  ") }})
    expect(() => run(state.sourceId, "ul")).toThrow("The selected element could not be converted.")
  })

  it("ignores file formats in element conversion maps", () => {
    document.body.innerHTML = '<demo-conversion id="quiz"><li>Original</li></demo-conversion>'
    const widget = document.querySelector<ConversionWidget>("demo-conversion")!
    const handler = () => null
    const original = ConversionWidget.conversions
    try {
      Object.defineProperty(ConversionWidget, "conversions", {value: {
        ul: {from: handler}, details: {to: handler}, ".txt": {to: handler}, "text/plain": {to: handler},
        TXT: {to: handler}, txt: {to: handler}, "x-y": {to: handler},
      }})
      feature.refresh()
      editor.doc.syncFromDOM()
      editor.features.selection.captureElement(widget)
      const state = feature.getConversionState()!
      expect(state.targets.map(target => target.tag)).toEqual(["details"])
      expect(state).not.toHaveProperty("imports")
      expect(state).not.toHaveProperty("exports")
    }
    finally { ConversionWidget.conversions = original }
  })

  it("returns an exported File to the host without changing the widget", async () => {
    const {widget} = selectFileWidget()
    const file = await feature.runAction(widget, "toFile") as File
    expect(file).toBeInstanceOf(File)
    expect(file.name).toBe("lesson.quiz")
    expect(await file.text()).toBe("Original")
    expect(document.querySelector("demo-conversion")).toBe(widget)
  })

  it.each(["data-decline", "data-throw"])("leaves the source intact when a loader fails (%s)", attribute => {
    document.body.innerHTML = `<ul ${attribute}><li>One</li></ul><p>After</p>`
    const list = document.querySelector("ul")!
    editor.doc.syncFromDOM()
    const original = editor.toHTML(true)
    editor.features.selection.selectElement(list)
    const {sourceId} = feature.getConversionState()!
    if(attribute === "data-throw") expect(() => run(sourceId, "demo-conversion")).toThrow("Cannot read list")
    else expect(run(sourceId, "demo-conversion")).toBe(false)
    expect(document.body.firstElementChild).toBe(list)
    expect($.selectedElement).toBe(list)
    expect(editor.toHTML(true)).toBe(original)
    expect(sharedHTML()).not.toContain("demo-conversion")
  })

  it("rejects mismatched fragment tags, connected output, and stale targets", () => {
    document.body.innerHTML = '<demo-conversion id="quiz" data-mismatch><li>One</li></demo-conversion><details><summary>Other</summary></details>'
    const widget = document.querySelector("demo-conversion")!
    editor.features.selection.captureElement(widget)
    const {sourceId} = feature.getConversionState()!
    expect(run(sourceId, "details")).toBe(false)
    widget.toggleAttribute("data-live", true)
    expect(run(sourceId, "details")).toBe(false)
    expect(document.body.firstElementChild).toBe(widget)
    expect(document.querySelector("details")?.textContent).toBe("Other")
    widget.removeAttribute("data-live")
    widget.setAttribute("disable-export", "")
    expect(run(sourceId, "details")).toBe(false)
    const replacement = widget.cloneNode(true) as Element
    replacement.removeAttribute("disable-export")
    replacement.removeAttribute("data-mismatch")
    widget.replaceWith(replacement)
    editor.features.selection.captureElement(replacement)
    expect(run(sourceId, "details")).toBe(false)
    expect(document.body.firstElementChild).toBe(replacement)
  })
})

describe("widget inspection", () => {
  it("reports undefined widgets and properties that are not saved", () => {
    class LitLike extends HTMLElement {
      static elementProperties = new Map<string, object>([
        ["value", {reflect: true}],
        ["draft", {}],
        ["internal", {attribute: false}],
        ["hover", {state: true}],
      ])
    }
    customElements.define("demo-lit-like", LitLike)
    const inspect = editor.getActionHandler("inspectWidgets")
    expect(inspect({type: "inspectWidgets", tagNames: ["demo-lit-like", "demo-missing"]})).toEqual([
      {tagName: "demo-lit-like", defined: true, unreflected: ["draft"]},
      {tagName: "demo-missing", defined: false, unreflected: []},
    ])
  })
})

describe("widget data containers", () => {
  it("declares scoped data support and exports defaults unless a participant snapshot is requested", async () => {
    editor.schema.extendWidgets([{tagName: "demo-widget", editingConfig: {sharedData: true}}])
    document.body.innerHTML = '<demo-widget id="data-export"><script type="application/json" slot="data">{"answer":null}</script></demo-widget>'
    editor.features.widget.refresh()
    const block = document.querySelector("script")!
    block.textContent = '{"answer":"participant"}'
    editor.doc.syncFromDOM()
    await new Promise(resolve => setTimeout(resolve))
    expect(editor.schema.get(document.querySelector("demo-widget")!)?.sharedData).toBe(true)
    expect(editor.toHTML(true)).toContain('{"answer":null}')
    expect(editor.toHTML(true)).not.toContain("participant")
    expect(editor.toHTML(true, false, "current")).toContain("participant")
    const fragment = document.createDocumentFragment()
    fragment.append(document.querySelector("demo-widget")!.cloneNode(true))
    expect(editor.serializeClipboardFragment(fragment).html).not.toContain("participant")
  })

  it("keeps inert data blocks of widgets and removes executable scripts", () => {
    expect(["application/json", "text/plain", "Application/LD+JSON; charset=utf-8"].every(isDataBlockType)).toBe(true)
    expect(["", "module", "importmap", "text/javascript", "TEXT/JavaScript; charset=utf-8", "text/jscript"].some(isDataBlockType)).toBe(false)
    const template = document.createElement("template")
    template.innerHTML = [
      '<demo-note><script type="application/json">{"a":1}</script><p>Text</p></demo-note>',
      '<demo-note><script>evil()</script><script type="text/javascript;charset=utf-8">evil()</script><script type="application/json" src="x.json"></script></demo-note>',
      '<p><script type="application/json">{}</script></p>',
    ].join("")
    stripActiveContent(template.content)
    expect(template.innerHTML).toBe('<demo-note><script type="application/json">{"a":1}</script><p>Text</p></demo-note><demo-note></demo-note><p></p>')
  })

  it("accepts data containers under any content model and keeps them when pasting", () => {
    document.body.innerHTML = '<demo-note><script type="application/json">{"a":1}</script><p>Text</p></demo-note>'
    const widget = document.querySelector("demo-note")!
    expect(editor.schema.isContentValid(widget)).toBe(true)
    const {fragment} = editor.parseHTMLFragment('<demo-widget><script type="application/json">{"b":2}</script></demo-widget>', true)
    expect(fragment.firstElementChild?.outerHTML).toBe('<demo-widget><script type="application/json">{"b":2}</script></demo-widget>')
  })
})

describe("widget contract edge cases", () => {
  it("syncs an authored widget lock and removes it when the runtime value is restored", async () => {
    document.body.innerHTML = "<demo-widget></demo-widget>"
    editor.features.widget.refresh()
    const widget = document.querySelector("demo-widget")!
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    widget.setAttribute("contenteditable", "false")
    expect(sharedHTML()).toContain('contenteditable="false"')
    expect(editor.toHTML(true)).toBe(`<demo-widget id="${widget.id}" contenteditable="false"></demo-widget>`)
    editor.doc.undo()
    await vi.waitFor(() => expect(widget.getAttribute("contenteditable")).toBe(""))
    editor.doc.redo()
    expect(widget.getAttribute("contenteditable")).toBe("false")
    widget.removeAttribute("contenteditable")
    await vi.waitFor(() => {
      expect(widget.getAttribute("contenteditable")).toBe("")
      expect(editor.doc.body.toString()).not.toContain("contenteditable")
    })
  })

  it("keeps separate undo steps after overlapping groups end out of order", async () => {
    document.body.innerHTML = '<p id="a">one</p><p id="b">one</p>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const outer = editor.doc.beginUndoGroup()
    const inner = editor.doc.beginUndoGroup()
    outer()
    inner()
    document.querySelector("#a")!.textContent = "two"
    editor.doc.syncFromDOM()
    await new Promise(resolve => setTimeout(resolve, 700))
    document.querySelector("#b")!.textContent = "two"
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(document.querySelector("#a")!.textContent).toBe("two")
    expect(document.querySelector("#b")!.textContent).toBe("one")
  })

  it("does not report base-class global attributes as unsaved", () => {
    class LangWidget extends HTMLElement {
      static elementProperties = new Map<string, object>([["lang", {}], ["draft", {}]])
    }
    customElements.define("demo-lang-widget", LangWidget)
    expect(editor.features.widget.inspect("demo-lang-widget").unreflected).toEqual(["draft"])
  })

  it("rejects malformed option state from the frame", () => {
    const state = {path: [0], localName: "demo-options", actions: [], options: [
      {name: "color", type: "color", label: "Color", attribute: "color", value: null, swatches: "red"},
    ]}
    expect(isWidgetOptionsState(state)).toBe(false)
    state.options[0].swatches = ["red"] as never
    expect(isWidgetOptionsState(state)).toBe(true)
  })
})

describe("widget sharing controls", () => {
  afterEach(() => document.head.replaceChildren())

  it("reports only the direct scoped JSON data block", () => {
    const type = "application/json"
    editor.schema.extendWidgets([{tagName: "demo-widget", editingConfig: {sharedData: true}}])
    const value = '{"answers":{}}'
    document.body.innerHTML = `<demo-widget><div><script slot="data" type="${type}">nested</script></div><script slot="data" type="${type}">${value}</script></demo-widget>`
    const widget = document.querySelector("demo-widget")!
    const state = editor.features.widget.getOptionsState([document.body, widget])!
    expect(state.data).toEqual({type, value})
    expect(isWidgetOptionsState(state)).toBe(true)
    expect(isWidgetOptionsState({...state, data: {type: "text/javascript", value}})).toBe(false)
    widget.querySelector(":scope > script")!.setAttribute("type", "application/xml")
    expect(editor.features.widget.getOptionsState([document.body, widget])?.data).toBeUndefined()
  })

  it("reports the inherited response block even when a scope override comes first", () => {
    editor.schema.extendWidgets([{tagName: "demo-widget", editingConfig: {sharedData: true}}])
    document.body.innerHTML = `<demo-widget data-scope="group">
      <script slot="data" type="application/json" data-scope="individual">{"hand":[]}</script>
      <script slot="data" type="application/json">{"board":[]}</script>
    </demo-widget>`
    const widget = document.querySelector("demo-widget")!
    expect(editor.features.widget.getOptionsState([widget])?.data?.value).toBe('{"board":[]}')
    widget.lastElementChild!.remove()
    expect(editor.features.widget.getOptionsState([widget])?.data?.value).toBe('{"hand":[]}')
  })

  it("offers sharing without widget options, retains rules while off and removes grouping independently", async () => {
    const {defaultGroupingRules} = await import("../widget-grouping.js")
    const {readWidgetGrouping} = await import("../widget-grouping-dom")
    editor.schema.extendWidgets([{tagName: "demo-widget", editingConfig: {sharedData: true}}])
    document.body.innerHTML = '<p>Before</p><demo-widget id="shared-widget"><script slot="data" type="application/json">{}</script></demo-widget>'
    editor.features.widget.refresh()
    const widget = document.querySelector("demo-widget")!
    const reference = {path: [1], localName: "demo-widget", widgetId: widget.id}
    expect(editor.features.widget.getOptionsState([document.body, widget])?.sharing?.mode).toBe("individual")
    const share = editor.getActionHandler("setWidgetSharing"), group = editor.getActionHandler("setWidgetGrouping")
    share({type: "setWidgetSharing", ...reference, enabled: true})
    expect(widget.getAttribute("data-scope")).toBe("all")
    expect(effectiveDistribution(widget)).toBeNull()
    const rules = defaultGroupingRules("stable")
    group({type: "setWidgetGrouping", ...reference, grouping: rules})
    expect(widget.getAttribute("data-scope")).toBe("group")
    expect(effectiveDistribution(widget)).toBeNull()
    expect(widget.lastChild?.nodeType).toBe(7)
    expect(readWidgetGrouping(widget)).toEqual(rules)
    const state = editor.features.widget.getOptionsState([document.body, widget])!
    expect(isWidgetOptionsState(state)).toBe(true)
    expect(isWidgetOptionsState({...state, sharing: {...state.sharing, grouping: {version: 99}}})).toBe(false)
    share({type: "setWidgetSharing", ...reference, enabled: false})
    expect(widget.getAttribute("data-scope")).toBe("individual")
    expect(effectiveDistribution(widget)).toBeNull()
    expect(readWidgetGrouping(widget)).toEqual(rules)
    share({type: "setWidgetSharing", ...reference, enabled: true})
    expect(widget.getAttribute("data-scope")).toBe("group")
    expect(effectiveDistribution(widget)).toBeNull()
    group({type: "setWidgetGrouping", ...reference, grouping: null})
    expect(widget.getAttribute("data-scope")).toBe("all")
    expect(effectiveDistribution(widget)).toBeNull()
    expect(readWidgetGrouping(widget)).toBeNull()
  })

  it("undoes and redoes grouping rules and sharing mode together", async () => {
    const {defaultGroupingRules} = await import("../widget-grouping.js")
    const {readWidgetGrouping} = await import("../widget-grouping-dom")
    editor.schema.extendWidgets([{tagName: "demo-widget", editingConfig: {sharedData: true}}])
    document.body.innerHTML = '<demo-widget id="undo-sharing" data-scope="all"></demo-widget>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const widget = document.querySelector("demo-widget")!
    editor.getActionHandler("setWidgetGrouping")({type: "setWidgetGrouping", path: [0], localName: widget.localName,
      widgetId: widget.id, grouping: defaultGroupingRules("undo")})
    editor.doc.undo()
    expect(widget.getAttribute("data-scope")).toBe("all")
    expect(effectiveDistribution(widget)).toBeNull()
    expect(readWidgetGrouping(widget)).toBeNull()
    editor.doc.redo()
    expect(widget.getAttribute("data-scope")).toBe("group")
    expect(effectiveDistribution(widget)).toBeNull()
    expect(readWidgetGrouping(widget)?.seed).toBe("undo")
  })

  it("rejects a replaced widget while a grouping dialog is open", () => {
    editor.schema.extendWidgets([{tagName: "demo-widget", editingConfig: {sharedData: true}}])
    document.body.innerHTML = '<demo-widget id="replacement"></demo-widget>'
    const action = editor.getActionHandler("setWidgetSharing")
    expect(() => action({type: "setWidgetSharing", path: [0], localName: "demo-widget", widgetId: "original", enabled: true})).toThrow("changed")
    expect(document.querySelector("demo-widget")?.hasAttribute("data-scope")).toBe(false)
  })

  it("preserves a native grouping instruction in document and clipboard exports and import", async () => {
    const {defaultGroupingRules} = await import("../widget-grouping.js")
    const {writeWidgetGrouping, readWidgetGrouping} = await import("../widget-grouping-dom")
    editor.schema.extendWidgets([{tagName: "demo-widget", editingConfig: {sharedData: true}}])
    document.body.innerHTML = '<demo-widget id="portable" data-scope="group"><script type="application/json" slot="data">{}</script></demo-widget>'
    const widget = document.querySelector("demo-widget")!
    const rules = defaultGroupingRules("export")
    writeWidgetGrouping(widget, rules)
    const html = editor.toHTML(true)
    expect(html).toContain('data-scope="group"')
    expect(html).toContain("<?ww-grouping ")
    expect(editor.toHTML(false, false)).toContain("<html")
    const imported = editor.parseHTMLFragment(html).fragment
    expect(readWidgetGrouping(imported.querySelector("demo-widget")!)).toEqual(rules)
    expect(imported.querySelector("demo-widget")?.lastChild?.nodeType).toBe(7)
    const clipboard = editor.serializeClipboardFragment(imported)
    expect(clipboard.html).toContain("<?ww-grouping ")
    expect(clipboard.html).not.toContain("◆")
    expect(editor.schema.isContentValid(widget)).toBe(true)
  })
})

describe("dynamic widget inspector declarations", () => {
  it("supports localized groups and lets empty or failing instance declarations suppress static maps", () => {
    document.body.innerHTML = '<demo-options count="3"></demo-options>'
    const widget = document.querySelector("demo-options")!
    let broken = false
    Object.defineProperty(widget, "options", {get: () => {
      if(broken) throw Error("Not ready")
      return {main: {label: {_: "General"}, open: true, controls: {count: {type: "number"}, reset: {type: "button"}}}}
    }})
    expect(editor.features.widget.getOptionsState([widget])).toMatchObject({
      groups: [{name: "main", label: "General", open: true}],
      options: [{name: "count", group: "main"}], actions: [{name: "reset", group: "main"}],
    })
    broken = true
    expect(editor.features.widget.getOptionsState([widget])).toMatchObject({options: [], actions: []})
    expect(() => editor.features.widget.setOption(widget, "count", 7)).toThrow("no option")
  })

  it.each(["hidden", "disabled", "readOnly"])("rechecks %s options before applying changes, including resets", availability => {
    document.body.innerHTML = '<demo-options count="3"></demo-options>'
    const widget = document.querySelector("demo-options")!
    let locked = false
    Object.defineProperty(widget, "options", {get: () => ({count: {type: "number", [availability]: locked}})})
    expect(editor.features.widget.getOptionsState([widget])!.options[0].value).toBe(3)
    locked = true
    expect(editor.features.widget.setOption(widget, "count", 7)).toBe(false)
    expect(editor.features.widget.setOption(widget, "count", null)).toBe(false)
    expect(widget.getAttribute("count")).toBe("3")
    locked = false
    expect(editor.features.widget.setOption(widget, "count", 7)).toBe(true)
    widget.remove()
    expect(editor.features.widget.setOption(widget, "count", 8)).toBe(false)
  })

  it("validates live numeric bounds and choices without changing serialization", () => {
    document.body.innerHTML = '<demo-options count="3" mode="a"><!--keep--><p>Keep</p></demo-options>'
    const widget = document.querySelector("demo-options")!
    Object.defineProperty(widget, "options", {value: {
      count: {type: "range", min: 1, max: 10, steps: [1, 3, 10], unit: "px"},
      mode: {type: "select", options: [{value: "a"}]},
    }})
    expect(editor.features.widget.setOption(widget, "count", 4)).toBe(false)
    expect(editor.features.widget.setOption(widget, "count", 11)).toBe(false)
    expect(editor.features.widget.setOption(widget, "mode", "b")).toBe(false)
    expect(editor.features.widget.setOption(widget, "count", 10)).toBe(true)
    const html = editor.toHTML(true)
    expect(html).toContain('count="10"')
    expect(html).toContain('<!--keep--><p>Keep</p>')
    expect(html).not.toMatch(/unit=|control=|steps=|◆/)
    expect(sharedHTML()).not.toMatch(/unit=|control=|steps=|◆/)
  })

  it("refreshes host notifications once and ignores incidental shadow events and teardown", async () => {
    document.body.innerHTML = '<demo-options></demo-options>'
    const widget = document.querySelector("demo-options")!
    const inner = document.createElement("input")
    widget.attachShadow({mode: "open"}).append(inner)
    await new Promise(resolve => setTimeout(resolve, 20))
    const post = vi.spyOn(editor, "postSelectionPath")
    inner.dispatchEvent(new Event("optionschange", {bubbles: true, composed: true}))
    document.body.dispatchEvent(new Event("optionschange", {bubbles: true}))
    await Promise.resolve()
    expect(post).not.toHaveBeenCalled()
    widget.dispatchEvent(new Event("optionschange", {bubbles: true}))
    widget.dispatchEvent(new Event("optionschange", {bubbles: true}))
    await Promise.resolve()
    expect(post).toHaveBeenCalledTimes(1)
    editor.features.widget.disable()
    await new Promise(resolve => setTimeout(resolve, 20))
    post.mockClear()
    widget.dispatchEvent(new Event("optionschange", {bubbles: true}))
    await Promise.resolve()
    expect(post).not.toHaveBeenCalled()
    editor.features.widget.enable()
    post.mockRestore()
  })

  it("rejects option and permission writes and actions guarded by unsupported callbacks", async () => {
    document.body.innerHTML = '<demo-options count="3"></demo-options>'
    const widget = document.querySelector("demo-options")!
    const legacy = vi.fn(() => false)
    Object.assign(widget, {
      options: {count: {type: "number", readOnly: legacy}, allow: {type: "checkbox", permission: true, disabled: legacy}, reset: {type: "button", confirm: legacy}},
    })
    const feature = editor.features.widget
    expect(feature.setOption(widget, "count", 4)).toBe(false)
    expect(feature.setPermission(widget, "allow", true)).toBe(false)
    expect(await feature.runAction(widget, "reset", true)).toBe(false)
    expect(widget.getAttribute("count")).toBe("3")
    expect(widget.hasAttribute("allow")).toBe(false)
    expect(legacy).not.toHaveBeenCalled()
  })

  it("rechecks action availability and confirmation, and keeps confirmed changes undoable", async () => {
    document.body.innerHTML = '<demo-options count="3"></demo-options>'
    const widget = document.querySelector("demo-options")!
    let disabled = false
    Object.defineProperty(widget, "options", {get: () => ({reset: {type: "button", confirm: "Reset?", disabled}})})
    const feature = editor.features.widget
    expect(await feature.runAction(widget, "reset")).toBe(false)
    disabled = true
    expect(await feature.runAction(widget, "reset", true)).toBe(false)
    disabled = false
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(await feature.runAction(widget, "reset", true)).toBe(true)
    expect(widget.getAttribute("count")).toBe("0")
    editor.doc.undo()
    expect(document.querySelector("demo-options")!.getAttribute("count")).toBe("3")
    editor.doc.redo()
    expect(document.querySelector("demo-options")!.getAttribute("count")).toBe("0")
  })

  it("reports async busy state and errors, then clears errors when retried", async () => {
    document.body.innerHTML = '<demo-options></demo-options>'
    const widget = document.querySelector("demo-options") as OptionsWidget
    let reject!: (error: Error) => void
    widget.reset = () => new Promise<void>((_resolve, fail) => { reject = fail }) as never
    const feature = editor.features.widget
    const running = feature.runAction(widget, "reset")
    expect(feature.getOptionsState([widget])!.actions[0].busy).toBe(true)
    expect(await feature.runAction(widget, "reset")).toBe(false)
    const failure = expect(running).rejects.toThrow("Cannot reset")
    reject(Error("Cannot reset"))
    await failure
    expect(feature.getOptionsState([widget])!.actions[0]).toMatchObject({error: "Cannot reset"})
    expect(feature.getOptionsState([widget])!.actions[0].busy).toBeUndefined()
    widget.reset = () => {}
    await feature.runAction(widget, "reset")
    expect(feature.getOptionsState([widget])!.actions[0].error).toBeUndefined()
  })
})


class AdvancedOptionsWidget extends HTMLElement {
  options = {
    duration: {type: "duration", min: 0, max: 100000, step: 0.25},
    blocks: {type: "tree", options: [
      {label: "Movement", children: [{value: "move"}, {value: "turn"}]}, {value: "stop"},
    ]},
    source: {type: "reference", selector: "demo-options"},
    importFiles: {type: "file", accept: ".txt,text/plain"},
    importMany: {type: "file", multiple: true},
  } satisfies Record<string, OptionDeclaration>
  get duration() { return Number(this.getAttribute("duration") ?? 0) }
  get blocks() { return JSON.parse(this.getAttribute("blocks") ?? "[]") }
  get source() { return this.getAttribute("source") }
  async importFiles(files: File[]) { this.setAttribute("imported", await files[0].text()) }
  importMany(files: File[]) { this.setAttribute("count", String(files.length)) }
}
customElements.define("advanced-options-widget", AdvancedOptionsWidget)

function advancedWidget(html = '<advanced-options-widget id="advanced"></advanced-options-widget>') {
  document.body.innerHTML = html
  editor.schema.extendWidgets([{tagName: "advanced-options-widget"}])
  return document.querySelector("advanced-options-widget") as AdvancedOptionsWidget
}

const chooseActionFiles = async (picker: HTMLInputElement, files: File[]) => {
  Object.defineProperty(picker, "files", {configurable: true, value: files})
  picker.dispatchEvent(new Event("change"))
  await new Promise(resolve => setTimeout(resolve))
}

describe("specialized widget options", () => {
  it("stores durations as seconds and tree values as leaf IDs, preserving existing orphan values", () => {
    const widget = advancedWidget(`<advanced-options-widget duration="65.25" blocks='["move","unknown"]'></advanced-options-widget>`)
    const feature = editor.features.widget
    expect(feature.setOption(widget, "duration", 90061.25)).toBe(true)
    expect(feature.setOption(widget, "duration", -1)).toBe(false)
    expect(feature.setOption(widget, "duration", 1.1)).toBe(false)
    expect(feature.setOption(widget, "blocks", ["move", "unknown", "turn"])).toBe(true)
    expect(feature.setOption(widget, "blocks", ["move", "injected"])).toBe(false)
    expect(feature.setOption(widget, "blocks", ["Movement"])).toBe(false)
    expect(widget.getAttribute("duration")).toBe("90061.25")
    expect(JSON.parse(widget.getAttribute("blocks")!)).toEqual(["move", "unknown", "turn"])
    expect(editor.toHTML(true)).not.toMatch(/data-duration|data-tree-|control=/)
  })

  it("lists current unique authored widget IDs without creating IDs or exposing shadow contents", () => {
    const widget = advancedWidget('<advanced-options-widget source="gone"></advanced-options-widget><section><demo-options id="source" title="Training"></demo-options><demo-options></demo-options><demo-options id="duplicate"></demo-options><p id="duplicate">Other</p></section>')
    widget.attachShadow({mode: "open"}).innerHTML = '<demo-options id="shadow"></demo-options>'
    const anonymous = document.querySelector("section demo-options:not([id])")!
    const option = editor.features.widget.getOptionsState([widget])!.options.find(option => option.name === "source")!
    expect(option.choices).toEqual([{value: "source", label: "Training #source"}])
    expect(option.referenceMissing).toBe(true)
    expect(widget.getAttribute("source")).toBe("gone")
    expect(anonymous.hasAttribute("id")).toBe(false)
    expect(editor.features.widget.setOption(widget, "source", "duplicate")).toBe(false)
    expect(editor.features.widget.setOption(widget, "source", "shadow")).toBe(false)
    expect(editor.features.widget.setOption(widget, "source", "source")).toBe(true)
    document.querySelector("#source")!.remove()
    expect(editor.features.widget.setOption(widget, "source", "source")).toBe(false)
    expect(editor.features.widget.getOptionsState([widget])!.options.find(option => option.name === "source")!.referenceMissing).toBe(true)
    expect(editor.features.widget.setOption(widget, "source", null)).toBe(true)
  })

  it("fails safely for invalid reference selectors and excludes self unless explicitly allowed", () => {
    const widget = advancedWidget()
    Object.defineProperty(widget, "options", {configurable: true, value: {source: {type: "reference", selector: "["}}})
    expect(editor.features.widget.getOptionsState([widget])!.options[0]).toMatchObject({disabled: "Invalid reference selector", choices: []})
    expect(editor.features.widget.setOption(widget, "source", "advanced")).toBe(false)
    Object.defineProperty(widget, "options", {value: {source: {type: "reference", selector: "advanced-options-widget", excludeSelf: false}}})
    expect(editor.features.widget.setOption(widget, "source", "advanced")).toBe(true)
  })

  it("refreshes reference choices for direct and remote DOM replacements and ID changes", async () => {
    const widget = advancedWidget('<advanced-options-widget source="source"></advanced-options-widget><demo-options id="source"></demo-options>')
    editor.features.widget.getOptionsState([widget])
    await new Promise(resolve => setTimeout(resolve, 20))
    const post = vi.spyOn(editor, "postSelectionPath")
    try {
      const source = document.querySelector("#source")!
      source.id = "renamed"
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(post).toHaveBeenCalled()
      expect(editor.features.widget.getOptionsState([widget])!.options.find(option => option.name === "source")!.choices)
        .toEqual([{value: "renamed", label: "demo-options #renamed"}])
      editor.doc.syncFromDOM()
      const remote = new Y.Doc()
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const sharedSource = sharedDOMBody(remote).get(1) as Y.XmlElement
      sharedSource.setAttribute("id", "remote-source")
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote))
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(editor.features.widget.getOptionsState([widget])!.options.find(option => option.name === "source")!.choices)
        .toEqual([{value: "remote-source", label: "demo-options #remote-source"}])
      remote.destroy()
    }
    finally { post.mockRestore() }
  })
})

describe("widget file-input actions", () => {
  const picker = () => editor.appendix.querySelector<HTMLInputElement>('input[type="file"]')!

  it("uses appendix file inputs and invokes single or multiple File[] imports without storing picker artifacts", async () => {
    const widget = advancedWidget()
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {})
    try {
      const before = editor.toHTML(true)
      const feature = editor.features.widget
      expect(await feature.runAction(widget, "importFiles")).toBe(true)
      expect(picker().accept).toBe(".txt,text/plain")
      expect(picker().multiple).toBe(false)
      expect(editor.toHTML(true)).toBe(before)
      expect(sharedHTML()).not.toContain('type="file"')
      editor.doc.stopCapturing()
      await chooseActionFiles(picker(), [new File(["hello"], "source.txt", {type: "text/plain"})])
      expect(widget.getAttribute("imported")).toBe("hello")
      expect(picker()).toBeNull()
      editor.doc.undo()
      expect(document.querySelector("advanced-options-widget")!.hasAttribute("imported")).toBe(false)
      editor.doc.redo()
      const current = document.querySelector("advanced-options-widget")!
      expect(current.getAttribute("imported")).toBe("hello")
      await feature.runAction(current, "importMany")
      expect(picker().multiple).toBe(true)
      await chooseActionFiles(picker(), [new File(["a"], "a.txt"), new File(["b"], "b.txt")])
      expect(current.getAttribute("count")).toBe("2")
      expect(JSON.stringify(feature.getOptionsState([current]))).not.toContain("source.txt")
    }
    finally { click.mockRestore() }
  })

  it("cleans up cancellation, superseded pickers, detached targets, and destruction", async () => {
    const widget = advancedWidget()
    const method = vi.spyOn(widget, "importFiles")
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {})
    try {
      const feature = editor.features.widget
      await feature.runAction(widget, "importFiles")
      const first = picker()
      first.dispatchEvent(new Event("cancel"))
      expect(picker()).toBeNull()
      await feature.runAction(widget, "importFiles")
      const replaced = picker()
      await feature.runAction(widget, "importMany")
      expect(replaced.isConnected).toBe(false)
      expect(picker().multiple).toBe(true)
      picker().dispatchEvent(new Event("cancel"))
      await feature.runAction(widget, "importFiles")
      const stale = picker()
      widget.replaceWith(document.createElement("advanced-options-widget"))
      await chooseActionFiles(stale, [new File(["stale"], "stale.txt")])
      expect(method).not.toHaveBeenCalled()
      expect(picker()).toBeNull()
      const next = document.querySelector("advanced-options-widget")!
      await feature.runAction(next, "importFiles")
      feature.disable()
      expect(picker()).toBeNull()
      expect(await feature.runAction(next, "importFiles")).toBe(false)
      expect(picker()).toBeNull()
      feature.enable()
    }
    finally { click.mockRestore() }
  })

  it("rechecks current file declarations and availability when the chooser completes", async () => {
    const widget = advancedWidget()
    const method = vi.spyOn(widget, "importFiles")
    let disabled = false, accept = ".txt"
    Object.defineProperty(widget, "options", {get: () => ({importFiles: {disabled, type: "file", accept}})})
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {})
    try {
      const feature = editor.features.widget
      await feature.runAction(widget, "importFiles")
      disabled = true
      await chooseActionFiles(picker(), [new File(["blocked"], "blocked.txt")])
      expect(method).not.toHaveBeenCalled()
      disabled = false
      await feature.runAction(widget, "importFiles")
      accept = ".json"
      await chooseActionFiles(picker(), [new File(["stale"], "stale.txt")])
      expect(method).not.toHaveBeenCalled()
      expect(picker()).toBeNull()
      expect(await feature.runAction(widget, "importFiles", false, [])).toBe(false)
      expect(await feature.runAction(widget, "importFiles", false, [new File([], "a"), new File([], "b")])).toBe(false)
    }
    finally { click.mockRestore() }
  })

  it("handles ww-request-media from widgets via an appendix file picker and cleans up on cancel/disable", async () => {
    const widget = advancedWidget()
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {})
    try {
      const feature = editor.features.widget
      const pending = new Promise<string | null>(resolve => {
        const dispatched = widget.dispatchEvent(new CustomEvent("ww-request-media", {
          bubbles: true,
          composed: true,
          cancelable: true,
          detail: {media: "image", accept: "image/png", resolve},
        }))
        expect(dispatched).toBe(false)
      })
      expect(picker().accept).toBe("image/png")
      await chooseActionFiles(picker(), [new File([new Uint8Array([137, 80, 78, 71])], "pic.png", {type: "image/png"})])
      const resolved = await pending
      expect(resolved).toMatch(/^data:image\/png;base64,/)
      expect(picker()).toBeNull()

      const cancelled = new Promise<string | null>(resolve => {
        widget.dispatchEvent(new CustomEvent("ww-request-media", {
          bubbles: true,
          composed: true,
          cancelable: true,
          detail: {media: "audio", resolve},
        }))
      })
      expect(picker().accept).toBe("audio/*")
      picker().dispatchEvent(new Event("cancel"))
      expect(await cancelled).toBeNull()
      expect(picker()).toBeNull()

      const disabledDuringPick = new Promise<string | null>(resolve => {
        widget.dispatchEvent(new CustomEvent("ww-request-media", {
          bubbles: true,
          composed: true,
          cancelable: true,
          detail: {resolve},
        }))
      })
      expect(picker().accept).toBe("image/*,audio/*,video/*")
      feature.disable()
      expect(await disabledDuringPick).toBeNull()
      expect(picker()).toBeNull()
      feature.enable()
    }
    finally { click.mockRestore() }
  })
})
