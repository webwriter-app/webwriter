// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {DomEditor} from "./dom-editor"
import {DistributionControls} from "./distribution-controls"
import {emptyDistributionConfig, type DistributionConfig} from "../distribution.js"
import type {DistributionSelection} from "../features/distribution"
import {ribbonInsertionDragType} from "./insertion-menu"
import {packageCompatibleSnippets, packageMemberAction, type PackageMember, type WebWriterPackage} from "../packages"

const state = (): DistributionSelection => {
  const config = emptyDistributionConfig()
  return {path: null, identity: "element-document", local: config, effective: config}
}
const change = (config: DistributionConfig) => new CustomEvent("distribution-config-change", {
  detail: {target: "element-document", general: true, config},
})
const tick = async () => { await Promise.resolve(); await Promise.resolve() }

afterEach(() => { document.body.replaceChildren(); localStorage.clear(); vi.restoreAllMocks() })

describe("distribution updates", () => {
  it("publishes ribbon drag activity from dragstart until dragend", () => {
    const host = new DomEditor() as any
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, "element:p")
    host.handleRibbonDragStart(Object.assign(new Event("dragstart"), {dataTransfer: data}))
    expect(host.ribbonDrag).toEqual({[ribbonInsertionDragType]: "element:p"})
    host.handleRibbonDragEnd()
    expect(host.ribbonDrag).toBeNull()
  })

  const drop = (detail: Record<string, unknown>) => new CustomEvent("distribution-insert-drop", {
    detail: {target: "element-document", general: true, ...detail},
  })
  const dropHost = () => {
    const host = new DomEditor() as any
    host.settings = {...host.settings, userSnippets: []}
    host.distributionGeneral = host.projectDistributionState(state())
    const execute = vi.spyOn(host, "execute").mockImplementation(async (command: any) => {
      if(command.type === "setDistributionConfig") {
        host.distributionGeneral = host.projectDistributionState({...state(), local: command.config, effective: command.config})
        return true
      }
      return null
    })
    return {host, execute}
  }

  it.each(["element:p", "package-member:sample/widget", "user-snippet:quote"])("enables Add and adds the exact %s recipe without duplicates", async id => {
    const {host, execute} = dropHost()
    const item = {id, label: "Choice", html: "<p>template</p>"}
    host.distributionItems = [item]
    await host.handleDistributionInsertDrop(drop({action: id}))
    await host.handleDistributionInsertDrop(drop({action: id}))
    expect(execute).toHaveBeenCalledTimes(2)
    expect(host.distributionGeneral.local).toMatchObject({permissions: ["duplicate", "insert"], add: [id], items: [item]})
  })

  it("loads the same snippets with the target-aware toolbox and overlay catalogs", async () => {
    const {host, execute} = dropHost()
    host.settings = {...host.settings, userSnippets: [{id: "test", label: "Test", html: "<p>Example</p>"}]}
    const extra = [{id: "user-snippet:test", label: "Test", html: "<p>Example</p>"}]
    execute.mockResolvedValue(extra)
    await host.loadDistributionItems({targets: ["element-document"], general: true})
    expect(execute).toHaveBeenCalledWith({type: "getDistributionInsertionItems", targets: [{identity: "element-document", path: null}], extra})
    expect(host.distributionItems).toEqual(extra)
    await host.loadDistributionItems({targets: ["hovered"], general: false}, true)
    expect(execute).toHaveBeenLastCalledWith({type: "setDistributionInsertionExtras", identity: "hovered", extra})
  })

  it("resolves widget-specific icons before package icons in both pickers and omits artwork from drops", async () => {
    const {host, execute} = dropHost()
    const member = (name: string) => ({id: name, packageName: "sample", tagName: name,
      label: name, kind: "widget", insertable: true, iconUrl: name + ".svg"})
    host.installedPackages = [{name: "sample", iconUrl: "package.svg", members: [member("demo-one"), member("demo-two")],
      manifest: {exports: {"./widgets/demo-one.icon.svg": "./one.svg"}}}]
    const original = execute.getMockImplementation()! as (command: any) => Promise<any>
    execute.mockImplementation((command: any) => command.type === "getDistributionInsertionItems" ? Promise.resolve(command.extra) : original(command))
    await host.loadDistributionItems({targets: ["element-document"], general: true})
    expect(host.distributionItems.map((item: any) => item.iconUrl)).toEqual(["demo-one.svg", "package.svg"])
    await host.loadDistributionItems({targets: ["hovered"], general: false}, true)
    expect(execute).toHaveBeenLastCalledWith({type: "setDistributionInsertionExtras", identity: "hovered", extra: host.distributionItems})
    await host.handleDistributionInsertDrop(drop({action: "package-member:demo-one"}))
    expect(host.distributionGeneral.local.items).toEqual([
      {id: "package-member:demo-one", label: "demo-one", html: "<demo-one></demo-one>"},
    ])
  })

  it("replaces the exclusive wildcard when adding a specific item by drop", async () => {
    const {host} = dropHost()
    const item = {id: "element:p", label: "Paragraph", html: "<p></p>"}
    host.distributionGeneral.local = {...emptyDistributionConfig(), permissions: ["insert"], add: ["element:*"]}
    host.distributionItems = [item]
    await host.handleDistributionInsertDrop(drop({action: item.id}))
    expect(host.distributionGeneral.local).toMatchObject({add: [item.id], items: [item]})
  })

  it("can drop a builtin while the insertion catalog is still loading", async () => {
    const {host, execute} = dropHost()
    const item = {id: "element:p", label: "Paragraph", html: "<p></p>"}
    host.distributionPending = true
    const original = execute.getMockImplementation()! as (command: any) => Promise<any>
    execute.mockImplementation(async (command: any) => command.type === "getDistributionInsertionItems" ? [item] : original(command))
    await host.handleDistributionInsertDrop(drop({action: item.id}))
    expect(host.distributionGeneral.local.items).toEqual([item])
    expect(host.distributionGeneral.local.permissions).toEqual(["duplicate", "insert"])
  })

  it("creates a complete local policy from inherited settings when dropping onto selection permissions", async () => {
    const {host, execute} = dropHost()
    const inherited = {...state().local!, scope: "group", groupSize: 4, permissions: ["edit"]}
    host.distributionSelection = {...state(), identity: "element-child", path: [0], local: null, effective: inherited}
    const item = {id: "element:p", label: "Paragraph", html: "<p></p>"}
    host.distributionItems = [item]
    await host.handleDistributionInsertDrop(drop({target: "element-child", general: false, action: item.id}))
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setDistributionConfig", identity: "element-child", path: [0],
      config: expect.objectContaining({scope: "group", groupSize: 4, permissions: ["edit", "duplicate", "insert"], add: [item.id], items: [item]})}))
  })

  it("saves dragged editor content as a personal snippet and reuses it on another drop", async () => {
    const {host, execute} = dropHost()
    const snippet = {label: "Reusable section", html: "<section><!--keep--><demo-widget>value</demo-widget></section>"}
    const original = execute.getMockImplementation()! as (command: any) => Promise<any>
    execute.mockImplementation(async (command: any) => command.type === "getDraggedSnippet" ? snippet : original(command))
    await host.handleDistributionInsertDrop(drop({token: "trusted-drag"}))
    await host.handleDistributionInsertDrop(drop({token: "second-drag"}))
    expect(host.settings.userSnippets).toHaveLength(1)
    const saved = host.settings.userSnippets[0]
    expect(saved).toMatchObject(snippet)
    expect(host.distributionGeneral.local).toMatchObject({permissions: ["duplicate", "insert"], add: [`user-snippet:${saved.id}`],
      items: [{id: `user-snippet:${saved.id}`, ...snippet}]})
    expect(localStorage.length).toBeGreaterThan(0)
  })

  it("preserves intervening permission changes while resolving an editor drag", async () => {
    const {host, execute} = dropHost()
    let finish!: (value: unknown) => void
    const original = execute.getMockImplementation()! as (command: any) => Promise<any>
    execute.mockImplementation((command: any) => command.type === "getDraggedSnippet" ? new Promise(resolve => { finish = resolve }) : original(command))
    const pending = host.handleDistributionInsertDrop(drop({token: "token"}))
    host.distributionGeneral = host.projectDistributionState({...state(), local: {...state().local!, permissions: ["edit"]}})
    finish({html: "<p>content</p>", label: "Content"})
    await pending
    expect(host.distributionGeneral.local.permissions).toEqual(["edit", "duplicate", "insert"])
  })

  it("ignores a stale target and does not save a snippet when a policy write fails", async () => {
    const {host, execute} = dropHost()
    execute.mockImplementation(async (command: any) => command.type === "getDraggedSnippet" ? {html: "<p>content</p>", label: "Content"} : false)
    await host.handleDistributionInsertDrop(drop({target: "stale", token: "token"}))
    expect(execute).not.toHaveBeenCalled()
    await host.handleDistributionInsertDrop(drop({token: "token"}))
    expect(host.settings.userSnippets).toEqual([])
    expect(host.distributionGeneral.local.permissions).toEqual([])
  })

  it("abandons an asynchronous drop when the selection changes", async () => {
    const {host, execute} = dropHost()
    let finish!: (value: unknown) => void
    execute.mockImplementation(() => new Promise(resolve => { finish = resolve }))
    const pending = host.handleDistributionInsertDrop(drop({token: "token"}))
    host.distributionGeneral = {...state(), identity: "new-document"}
    finish({html: "<p>content</p>", label: "Content"})
    await pending
    expect(execute).toHaveBeenCalledTimes(1)
    expect(host.settings.userSnippets).toEqual([])
  })

  it.each([true, false])("rechecks a deferred hovered choice before writing (still open %s)", async open => {
    const {host, execute} = dropHost()
    const hovered = {...state(), identity: "hovered", path: [2]}
    const action = "package-member:example/activity"
    const original = execute.getMockImplementation()! as (command: any) => Promise<any>
    let reads = 0
    execute.mockImplementation((command: any) => command.type === "readDistributionPickerTarget"
      ? Promise.resolve(++reads === 1 || open ? hovered : null) : original(command))
    host.distributionItems = [{id: action, label: "Activity", html: "<p>Example</p>"}]
    await host.applyDistributionInsertion({general: false, target: hovered.identity, action}, true)
    expect(reads).toBe(2)
    const writes = execute.mock.calls.filter(([command]: any[]) => command.type === "setDistributionConfig")
    expect(writes).toHaveLength(open ? 1 : 0)
    if(open) expect(writes[0][0]).toMatchObject({identity: "hovered", path: [2]})
  })

  it("resolves a package drag to a specific member and saves its policy before installing", async () => {
    const {host, execute} = dropHost()
    const member = {id: "widget", label: "Widget", insertable: true, kind: "widget", tagName: "sample-widget", packageName: "sample"}
    const pkg = {name: "sample", members: [member]}
    host.packages = [pkg]
    const install = vi.spyOn(host, "setPackageInstalled").mockImplementation(async () => {
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({type: "setDistributionConfig"}))
      return pkg
    })
    await host.handleDistributionInsertDrop(drop({action: "package:sample"}))
    expect(host.distributionGeneral.local.permissions).toEqual(["duplicate", "insert"])
    expect(host.distributionGeneral.local.items[0].html).toBe("<sample-widget></sample-widget>")
    expect(install).toHaveBeenCalledWith(pkg, true)
  })

  it("loads a compatible snippet's dependencies before saving its resolved reader template", async () => {
    const {host, execute} = dropHost()
    const makePackage = (name: string, member?: Omit<PackageMember, "packageName" | "packageVersion">, optionalDependencies = {}): WebWriterPackage => ({
      name, version: "1.0.0", label: name, authors: [], keywords: [], links: {}, scripts: [], styles: [],
      members: member ? [{...member, packageName: name, packageVersion: "1.0.0"}] : [],
      manifest: {name, version: "1.0.0", optionalDependencies},
    })
    const wrapper = makePackage("@webwriter/tasks", {id: "task", kind: "widget", label: "Task", insertable: true,
      exportName: "./widgets/webwriter-task", tagName: "webwriter-task", editingConfig: {compatibleSnippets: {category: "Interact"}}})
    const dependency = makePackage("@webwriter/resources")
    const activity = makePackage("@webwriter/activity", {id: "activity", kind: "snippet", label: "Activity", insertable: true,
      exportName: "./snippets/activity.html", htmlUrl: "https://example.test/activity.html", editingConfig: {
        compatibleHosts: ["@webwriter/tasks/widgets/webwriter-task"], dependencies: [dependency.name],
      }}, {[wrapper.name]: "^1.0.0", [dependency.name]: "^1.0.0"})
    host.installedPackages = [wrapper, activity]
    const action = packageMemberAction(packageCompatibleSnippets(host.installedPackages)[0])
    vi.spyOn(host.packageRegistry, "getPackageForRange").mockResolvedValue(dependency)
    vi.spyOn(host.packageRegistry, "fetchSnippet").mockResolvedValue("<p>Activity</p>")
    vi.spyOn(host, "reloadEditor").mockImplementation(async packages => {
      expect(execute.mock.calls.map(([command]: any[]) => command.type)).toEqual(["captureDistributionTarget"])
      host.installedPackages = packages
      host.frameRevision++
    })
    const original = execute.getMockImplementation()! as (command: any) => Promise<any>
    execute.mockImplementation((command: any) => command.type === "readDistributionTarget" ? Promise.resolve({...state(), identity: "restored-document"})
      : original(command))
    await host.handleDistributionInsertDrop(drop({action}))
    expect(host.installedPackages).toEqual([wrapper, activity, dependency])
    expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({
      type: "setDistributionConfig", identity: "restored-document",
      config: expect.objectContaining({items: [{id: action, label: "Activity", html: "<webwriter-task><p>Activity</p></webwriter-task>"}]}),
    }))
  })

  it("routes changes and drops to a visible container without changing the exact selection", async () => {
    const {host, execute} = dropHost()
    const container = {...state(), path: [0], identity: "section"}
    const child = {...state(), path: [0, 0], identity: "paragraph"}
    host.distributionSelection = host.projectDistributionState(child)
    host.selectedElementTypes = [
      {distributions: [host.projectDistributionState(container)]}, {distributions: [host.distributionSelection]},
    ]
    execute.mockImplementation(async (command: any) => {
      const current = host.selectedElementTypes[0].distributions[0]
      host.projectDistributionState({...current, local: command.config, effective: command.config})
      return true
    })
    const config = {...container.local!, permissions: ["style"]}
    host.handleDistributionConfigChange(new CustomEvent("distribution-config-change", {detail: {target: "section", config}}))
    expect(host.selectedElementTypes[0].distributions[0].local).toEqual(config)
    await host.distributionWriteQueue
    expect(execute).toHaveBeenCalledWith({type: "setDistributionConfig", path: [0], identity: "section", config})
    const item = {id: "element:p", label: "Paragraph", html: "<p></p>"}
    host.distributionItems = [item]
    await host.handleDistributionInsertDrop(drop({general: false, target: "section", action: item.id}))
    expect(host.selectedElementTypes[0].distributions[0].local).toMatchObject({permissions: ["style", "duplicate", "insert"], items: [item]})
    expect(host.distributionSelection).toEqual(child)
    host.selectedElementTypes = []
    host.handleDistributionConfigChange(new CustomEvent("distribution-config-change", {detail: {target: "section", config}}))
    await host.distributionWriteQueue
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it("keeps permission buttons pressed and enabled while the frame saves", async () => {
    const host = new DomEditor() as any
    const initial = state()
    host.distributionGeneral = host.projectDistributionState(initial)
    let finish!: (value: boolean) => void
    vi.spyOn(host, "execute").mockImplementation(() => new Promise<boolean>(resolve => { finish = resolve }))
    const controls = new DistributionControls()
    controls.general = true; controls.state = initial
    document.body.append(controls)
    await controls.updateComplete
    const button = controls.shadowRoot!.querySelector<HTMLButtonElement>('[data-permission="edit"]')!
    controls.addEventListener("distribution-config-change", event => {
      host.handleDistributionConfigChange(event)
      controls.state = host.distributionGeneral
      controls.pending = host.distributionPending
    })
    button.click()
    await controls.updateComplete
    await tick()
    expect(controls.shadowRoot!.querySelector('[data-permission="edit"]')).toBe(button)
    expect(button.getAttribute("aria-pressed")).toBe("true")
    expect(button.disabled).toBe(false)
    expect(host.distributionPending).toBe(false)
    const committed = {...initial, local: host.distributionGeneral.local, effective: host.distributionGeneral.local}
    host.distributionGeneral = host.projectDistributionState(committed)
    finish(true)
    await host.distributionWriteQueue
    controls.state = host.distributionGeneral
    await controls.updateComplete
    expect(button.getAttribute("aria-pressed")).toBe("true")
    expect(button.disabled).toBe(false)
  })

  it("serializes rapid toggles and keeps newer choices through an older acknowledgement", async () => {
    const host = new DomEditor() as any
    const initial = state()
    host.distributionGeneral = host.projectDistributionState(initial)
    const pending: ((value: boolean) => void)[] = []
    const execute = vi.spyOn(host, "execute").mockImplementation(() => new Promise<boolean>(resolve => pending.push(resolve)))
    const edit = {...initial.local!, permissions: ["edit"] as DistributionConfig["permissions"]}
    const move = {...edit, permissions: ["edit", "move"] as DistributionConfig["permissions"]}
    host.handleDistributionConfigChange(change(edit))
    host.handleDistributionConfigChange(change(move))
    await tick()
    expect(execute).toHaveBeenCalledTimes(1)
    host.distributionGeneral = host.projectDistributionState({...initial, local: edit, effective: edit})
    expect(host.distributionGeneral.local.permissions).toEqual(["edit", "move"])
    pending[0](true)
    await tick()
    expect(execute).toHaveBeenCalledTimes(2)
    host.distributionGeneral = host.projectDistributionState({...initial, local: move, effective: move})
    pending[1](true)
    await host.distributionWriteQueue
    expect(host.distributionGeneral.local.permissions).toEqual(["edit", "move"])
  })

  it("restores the accepted configuration and reports a failed write", async () => {
    const host = new DomEditor() as any
    const initial = state()
    host.distributionGeneral = host.projectDistributionState(initial)
    vi.spyOn(host, "execute").mockRejectedValue(new Error("Disconnected"))
    host.handleDistributionConfigChange(change({...initial.local!, permissions: ["edit"]}))
    await host.distributionWriteQueue
    expect(host.distributionGeneral.local.permissions).toEqual([])
    expect(host.distributionGeneral.error).toBe("Disconnected")
    expect(host.distributionPending).toBe(false)
  })
})
