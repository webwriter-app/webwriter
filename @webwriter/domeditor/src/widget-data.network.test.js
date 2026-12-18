// @vitest-environment happy-dom
import {mkdtemp, rm} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {afterEach, describe, expect, it, vi} from "vitest"
import WebSocket from "ws"

const cleanups = []
const markup = '<test-widget id="widget"><script type="application/json" slot="data">{"left":0,"right":0}</script></test-widget>'
const block = root => root.querySelector('script[slot="data"]')
const waitForDataChange = element => new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error("Timed out waiting for widget datachange")), 5000)
  element.addEventListener("datachange", () => { clearTimeout(timeout); resolve() }, {once: true})
  element.addEventListener("dataerror", event => { clearTimeout(timeout); reject(new Error(event.detail.message)) }, {once: true})
})
const waitForValue = async (element, expected) => {
  const end = Date.now() + 5000
  while(Date.now() < end) {
    if(JSON.stringify(JSON.parse(block(element).textContent)) === JSON.stringify(Object.fromEntries(Object.entries(expected).sort(([a], [b]) => a.localeCompare(b))))) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error(`Timed out waiting for ${JSON.stringify(expected)}; got ${block(element).textContent}`)
}

afterEach(async () => {
  for(const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

describe("networked widget data", () => {
  it("resolves and synchronizes scopes through the development server", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "domeditor-widget-data-"))
    vi.stubGlobal("WebSocket", WebSocket)
    const [{SharedDOMDoc, sharedDOMBody}, {createDevServer}] = await Promise.all([
      import("./domdoc"), import("../dev-server/server.mjs"),
    ])
    const server = await createDevServer({port: 0, vite: false, dataDirectory})
    const rooms = new WeakMap()
    server.websocketServer.on("connection", (socket, request) => rooms.set(socket, request.url))
    cleanups.push(async () => { await server.close(); await rm(dataDirectory, {recursive: true, force: true}) })
    const {url} = await server.listen()
    cleanups.push(() => vi.unstubAllGlobals())
    const serverURL = url.replace(/^http/, "ws")
    const makePeer = () => {
      const root = document.createElement("main")
      root.innerHTML = markup
      const doc = new SharedDOMDoc(serverURL, "lesson", [], ["◆"], {
        root,
        supportsWidgetData: element => element.localName === "test-widget",
      })
      cleanups.push(() => doc.destroy())
      return {root, doc, get widget() { return root.querySelector("test-widget") }, get block() { return block(root) }}
    }

    const first = makePeer()
    const firstInitial = waitForDataChange(first.root)
    await firstInitial
    const second = makePeer()
    const secondInitial = waitForDataChange(second.root)
    await secondInitial
    expect(first.block.textContent).toBe('{"left":0,"right":0}')
    expect(second.block.textContent).toBe('{"left":0,"right":0}')

    first.block.textContent = '{"left":1,"right":0}'
    first.doc.syncFromDOM()
    await waitForValue(second.root, {left: 1, right: 0})
    second.block.textContent = '{"left":1,"right":2}'
    second.doc.syncFromDOM()
    await waitForValue(first.root, {left: 1, right: 2})

    // A reconnect renews the server capability without publishing into another scope.
    for(const socket of server.websocketServer.clients) {
      if(rooms.get(socket)?.startsWith("/widget-data-")) socket.terminate()
    }
    await new Promise(resolve => setTimeout(resolve, 200))
    first.block.textContent = '{"left":3,"right":2}'
    first.doc.syncFromDOM()
    await waitForValue(second.root, {left: 3, right: 2})

    first.block.textContent = '{"left":91,"right":2,"private":"individual-only"}'
    first.doc.syncFromDOM()
    await waitForValue(second.root, {left: 91, right: 2, private: "individual-only"})
    expect(sharedDOMBody(first.doc.doc).toString()).not.toContain("individual-only")
    expect(sharedDOMBody(second.doc.doc).toString()).not.toContain("individual-only")

    first.widget.setAttribute("data-scope", "all")
    first.doc.widgetData.sync()
    await waitForValue(first.root, {left: 0, right: 0})
    expect(sharedDOMBody(first.doc.doc).toString()).not.toContain("individual-only")
    first.doc.syncFromDOM()
    await waitForValue(second.root, {left: 0, right: 0})
  }, 20000)
  it("shares a board, assigns seats and restores only the returning player's hand", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "domeditor-game-"))
    vi.stubGlobal("WebSocket", WebSocket)
    cleanups.push(() => vi.unstubAllGlobals())
    const [{SharedDOMDoc, sharedDOMBody}, {createDevServer}, {defaultGroupingRules}, {writeWidgetGrouping}] = await Promise.all([
      import("./domdoc"), import("../dev-server/server.mjs"), import("./widget-grouping.js"), import("./widget-grouping-dom"),
    ])
    let userId
    const server = await createDevServer({
      port: 0, vite: false, dataDirectory,
      resolveWidgetDataIdentity: () => ({userId}),
      resolveWidgetGroupingContext: () => ({
        participants: ["ada", "lin"].map(id => ({id, active: true, roles: [], cohorts: [], groups: [], groupings: []})),
        groups: [], groupings: [],
      }),
    })
    cleanups.push(async () => { await server.close(); await rm(dataDirectory, {recursive: true, force: true}) })
    const {url} = await server.listen()
    const joinGame = async name => {
      userId = name
      const root = document.createElement("main")
      root.innerHTML = `<test-widget id="game" data-scope="group">
        <script type="application/json" slot="data">{"turn":0}</script>
        <script type="application/json" slot="data" data-scope="individual">{"hand":[]}</script>
      </test-widget>`
      writeWidgetGrouping(root.firstElementChild, {...defaultGroupingRules("pair"), number: 2})
      const scopes = {}
      root.addEventListener("datachange", event => { scopes[event.target.getAttribute("data-scope") ?? event.detail.mode] = event.detail })
      const doc = new SharedDOMDoc(url.replace(/^http/, "ws"), "game-room", [], ["◆"], {
        root, supportsWidgetData: element => element.localName === "test-widget",
      })
      let left = false
      const leave = () => { if(!left) doc.destroy(); left = true }
      cleanups.push(leave)
      await vi.waitFor(() => expect(Object.keys(scopes).sort()).toEqual(["group", "individual"]), {timeout: 5000})
      expect(scopes.group.participantId).toBe(scopes.individual.participantId)
      expect(scopes.individual.members).toBeUndefined()
      return {root, doc, scopes, leave, get hand() { return root.querySelector("script[data-scope]") }}
    }
    const ada = await joinGame("ada")
    const lin = await joinGame("lin")
    expect(ada.scopes.group.members).toEqual(lin.scopes.group.members)
    expect(ada.scopes.group.members.slice().sort()).toEqual([ada.scopes.group.participantId, lin.scopes.group.participantId].sort())
    expect(ada.scopes.individual.scopeId).not.toBe(lin.scopes.individual.scopeId)
    ada.hand.textContent = '{"hand":["ace"]}'
    block(ada.root).textContent = '{"turn":1}'
    ada.doc.syncFromDOM()
    await waitForValue(lin.root, {turn: 1})
    expect(lin.hand.textContent).toBe('{"hand":[]}')
    expect(sharedDOMBody(ada.doc.doc).toString()).not.toContain("ace")
    ada.leave()
    const restored = await joinGame("ada")
    expect(restored.scopes.group).toEqual(ada.scopes.group)
    expect(restored.hand.textContent).toBe('{"hand":["ace"]}')
  }, 20000)

  it("uses authored grouping instructions over the document connection and isolates reconfiguration", async () => {
    const dataDirectory = await mkdtemp(join(tmpdir(), "domeditor-grouping-network-"))
    vi.stubGlobal("WebSocket", WebSocket)
    const [{SharedDOMDoc}, {createDevServer}, {defaultGroupingRules}, {writeWidgetGrouping}] = await Promise.all([
      import("./domdoc"), import("../dev-server/server.mjs"), import("./widget-grouping.js"), import("./widget-grouping-dom"),
    ])
    const server = await createDevServer({port: 0, vite: false, dataDirectory})
    cleanups.push(async () => { await server.close(); await rm(dataDirectory, {recursive: true, force: true}) })
    const {url} = await server.listen()
    cleanups.push(() => vi.unstubAllGlobals())
    const root = document.createElement("main")
    root.innerHTML = markup
    const widget = root.querySelector("test-widget")
    widget.setAttribute("data-scope", "group")
    const rules = defaultGroupingRules("network-group")
    writeWidgetGrouping(widget, rules)
    const initial = waitForDataChange(root)
    const doc = new SharedDOMDoc(url.replace(/^http/, "ws"), "group-document-room", [], ["◆"], {
      root, supportsWidgetData: element => element.localName === "test-widget",
      widgetData: {documentId: "group-document-id"},
    })
    cleanups.push(() => doc.destroy())
    await initial
    expect(widget.lastChild.nodeType).toBe(7)
    block(root).textContent = '{"left":7,"right":0}'
    doc.syncFromDOM()
    await waitForValue(root, {left: 7, right: 0})
    const changed = waitForDataChange(root)
    writeWidgetGrouping(widget, {...rules, seed: "new-membership"})
    doc.syncFromDOM()
    await changed
    await waitForValue(root, {left: 0, right: 0})
    const context = await fetch(`${url}/api/widget-grouping/context?document=group-document-id&widget=widget&room=group-document-room`)
    expect(context.status).toBe(200)
    expect((await context.json()).participants[0].id).toBe("local-development")
  }, 20000)

})
