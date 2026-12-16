// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it} from "vitest"
import * as Y from "yjs"
import {SharedDOMDoc} from "./domdoc"
import {propertyOptions} from "./property.test-utils"
import type {WidgetDataMode} from "./widget-data"

const modes = ["individual", "group", "all"] as const
const step = fc.record({
  action: fc.constantFrom("switch", "replace-widget", "replace-block", "oldest", "latest", "write", "remote"),
  mode: fc.constantFrom(...modes),
})
const authored = '{"answer":"default"}'
const block = (root: ParentNode) => root.querySelector("script")!
const data = (doc: Y.Doc) => doc.getMap<Y.Map<string>>("data").get("value")!
// The resolver promise and the connection's ready promise are separate gates.
const settle = () => new Promise<void>(resolve => queueMicrotask(resolve))

it("isolates pending widget scopes across replacement, out-of-order connections, edits and destruction", async () => {
  await fc.assert(fc.asyncProperty(fc.boolean(), fc.array(step, {minLength: 1, maxLength: 14}), async (delayReady, steps) => {
    const root = document.createElement("main")
    root.innerHTML = `<data-widget id="w"><script type="application/json" slot="data">${authored}</script></data-widget>`
    const docs = {individual: new Y.Doc(), group: new Y.Doc(), all: new Y.Doc()}
    const answers: Record<WidgetDataMode, string> = {individual: "mine", group: "team", all: "public"}
    for(const mode of modes) docs[mode].getMap("data").set("value", new Y.Map([["answer", answers[mode]]]))
    const requests: {mode: WidgetDataMode, connect: () => void, resolved: boolean, releases: number}[] = []
    const changes: string[] = [], pending: string[] = []
    root.addEventListener("datapending", () => pending.push(block(root).textContent!))
    root.addEventListener("datachange", event => changes.push((event as CustomEvent).detail.scopeId))
    const shared = new SharedDOMDoc(undefined, undefined, [], [], {
      root, supportsWidgetData: el => el.localName === "data-widget",
      widgetData: {resolve: ({mode}) => {
        const index = requests.length
        const ready = new Promise<void>(resolve => {
          requests.push({mode, releases: 0, resolved: false, connect() { this.resolved = true; resolve() }})
        })
        const connection = {doc: docs[mode], scopeId: String(index), destroy: () => requests[index].releases++}
        return delayReady ? {...connection, ready} : ready.then(() => connection)
      }},
    })
    let active: WidgetDataMode = "individual", generation = 0
    const check = (changed: boolean) => {
      expect(requests).toHaveLength(generation + 1)
      expect(requests[generation].mode).toBe(active)
      for(const [index, request] of requests.entries()) {
        expect(request.releases).toBe(Number(index !== generation && (delayReady || request.resolved)))
      }
      expect(changes.splice(0)).toEqual(changed ? [String(generation)] : [])
      expect(pending).toEqual(Array(generation + 1).fill(authored))
      for(const mode of modes) expect(data(docs[mode]).toJSON()).toEqual({answer: answers[mode]})
      const visible = requests[generation].resolved ? JSON.stringify({answer: answers[active]}) : authored
      expect(block(root).textContent).toBe(visible)
      expect(block(shared.yxmlToDomNode(shared.body)).textContent).toBe(authored)
      const clone = root.cloneNode(true) as HTMLElement
      shared.widgetData.writeDefaults(clone)
      expect(block(clone).textContent).toBe(authored)
      shared.widgetData.writeDefaults(clone, true)
      expect(block(clone).textContent).toBe(visible)
    }
    try {
      requests[0].connect()
      await settle()
      check(true)
      for(const [index, {action, mode}] of steps.entries()) {
        let changed = false
        if(action === "oldest" || action === "latest") {
          const waiting = requests.filter(r => !r.resolved)
          const next = waiting.at(action === "oldest" ? 0 : -1)
          changed = next === requests[generation]
          next?.connect()
        }
        else if(action === "remote") {
          changed = mode === active && requests[generation].resolved
          answers[mode] = "peer-" + index
          data(docs[mode]).set("answer", answers[mode])
        }
        else if(action === "write") {
          if(requests[generation].resolved) {
            changed = true
            answers[active] = "local-" + index
            block(root).textContent = JSON.stringify({answer: answers[active]})
            shared.syncFromDOM()
          }
        }
        else {
          const target = action === "replace-widget" ? root.firstElementChild! : block(root)
          if(action !== "switch") target.replaceWith(target.cloneNode(true))
          if(mode === "individual") root.firstElementChild!.removeAttribute("shared")
          else root.firstElementChild!.setAttribute("shared", mode === "all" ? "" : "group")
          if(action !== "switch" || mode !== active) generation++
          active = mode
          shared.syncFromDOM()
        }
        await settle()
        check(changed)
      }
    }
    finally {
      shared.destroy()
      for(const request of requests) if(!request.resolved) request.connect()
      await settle()
      for(const doc of Object.values(docs)) doc.destroy()
    }
    expect(changes).toEqual([])
    expect(block(root).textContent).toBe(authored)
    for(const request of requests) expect(request.releases).toBe(1)
  }), {...propertyOptions(40), examples: [
    [false, [{action: "replace-widget", mode: "all"}]],
    [true, [{action: "replace-block", mode: "group"}]],
  ]})
})
