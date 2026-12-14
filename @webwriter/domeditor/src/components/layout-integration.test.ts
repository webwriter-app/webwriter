// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {DomEditor} from "./dom-editor"
import type {DomEditorToolbox} from "./toolbox"
import {
  executeCompleteEvent,
  loadWidgetsMessage,
  selectionChangeEvent,
  type ElementStyleState,
} from "../editor-bridge"
import type {LayoutSelectionState} from "../layouts"
import {INSTALLED_PACKAGES_STORAGE_KEY, WebWriterPackageRegistry, type WebWriterPackage} from "../packages"
import type {AppRibbon} from "./ribbon"
import {widgetLayouts} from "./layout-preview"
import {completePendingPackageLoad} from "./dom-editor.test-utils"

const styleState = (display: "grid" | "flex"): ElementStyleState => ({
  target: {localName: "section", namespaceURI: "http://www.w3.org/1999/xhtml", canMoveUp: true, canMoveDown: true},
  inline: {display: {value: display, priority: ""}},
  computed: {display},
  context: {display, parentDisplay: "block"},
})

const layoutState = (kind: "grid" | "flex" = "grid", item = false): LayoutSelectionState => ({
  kind,
  item,
  columns: {tracks: ["minmax(0, 1fr)", "1fr"], automatic: 0, reason: null},
  rows: {tracks: ["auto"], automatic: 1, reason: null},
  style: styleState(kind),
})

const tableState = {
  active: true,
  cellSelection: false,
  rows: 2,
  columns: 2,
  selectedCells: 1,
  canMerge: false,
  canSplit: false,
  hasCaption: false,
  hasHeader: false,
  hasFooter: false,
}

const completePackageLoad = (editorWindow: Window) => {
  const postMessage = vi.spyOn(editorWindow, "postMessage").mockImplementation((message: any) => {
    if(message?.type !== loadWidgetsMessage || typeof message.requestId !== "string") return
    queueMicrotask(() => window.dispatchEvent(new MessageEvent("message", {
      data: {
        type: executeCompleteEvent,
        detail: {requestId: message.requestId, result: undefined},
        bridgeNonce: message.bridgeNonce,
      },
      source: editorWindow,
      origin: window.location.origin,
    })))
  })
  return postMessage
}

const mountEditor = async () => {
  const editor = new DomEditor()
  Object.assign(editor, {frameStarted: true})
  document.body.append(editor)
  await editor.updateComplete
  const iframe = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
  const editorWindow = iframe.contentWindow!
  completePackageLoad(editorWindow)
  iframe.dispatchEvent(new Event("load"))
  return {editor, editorWindow}
}

const sendSelection = (
  editor: DomEditor,
  editorWindow: Window,
  detail: Record<string, unknown>,
) => window.dispatchEvent(new MessageEvent("message", {
  data: {
    type: selectionChangeEvent,
    bridgeNonce: (editor as any).bridgeNonce,
    detail: {
      path: [{path: [], name: "Document"}, {path: [0], name: "Section"}],
      ...detail,
    },
  },
  source: editorWindow,
  origin: window.location.origin,
}))

const settle = async (editor: DomEditor) => {
  await editor.updateComplete
  const toolbox = editor.shadowRoot!.querySelector<DomEditorToolbox>("dom-editor-toolbox")!
  await toolbox.updateComplete
  await Promise.resolve()
  await toolbox.updateComplete
  return toolbox
}

afterEach(async () => {
  const frames = [
    ...document.body.querySelectorAll<HTMLIFrameElement>("iframe"),
    ...Array.from(document.body.querySelectorAll<DomEditor>("dom-editor"))
      .flatMap(editor => Array.from(editor.shadowRoot?.querySelectorAll<HTMLIFrameElement>("iframe") ?? [])),
  ]
  frames.forEach(frame => frame.remove())
  document.body.replaceChildren()
  vi.restoreAllMocks()
  await (window as unknown as {happyDOM: {abort(): Promise<void>}}).happyDOM.abort()
})

beforeEach(() => {
  vi.spyOn(WebWriterPackageRegistry.prototype, "search").mockResolvedValue([])
})

function layoutPackage(name: string, tag: string): WebWriterPackage {
  return {name, version: "1.0.0", label: tag, authors: [], keywords: [], links: {}, scripts: [], styles: [], members: [{
    packageName: name, packageVersion: "1.0.0", exportName: `./widgets/${tag}.js`, id: tag, tagName: tag,
    kind: "widget", label: tag, insertable: true, editingConfig: {content: "flow*", layout: {viewport: "infinite"}},
    layoutPreviewUrl: `https://cdn.test/${tag}.svg`,
  }]}
}

describe("layout host and toolbox integration", () => {
  it("installs Tasks and Pages once and respects removal of both on the next launch", async () => {
    const tasks = layoutPackage("@webwriter/tasks", "example-task")
    const pages = layoutPackage("@webwriter/pages", "example-pages")
    const other = layoutPackage("@example/other", "example-other")
    vi.mocked(WebWriterPackageRegistry.prototype.search).mockResolvedValue([other, tasks, pages])
    vi.spyOn(WebWriterPackageRegistry.prototype, "latestCompatibleVersion").mockImplementation(async (_, version) => version)
    localStorage.removeItem(INSTALLED_PACKAGES_STORAGE_KEY)
    try {
      const first = new DomEditor()
      document.body.append(first)
      const host = first as any
      await vi.waitFor(() => expect(host.installedPackages).toEqual([tasks, pages]))
      first.remove()
      host.frameStarted = false
      await host.setPackageInstalled(tasks, false)
      await host.setPackageInstalled(pages, false)
      expect(localStorage.getItem(INSTALLED_PACKAGES_STORAGE_KEY)).toBe("[]")
      const second = new DomEditor()
      document.body.append(second)
      await vi.waitFor(() => expect((second as any).packages).toHaveLength(3))
      expect((second as any).installedPackages).toEqual([])
    }
    finally { localStorage.removeItem(INSTALLED_PACKAGES_STORAGE_KEY) }
  })

  it("waits for the initial frame before capturing a first layout choice", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const pkg = layoutPackage("@example/plane", "example-plane")
    host.installedPackages = [pkg]
    await settle(editor)
    let ready!: () => void
    host.packageLoadPromise = new Promise<void>(resolve => { ready = resolve })
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const apply = host.applyLayoutChoice({memberId: "example-plane"})
    await Promise.resolve()
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({type: "setWidgetLayout"}))
    ready()
    await apply
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setWidgetLayout", initialSnapshot: expect.any(String)}))
  })

  it("uses the same registered layout for New, saved defaults, and older preferences", async () => {
    const {editor} = await mountEditor()
    const host = editor as any
    const pkg = layoutPackage("@example/plane", "example-plane")
    pkg.members[0].editingConfig!.layout!.legacy = "canvas"
    host.installedPackages = [pkg]
    await settle(editor)
    const ribbon = editor.shadowRoot!.querySelector<AppRibbon>("app-ribbon")!
    await ribbon.updateComplete
    const buttons = (ribbon as any).fileMenuGroups()[0].buttons
    expect(buttons.find((button: any) => button.label === "New").submenu.map((button: any) => button.action))
      .toEqual(["new:document", "new:widget:example-plane:"])
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    for(const preference of ["widget:example-plane:", "canvas"]) {
      await host.applyDefaultLayout(preference, host.frameRevision)
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setWidgetLayout",
        target: expect.objectContaining({host: "example-plane"})}))
      execute.mockClear()
    }
  })

  it("loads a catalog layout into the reloaded frame before applying it", async () => {
    const {editor, editorWindow} = await mountEditor()
    const host = editor as any
    const pkg = layoutPackage("@example/plane", "example-plane")
    const local = {...pkg, label: "Local", members: [{...pkg.members[0], id: "local"}]}
    expect(widgetLayouts([], [local], [pkg]).map(item => item.member.id)).toEqual(["local"])
    expect(widgetLayouts([pkg], [local], [pkg]).map(item => item.member.id)).toEqual(["example-plane"])
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({update: []})
    const resolve = vi.spyOn(host.packageRegistry, "getPackage").mockResolvedValue(pkg)
    sendSelection(editor, editorWindow, {documentLayout: {mode: "document", canConvert: false, canStartWidgetLayout: true, zoom: 100}})
    await settle(editor)
    host.packages = [pkg]
    await settle(editor)
    const card = editor.shadowRoot!.querySelector<HTMLButtonElement>('.document-layout-cards [data-layout-member="example-plane"]')!
    expect(card.disabled).toBe(false)
    expect(card.querySelector("img")?.getAttribute("src")).toBe(pkg.members[0].layoutPreviewUrl)
    const change = {type: "setWidgetLayout", expectedHost: null, initialSnapshot: expect.any(String), target: {host: "example-plane", html: "<example-plane></example-plane>"}}
    try {
      card.click()
      await vi.waitFor(() => expect(host.installedPackages).toEqual([pkg]))
      expect(resolve).toHaveBeenCalledOnce()
      expect(execute).not.toHaveBeenCalledWith(change)
      const frame = editor.shadowRoot!.querySelector<HTMLIFrameElement>("iframe.editor-frame")!
      frame.dispatchEvent(new Event("load"))
      completePendingPackageLoad(editor)
      await vi.waitFor(() => expect(execute).toHaveBeenCalledWith(change))
      expect(host.documentLayoutError).toBe("")
    }
    finally { localStorage.removeItem(INSTALLED_PACKAGES_STORAGE_KEY) }
  })

  it("installs a layout snippet and its dependencies together and ignores a replaced frame", async () => {
    const {editor, editorWindow} = await mountEditor()
    const host = editor as any
    const pkg = layoutPackage("@example/slides", "example-deck")
    const extra = layoutPackage("@example/extra", "example-extra")
    pkg.manifest = {name: pkg.name, version: pkg.version, optionalDependencies: {[extra.name]: "^1.0.0"}}
    pkg.members[0].insertable = false
    pkg.members.push({id: "deck", kind: "snippet", packageName: pkg.name, packageVersion: pkg.version,
      exportName: "./snippets/deck.html", insertable: true, label: "Deck",
      editingConfig: {layout: {host: "example-deck"}, dependencies: [extra.name]}})
    host.packages = [pkg]
    vi.spyOn(host.packageRegistry, "getPackage").mockResolvedValue(pkg)
    vi.spyOn(host.packageRegistry, "getPackageForRange").mockResolvedValue(extra)
    vi.spyOn(host.packageRegistry, "fetchSnippet").mockResolvedValue("<example-deck></example-deck>")
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const reload = vi.spyOn(host, "reloadEditor").mockImplementation(async packages => {
      host.installedPackages = packages
      host.frameRevision += 2
    })
    sendSelection(editor, editorWindow, {documentLayout: {mode: "document", canConvert: false, canStartWidgetLayout: true, zoom: 100}})
    await settle(editor)
    editor.shadowRoot!.querySelector<HTMLButtonElement>('.document-layout-cards [data-layout-member="deck"]')!.click()
    await vi.waitFor(() => expect(reload).toHaveBeenCalledExactlyOnceWith([pkg, extra]))
    expect(host.documentLayoutConversionCount).toBe(0)
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({type: "setWidgetLayout"}))
  })

  it("does not apply a layout if installation fails", async () => {
    const {editor, editorWindow} = await mountEditor()
    const host = editor as any
    host.packages = [layoutPackage("@example/plane", "example-plane")]
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    vi.spyOn(host.packageRegistry, "getPackage").mockRejectedValue(new Error("Unavailable"))
    sendSelection(editor, editorWindow, {documentLayout: {mode: "document", canConvert: false, canStartWidgetLayout: true, zoom: 100}})
    await settle(editor)
    editor.shadowRoot!.querySelector<HTMLButtonElement>('.document-layout-cards [data-layout-member="example-plane"]')!.click()
    await vi.waitFor(() => expect(host.documentLayoutError).toBe("Unavailable"))
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({type: "setWidgetLayout"}))
  })

  it("orders layout cards independently of package discovery and selects only the matching variant", async () => {
    const {editor, editorWindow} = await mountEditor()
    const pkg = layoutPackage("@example/pages", "example-pages")
    const member = pkg.members[0]
    const cards = ["pages", "board", "canvas", "slides", "branches"].map(id => ({
      ...member, id, label: id, tagName: id === "branches" ? undefined : `example-${id}`,
      kind: id === "branches" ? "snippet" : "widget", exportName: id === "branches" ? "./snippets/branches.html" : `./widgets/example-${id}.js`,
      editingConfig: {layout: {order: ["canvas", "slides", "board", "pages", "branches"].indexOf(id),
        ...(id === "branches" ? {host: "example-pages", variant: "branches"} : {})}},
    }))
    const host = editor as any
    host.installedPackages = [{...pkg, members: [...cards, cards.at(-1)]}]
    sendSelection(editor, editorWindow, {documentLayout: {mode: "document", canConvert: false, zoom: 100,
      widgetHost: "example-pages", widgetVariant: "branches", canStartWidgetLayout: false}})
    await settle(editor)
    const buttons = Array.from(editor.shadowRoot!.querySelectorAll<HTMLButtonElement>(".document-layout-cards [data-layout-member]"))
    expect(buttons.map(button => button.dataset.layoutMember)).toEqual(["canvas", "slides", "board", "pages", "branches"])
    expect(buttons.filter(button => button.getAttribute("aria-pressed") === "true")).toEqual([buttons[4]])
    expect(buttons[3].disabled).toBe(true)
  })

  it("keeps the bottom package layout switcher and toolbox in sync with full-page widgets", async () => {
    const {editor, editorWindow} = await mountEditor()
    const host = editor as any
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    const pkg = {name: "@webwriter/pages", version: "3.2.1", label: "Pages", authors: [], keywords: [], links: {}, scripts: [], styles: []}
    const member = {insertable: true, kind: "widget", packageName: pkg.name, packageVersion: pkg.version}
    host.installedPackages = [{...pkg, members: [
      {...member, id: "pages", tagName: "webwriter-pages", label: "Pages", exportName: "./widgets/webwriter-pages.js"},
      {...member, id: "slides", kind: "snippet", exportName: "./snippets/slides.html", label: "Slides",
        editingConfig: {layout: {host: "webwriter-pages", preview: "./layouts/slides.svg"}}, layoutPreviewUrl: "https://cdn.test/slides.svg"},
      {...member, id: "board", tagName: "test-board", exportName: "./widgets/test-board.js", label: "Board",
        editingConfig: {layout: {preview: "./layouts/board.svg"}}, layoutPreviewUrl: "https://cdn.test/board.svg"},
      {...member, id: "other", tagName: "test-other", exportName: "./widgets/test-other.js", label: "Other", insertable: false, editingConfig: {layout: {}}},
    ]}]
    const members = host.installedPackages[0].members
    expect(widgetLayouts([{...pkg, members: [members[0], {...members[1], editingConfig: {}}]}])).toEqual([])
    const state = {mode: "document", canConvert: false, canStartWidgetLayout: true, zoom: 100}
    const select = (widgetHost?: string) => sendSelection(editor, editorWindow, {
      path: [{path: [], name: "Document"}], nodeSelected: true, documentLayout: {...state, widgetHost},
    })
    select()
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await settle(editor)
    const cards = editor.shadowRoot!.querySelector(".document-layout-cards")!
    expect(Array.from(cards.querySelectorAll("button"), button => button.getAttribute("aria-label"))).toEqual(["Document", "Slides", "Board"])
    expect(cards.querySelector('[data-layout-member="slides"] .document-layout-preview img')?.getAttribute("src")).toBe("https://cdn.test/slides.svg")
    const preview = '[data-layout-member="board"] img'
    expect(cards.querySelector(preview)?.getAttribute("src")).toBe("https://cdn.test/board.svg")
    expect(toolbox.shadowRoot!.querySelector(preview)?.getAttribute("src")).toBe("https://cdn.test/board.svg")
    const html = '<webwriter-pages type="pages"><webwriter-page></webwriter-page></webwriter-pages>'
    vi.spyOn(WebWriterPackageRegistry.prototype, "fetchSnippet").mockResolvedValue(html)
    cards.querySelector<HTMLButtonElement>('[data-layout-member="slides"]')!.click()
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setWidgetLayout", expectedHost: null, initialSnapshot: expect.any(String),
      target: {host: "webwriter-pages", html}}))
    select("webwriter-pages")
    await settle(editor)
    host.dirtyTrackingReady = true
    host.fileDirty = false
    host.updateDocumentLayoutsVisibility()
    expect(host.documentLayoutsDismissed).toBe(false)
    expect(cards.querySelector('[aria-pressed="true"]')?.getAttribute("data-layout-member")).toBe("slides")
    cards.querySelector<HTMLButtonElement>('[data-layout-member="board"]')!.click()
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith({type: "setWidgetLayout", expectedHost: "webwriter-pages", initialSnapshot: expect.any(String),
      target: {host: "test-board", html: "<test-board></test-board>"}}))
    select("test-board")
    await settle(editor)
    cards.querySelector<HTMLButtonElement>('[data-mode="document"]')!.click()
    expect(execute).toHaveBeenCalledWith({type: "setWidgetLayout", expectedHost: "test-board", initialSnapshot: expect.any(String), target: null})
  })

  it("shows Theme, widget options and metadata for a captured root, then Style for its children", async () => {
    const {editor, editorWindow} = await mountEditor()
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(undefined)
    const root = {path: [2], name: "Pages", fillViewport: true, icon: "Packages"}
    const widget = {path: [2], localName: "webwriter-pages", options: [], actions: []}
    sendSelection(editor, editorWindow, {path: [root], capture: true, widget})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await settle(editor)
    const drawers = () => Array.from(toolbox.shadowRoot!.querySelectorAll("ribbon-drawer"), drawer => drawer.label)
    expect(drawers()).toEqual(["Theme", "Document", "Pages"])
    expect(toolbox.shadowRoot!.querySelector(".attribution-field, .fill-page")).toBeNull()
    expect(toolbox.shadowRoot!.querySelector("document-head-editor")).not.toBeNull()
    toolbox.dispatchEvent(new CustomEvent("widget-option-change", {detail: {name: "type", value: "pages"}, bubbles: true, composed: true}))
    expect(execute).toHaveBeenCalledWith({type: "setWidgetOption", path: [2], localName: "webwriter-pages", name: "type", value: "pages"})
    sendSelection(editor, editorWindow, {path: [root, {path: [2, 0], name: "Page"}], nodeSelected: true,
      widget: {...widget, path: [2, 0], localName: "webwriter-page"}})
    await settle(editor)
    expect(drawers()).toEqual(["Style", "Page"])
    expect(toolbox.shadowRoot!.querySelector("document-head-editor")).toBeNull()
  })

  it("mirrors valid layout state and labels grid, flex, and table contexts", async () => {
    const {editor, editorWindow} = await mountEditor()
    const grid = layoutState("grid")
    sendSelection(editor, editorWindow, {layout: grid})
    let toolbox = await settle(editor)

    expect((editor as any).layoutSelection).toEqual(grid)
    expect(toolbox.layout).toEqual(grid)
    expect(toolbox.activeTool).toBeNull()
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('button[data-tool="Edit"]')!.getAttribute("aria-label"))
      .toBe("Edit")

    sendSelection(editor, editorWindow, {layout: layoutState("flex")})
    toolbox = await settle(editor)
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('button[data-tool="Edit"]')!.getAttribute("aria-label"))
      .toBe("Edit")

    sendSelection(editor, editorWindow, {table: tableState, nodeSelected: true, path: [{path: [], name: "Document"}, {path: [0], name: "Table"}]})
    toolbox = await settle(editor)
    expect((editor as any).layoutSelection).toBeNull()
    expect(toolbox.layout).toBeNull()
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector<HTMLButtonElement>('button[data-tool="Edit"]')!.getAttribute("aria-label"))
      .toBe("Edit Table")
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[data-specialized="table"]')).not.toBeNull()
  })

  it("keeps Edit closed for an inserted selection", async () => {
    const {editor, editorWindow} = await mountEditor()
    let toolbox = await settle(editor)
    sendSelection(editor, editorWindow, {layout: layoutState("grid")})
    toolbox = await settle(editor)
    expect(toolbox.activeTool).toBeNull()

    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("grid")})
    toolbox = await settle(editor)
    expect(toolbox.activeTool).toBeNull()

    toolbox.selectTool(null)
    sendSelection(editor, editorWindow, {layout: layoutState("grid")})
    toolbox = await settle(editor)
    expect(toolbox.activeTool).toBeNull()
  })

  it("withholds the old layout editor and insertion presets", async () => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("grid")})
    const toolbox = await settle(editor)
    expect(toolbox.shadowRoot!.querySelector("layout-editor")).toBeNull()
    const ribbon = editor.shadowRoot!.querySelector("app-ribbon")!
    expect(ribbon.shadowRoot!.querySelector(".layout-gallery, .layout-opener")).toBeNull()
  })

  it("uses float controls for authored content instead of arrangement controls", async () => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true)})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    toolbox.elementStyle = {
      ...styleState("flex"),
      inline: {"margin-right": {value: "var(--ww-float-outset)", priority: ""}},
      computed: {display: "flex", float: "right"},
    }
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Arrangement"]')).toBeNull()
    const group = toolbox.shadowRoot!.querySelector('[role="group"][aria-label="Placement"]')!
    expect(group).not.toBeNull()
    const actions: Array<{type: "setFloat", side: "far-left" | "none" | "far-right", alignment?: "left" | "center" | "right"} | {type: "moveFloat", direction: "up" | "down"}> = []
    toolbox.addEventListener("layout-action", (event: Event) => actions.push((event as CustomEvent).detail))
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(true)
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Style"] [aria-label="Placement"]')).not.toBeNull()
    const allButtons = Array.from(group.querySelectorAll<HTMLButtonElement>("button"))
    expect(allButtons.map(button => button.getAttribute("aria-label")))
      .toEqual(["Move down", "Float left", "No float, align left", "No float, align center", "No float, align right", "Float right", "Move up"])
    expect(allButtons.every(button => button.querySelector("svg") && !button.textContent?.trim())).toBe(true)
    expect(getComputedStyle(group).width).toBe("100%")
    expect(getComputedStyle(group.parentElement!).paddingLeft).toBe("0px")
    expect(getComputedStyle(group.parentElement!).paddingRight).toBe("0px")
    expect(getComputedStyle(allButtons[0]).flexGrow).toBe("0")
    expect(getComputedStyle(allButtons[6]).flexGrow).toBe("0")
    for(const button of [allButtons[0], allButtons[6]]) {
      // Happy DOM does not resolve logical padding into its physical sides.
      expect(getComputedStyle(button).getPropertyValue("padding-inline")).toBe(".1rem")
      expect(getComputedStyle(button).minHeight).toBe(getComputedStyle(allButtons[1]).minHeight)
      const iconStyle = getComputedStyle(button.querySelector("svg")!)
      const placementIconStyle = getComputedStyle(allButtons[1].querySelector("svg")!)
      expect(parseFloat(iconStyle.width)).toBeLessThan(parseFloat(placementIconStyle.width))
      expect(parseFloat(iconStyle.height)).toBeLessThan(parseFloat(placementIconStyle.height))
    }
    const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"))
    for(const button of buttons) {
      expect(getComputedStyle(button).flexGrow).toBe("1")
      expect(getComputedStyle(button).flexBasis).toBe("0px")
    }
    expect(buttons.map(button => button.textContent?.trim())).toEqual(["", "", "", "", ""])
    expect(buttons.map(button => button.getAttribute("aria-label"))).toEqual(["Float left", "No float, align left", "No float, align center", "No float, align right", "Float right"])
    expect(buttons.every(button => button.querySelector("svg"))).toBe(true)
    expect(group.classList.contains("float-button-group")).toBe(true)
    expect(buttons.map(button => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "false", "false", "true"])
    for(const button of buttons) button.click()
    expect(actions).toEqual([
      {type: "setFloat", side: "far-left"},
      ...["left", "center", "right"].map(alignment => ({type: "setFloat", side: "none", alignment})),
      {type: "setFloat", side: "far-right"},
    ])
    const executed = execute.mock.calls.map(([action]) => action as Record<string, unknown>)
    expect(executed).toEqual(actions.map(action => ({...action, topLevel: true})))
    const down = allButtons[0], up = allButtons[6]
    expect(down.querySelector(".icon-tabler-arrow-down")).not.toBeNull()
    expect(up.querySelector(".icon-tabler-arrow-up")).not.toBeNull()
    up.click(); down.click()
    expect(actions.slice(-2)).toEqual([{type:"moveFloat", direction:"up"}, {type:"moveFloat", direction:"down"}])
    expect(execute.mock.calls.slice(-2).map(([action]) => action as Record<string, unknown>))
      .toEqual(actions.slice(-2).map(action => ({...action, topLevel: true})))
  })

  it("preserves the editor float pin state through style normalization to the Pin checkbox", async () => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true)})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const state: ElementStyleState = {
      ...styleState("flex"),
      target: {...styleState("flex").target!, float: "far-left", floatSticky: true},
    }
    vi.spyOn(editor, "execute").mockResolvedValue(state)

    await (editor as any).refreshElementStyleState()
    await settle(editor)

    expect(toolbox.shadowRoot!.querySelector<HTMLInputElement>(".float-pin input")!.checked).toBe(true)
  })

  it("keeps an inline float selection visible when a narrow style overrides it", async () => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true)})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    toolbox.elementStyle = {
      ...styleState("flex"),
      inline: {
        float: {value: "right", priority: ""},
        "margin-right": {value: "var(--ww-float-outset)", priority: ""},
      },
      computed: {display: "flex", float: "none"},
    }
    await toolbox.updateComplete
    let buttons = Array.from(toolbox.shadowRoot!.querySelector('[role="group"][aria-label="Placement"]')!
      .querySelectorAll<HTMLButtonElement>("button[aria-pressed]"))
    expect(buttons.map(button => button.getAttribute("aria-pressed")))
      .toEqual(["false", "false", "false", "false", "true"])

    toolbox.elementStyle = {
      ...toolbox.elementStyle!,
      inline: {"margin-right": {value: "var(--ww-float-outset)", priority: ""}},
    }
    await toolbox.updateComplete
    buttons = Array.from(toolbox.shadowRoot!.querySelector('[role="group"][aria-label="Placement"]')!
      .querySelectorAll<HTMLButtonElement>("button[aria-pressed]"))
    expect(buttons.map(button => button.getAttribute("aria-pressed")))
      .toEqual(["false", "false", "true", "false", "false"])
  })

  it.each(["none", "far-right"] as const)("refreshes Placement arrow availability from live sibling state for %s placement", async float => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true)})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const state: ElementStyleState = {...styleState("flex"), target: {...styleState("flex").target!, float}}
    vi.spyOn(editor, "execute").mockResolvedValue(state)
    for(const [canMoveUp, canMoveDown] of [[false, true], [true, true], [true, false], [false, false], [undefined, undefined]]) {
      Object.assign(state.target!, {canMoveUp, canMoveDown})
      await (editor as any).refreshElementStyleState()
      await settle(editor)
      const group = toolbox.shadowRoot!.querySelector('[aria-label="Placement"]')!
      expect(group.querySelector<HTMLButtonElement>('button[aria-label="Move up"]')!.disabled).toBe(!canMoveUp)
      expect(group.querySelector<HTMLButtonElement>('button[aria-label="Move down"]')!.disabled).toBe(!canMoveDown)
      for(const button of group.querySelectorAll<HTMLButtonElement>(".float-move")) {
        expect(Number(getComputedStyle(button).opacity || "1")).toBe(button.disabled ? .4 : 1)
        expect(getComputedStyle(button).cursor).toBe(button.disabled ? "default" : "pointer")
      }
    }
  })

  it.each(["left", "center", "right"] as const)("reflects refreshed no-float %s alignment and moves only the icon square", async alignment => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true)})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    vi.spyOn(editor, "execute").mockResolvedValue({...styleState("flex"), target: {...styleState("flex").target!, float: "none", alignment}})
    await (editor as any).refreshElementStyleState()
    await settle(editor)
    const group = toolbox.shadowRoot!.querySelector('[aria-label="Placement"]')!
    expect(group.querySelector('[aria-pressed="true"]')!.getAttribute("aria-label")).toBe(`No float, align ${alignment}`)
    const icons = ["left", "center", "right"].map(side => group.querySelector(`button[aria-label="No float, align ${side}"] svg`)!)
    const paths = icons.map(icon => Array.from(icon.querySelectorAll("path"), path => path.getAttribute("d")))
    expect(new Set(paths.map(path => path[1])).size).toBe(3)
    expect(paths[1].slice(2)).toEqual(paths[0].slice(2))
    expect(paths[2].slice(2)).toEqual(paths[0].slice(2))
    toolbox.htmlPending = true
    await toolbox.updateComplete
    expect(Array.from(group.querySelectorAll<HTMLButtonElement>("button")).every(button => button.disabled)).toBe(true)
  })

  it.each(["canvas", "slides"] as const)("offers four Placement buttons in the %s Style drawer and routes their commands", async mode => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true), documentLayout: {mode, canConvert: true, zoom: 100}})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const state = {...styleState("flex"), target: {...styleState("flex").target!, placement: {canMoveUp: true, canMoveDown: true}}}
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(state)
    await (editor as any).refreshElementStyleState()
    await toolbox.updateComplete
    const group = toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Style"] [aria-label="Placement"]')!
    expect(group.classList.contains("float-button-group")).toBe(true)
    expect(group.previousElementSibling?.textContent).toBe("Placement")
    const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>("button"))
    expect(buttons.map(button => button.getAttribute("aria-label"))).toEqual(["Move to front", "Move up", "Move down", "Move to back"])
    expect(buttons.every(button => button.querySelector("svg"))).toBe(true)
    execute.mockClear().mockResolvedValue(true)
    for(const button of buttons) {
      const pointer = new PointerEvent("pointerdown", {button: 0, cancelable: true})
      button.dispatchEvent(pointer)
      expect(pointer.defaultPrevented).toBe(true)
      button.click()
    }
    expect(execute.mock.calls.map(([action]) => action)).toEqual(["front", "up", "down", "back"].map(direction => ({type: "movePlacement", direction, topLevel: true})))
    for(const [placement, disabled] of [
      [{canMoveUp: false, canMoveDown: true}, [true, true, false, false]],
      [{canMoveUp: true, canMoveDown: false}, [false, false, true, true]],
      [undefined, [true, true, true, true]],
    ] as const) {
      toolbox.elementStyle = {...toolbox.elementStyle, target: {...toolbox.elementStyle.target!, placement}}
      await toolbox.updateComplete
      expect(buttons.map(button => button.disabled)).toEqual(disabled)
    }
    toolbox.elementStyle = {...toolbox.elementStyle, target: {...toolbox.elementStyle.target!, placement: {canMoveUp: true, canMoveDown: true}}}
    toolbox.htmlPending = true
    await toolbox.updateComplete
    expect(buttons.every(button => button.disabled)).toBe(true)
    toolbox.htmlPending = false
    toolbox.historyState = {...toolbox.historyState, preview: {checkpointId: "version", isCurrent: false, added: 0, removed: 0, modified: 0}}
    await toolbox.updateComplete
    expect(buttons.every(button => button.disabled)).toBe(true)
  })

  it.each(["canvas", "slides"] as const)("routes Group and Ungroup below Placement in the %s Style drawer", async mode => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true), documentLayout: {mode, canConvert: true, zoom: 100}})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const state = styleState("flex")
    const execute = vi.spyOn(editor, "execute").mockResolvedValue({
      ...state, target: {...state.target!, spatialGrouping: {canGroup: true, canUngroup: false}},
    })
    await (editor as any).refreshElementStyleState()
    await toolbox.updateComplete
    const row = toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Style"] [aria-label="Grouping"]')!
    expect(row.previousElementSibling?.textContent).toBe("Grouping")
    expect(row.previousElementSibling?.previousElementSibling?.getAttribute("aria-label")).toBe("Placement")
    const buttons = Array.from(row.querySelectorAll<HTMLButtonElement>("button"))
    expect(buttons.map(button => button.getAttribute("aria-label"))).toEqual(["Group", "Ungroup"])
    expect(buttons.every(button => button.querySelector("svg"))).toBe(true)
    expect(buttons.map(button => button.disabled)).toEqual([false, true])
    execute.mockClear().mockResolvedValue(true)
    buttons[0].click()
    toolbox.elementStyle = {...state, target: {...state.target!, spatialGrouping: {canGroup: false, canUngroup: true}}}
    await toolbox.updateComplete
    expect(buttons.map(button => button.disabled)).toEqual([true, false])
    buttons[1].click()
    expect(execute.mock.calls.map(([action]) => action)).toEqual(["group", "ungroup"].map(mode => ({type: "setSpatialGrouping", mode})))
  })

  it("places layout controls inside Style below the presets without a separate drawer", async () => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true)})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    toolbox.elementStyle = {...styleState("flex"), target: {...styleState("flex").target!, float: "far-left"}}
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Style"]')!
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Layout"]')).toBeNull()
    const controls = drawer.querySelector(".float-action-controls")!
    expect(controls.previousElementSibling?.matches("element-style-editor[show-presets]")).toBe(true)
    expect(controls.nextElementSibling?.getAttribute("slot")).toBe("more")
    expect(controls.querySelector(".float-button-group")!.previousElementSibling?.textContent).toContain("Placement")
    const actions: unknown[] = []
    toolbox.addEventListener("layout-action", (event: Event) => actions.push((event as CustomEvent).detail))
    vi.spyOn(editor, "execute").mockResolvedValue(true)
    controls.querySelector<HTMLButtonElement>('button[aria-label="No float, align center"]')!.click()
    const pin = controls.querySelector<HTMLInputElement>('.float-pin input')!
    expect(pin.checked).toBe(false)
    expect(pin.disabled).toBe(false)
    pin.click()
    expect(actions).toEqual([{type: "setFloat", side: "none", alignment: "center"}, {type: "setFloatSticky", enabled: true}])
    toolbox.elementStyle = {...toolbox.elementStyle, target: {...toolbox.elementStyle.target!, float: "none"}}
    await toolbox.updateComplete
    expect(controls.querySelector<HTMLInputElement>('.float-pin input')!.disabled).toBe(true)
    expect(controls.querySelector<HTMLInputElement>('.float-pin input')!.checked).toBe(false)
    for(const label of ["Move down", "Move up"]) {
      const button = controls.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
      expect(button.disabled).toBe(false)
      button.click()
    }
    expect(actions.slice(-2)).toEqual([{type: "moveFloat", direction: "down"}, {type: "moveFloat", direction: "up"}])
    toolbox.historyState = {...toolbox.historyState, preview: {checkpointId: "version", isCurrent: false, added: 0, removed: 0, modified: 0}}
    await toolbox.updateComplete
    for(const button of controls.querySelectorAll<HTMLButtonElement>(".float-move")) expect(button.disabled).toBe(true)
  })

  it.each(["none", "right"])("keeps class-authored left placement selected when the responsive float is %s", async float => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true)})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    toolbox.elementStyle = {
      ...styleState("flex"),
      target: {...styleState("flex").target!, float: "far-left"},
      inline: {},
      computed: {display: "flex", float},
    }
    await toolbox.updateComplete
    const buttons = Array.from(toolbox.shadowRoot!.querySelector('[role="group"][aria-label="Placement"]')!
      .querySelectorAll<HTMLButtonElement>("button[aria-pressed]"))
    expect(buttons.map(button => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false", "false"])
  })

  it.each(["none", "right"])("preserves the chosen placement through host style refresh when responsive CSS computes %s", async float => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {inserted: true, layout: layoutState("flex", true)})
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete
    const state: ElementStyleState = {
      ...styleState("flex"),
      target: {...styleState("flex").target!, float: "far-right"},
      computed: {display: "flex", float},
    }
    vi.spyOn(editor, "execute").mockImplementation(async action => {
      if(action.type === "getStyleState") return state
      if(action.type === "setFloat") {
        state.target!.float = action.side as "none" | "far-left" | "far-right"
        return true
      }
      return null
    })
    await (editor as any).refreshElementStyleState()
    await settle(editor)
    toolbox.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Float left"]')!.click()
    await Promise.resolve()
    await (editor as any).refreshElementStyleState()
    await settle(editor)
    const buttons = Array.from(toolbox.shadowRoot!.querySelector('[role="group"][aria-label="Placement"]')!
      .querySelectorAll<HTMLButtonElement>("button[aria-pressed]"))
    expect(buttons.map(button => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false", "false"])
  })

  it("offers layout choices in the Document drawer and reflects the current layout", async () => {
    const {editor} = await mountEditor()
    const toolbox = await settle(editor)
    toolbox.activeTool = "Edit"
    toolbox.documentSelected = true
    await toolbox.updateComplete

    toolbox.documentLayout = {mode: "document", canConvert: true, zoom: 100}
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Document"]')!
    expect(drawer).not.toBeNull()
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Layouts"]')).toBeNull()
    const choices = drawer.querySelector('[role="group"][aria-label="Layouts"]')!
    const buttons = Array.from(choices.querySelectorAll<HTMLButtonElement>("button[data-mode]"))
    expect(buttons.map(button => button.dataset.mode)).toEqual(["document", "canvas", "slides", "board"])
    expect(buttons.map(button => button.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"])
    expect(buttons.map(button => button.disabled)).toEqual([true, false, false, false])

    const changes: unknown[] = []
    toolbox.addEventListener("document-layout-change", (event: Event) => changes.push((event as CustomEvent).detail))
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(false)
    buttons[1].click()
    expect(changes).toEqual([{mode: "canvas"}])
    expect(execute).toHaveBeenCalledWith({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})
    await settle(editor)

    toolbox.documentLayout = {...toolbox.documentLayout, mode: "canvas"}
    await toolbox.updateComplete
    expect(buttons.map(button => button.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false"])
    expect(buttons.map(button => button.disabled)).toEqual([false, true, false, false])
  })

  it.each(["board", "slides"] as const)("offers layout switching for the selected %s document", async mode => {
    const {editor, editorWindow} = await mountEditor()
    sendSelection(editor, editorWindow, {
      path: [{path: [], name: mode === "board" ? "Board" : "Slides"}],
      nodeSelected: true,
      documentLayout: {mode, canConvert: true, zoom: 100},
    })
    const toolbox = await settle(editor)
    toolbox.selectTool("Edit")
    await toolbox.updateComplete

    expect(toolbox.documentSelected).toBe(true)
    const choices = toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Document"] [aria-label="Layouts"]')!
    expect(choices.querySelectorAll("button[data-mode]")).toHaveLength(4)
    expect(choices.querySelector(`[data-mode="${mode}"]`)!.getAttribute("aria-pressed")).toBe("true")
    const execute = vi.spyOn(editor, "execute").mockResolvedValue(false)
    choices.querySelector<HTMLButtonElement>('[data-mode="document"]')!.click()
    expect(execute).toHaveBeenCalledWith({type: "setDocumentLayout", mode: "document", expectedMode: mode})
    await settle(editor)
  })

  it.each(["canvas", "slides"] as const)("withholds float and former block controls in %s", async mode => {
    const {editor} = await mountEditor()
    const toolbox = await settle(editor)
    toolbox.activeTool = "Edit"
    toolbox.elementStyle = styleState("grid")
    toolbox.documentLayout = {...toolbox.documentLayout, mode}
    await toolbox.updateComplete
    const group = toolbox.shadowRoot!.querySelector('[role="group"][aria-label="Placement"]')!
    expect(group).not.toBeNull()
    expect(group.querySelector('[aria-label="Float left"]')).toBeNull()
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Block layout"]')).toBeNull()
  })
})
