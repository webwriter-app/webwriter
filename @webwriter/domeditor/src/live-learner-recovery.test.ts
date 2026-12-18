// @vitest-environment happy-dom
import {IDBFactory, IDBKeyRange} from "fake-indexeddb"
import {afterEach, beforeEach, expect, it, vi} from "vitest"
import {learnerReturn, type LearnerWork} from "./live-learner-recovery"
import {connectLiveLearner} from "./live-learner"
import {LiveSession} from "./live-session"

vi.mock("./frame-origins", () => ({editorHostOrigin: () => "https://app.test"}))

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory())
  vi.stubGlobal("IDBKeyRange", IDBKeyRange)
})
afterEach(() => {
  sessionStorage.clear()
  document.body.shadowRoot?.replaceChildren()
  document.head.replaceChildren()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const fresh = () => ({id: crypto.randomUUID(), name: "Ada", color: "#abc"})
const join = (token: string | null = null) => learnerReturn("room", "host", token, fresh)
const work = (value: string): LearnerWork => ({
  controls: [{path: [0], tag: "input", id: "", name: "", type: "text", value}], widgets: [], top: 0,
})

it("reopens a private return link after the tab closes, without sharing identity or work with fresh invitations", async () => {
  const first = await join()
  const send = vi.fn()
  await first.recovery.save("a", work("private answer"), send)
  const encrypted = send.mock.calls[0][0]
  expect(encrypted).not.toContain("private answer")
  sessionStorage.clear()
  const again = await join(first.token)
  expect(again.learner).toEqual(first.learner)
  const publicKey = (keys: CryptoKeyPair) => crypto.subtle.exportKey("raw", keys.publicKey)
  expect(await publicKey(again.learnerKeys)).toEqual(await publicKey(first.learnerKeys))
  expect(await again.recovery.read("a")).toMatchObject(work("private answer"))
  expect(await again.recovery.read("b", encrypted)).toBeUndefined()
  const stranger = await join()
  expect(stranger.learner.id).not.toBe(first.learner.id)
  expect(await stranger.recovery.read("a", encrypted)).toBeUndefined()
  const otherHost = await learnerReturn("room", "another host", first.token, fresh)
  expect(otherHost.token).not.toBe(first.token)
  await again.recovery.end()
  expect((await join(first.token)).token).not.toBe(first.token)
})

it("prefers newer local work, or a more recent room copy when browser storage was offline", async () => {
  const first = await join()
  const send = vi.fn()
  await first.recovery.save("a", work("one"), send)
  await first.recovery.save("a", work("two"), send)
  const storage = globalThis.indexedDB
  vi.stubGlobal("indexedDB", undefined)
  await first.recovery.save("a", work("three"), send)
  vi.stubGlobal("indexedDB", storage)
  const again = await join(first.token)
  expect(await again.recovery.read("a", send.mock.calls[0][0])).toMatchObject(work("two"))
  expect(await again.recovery.read("a", send.mock.calls[2][0])).toMatchObject(work("three"))
  expect(await again.recovery.read("a", "invalid")).toMatchObject(work("three"))
  expect(await again.recovery.read("a")).toMatchObject(work("three"))
})

it("coalesces rapid changes per item and saves locally when the room cannot receive updates", async () => {
  const {recovery} = await join()
  const send = vi.fn(() => { throw new Error("offline") })
  await Promise.all([
    recovery.save("a", work("one"), send),
    recovery.save("b", work("separate"), send),
    recovery.save("a", work("two"), send),
  ])
  expect(send).toHaveBeenCalledTimes(2)
  expect(await recovery.read("a")).toMatchObject(work("two"))
  expect(await recovery.read("b")).toMatchObject(work("separate"))
})

it("restores from the live room alone when IndexedDB is unavailable and expires abandoned identities", async () => {
  vi.stubGlobal("indexedDB", undefined)
  const first = await join()
  const send = vi.fn()
  await first.recovery.save("a", work("help"), send)
  const again = await join(first.token)
  expect(again.learner).toEqual(first.learner)
  expect(await again.recovery.read("a")).toBeUndefined()
  expect(await again.recovery.read("a", send.mock.calls[0][0])).toMatchObject(work("help"))
  const future = Date.now() + 25 * 60 * 60 * 1000
  vi.spyOn(Date, "now").mockReturnValue(future)
  expect((await join(first.token)).learner).not.toEqual(first.learner)
})

it("restores native controls and widget state without copying passwords, stale keys or unrelated markup", async () => {
  const baseHTML = '<input id="name"><input type="password"><input type="checkbox"><textarea></textarea>' +
    '<select multiple><option>One</option><option>Two</option></select><x-answer result="0"></x-answer><p>Instructions</p>'
  const host = new LiveSession({id: "room", role: "host", documentKey: "a", baseHTML})
  let returning = await join()
  const mount = () => connectLiveLearner(new LiveSession({id: host.id, role: "learner", learner: returning.learner}),
    document, {recovery: returning.recovery})
  let leave = mount()
  try {
    await vi.waitFor(() => expect(document.querySelector("x-answer")).not.toBeNull())
    const inputs = document.querySelectorAll("input")
    inputs[0].value = "My name"
    inputs[1].value = "private"
    inputs[2].checked = true
    document.querySelector("textarea")!.value = "Text"
    document.querySelector("select")!.options[1].selected = true
    document.querySelector("x-answer")!.setAttribute("result", "2")
    document.querySelector("p")!.textContent = "Different instructions"
    inputs[0].dispatchEvent(new Event("input", {bubbles: true}))
    await vi.waitFor(async () => expect((await returning.recovery.read("a"))?.widgets[0]?.html).toContain('result="2"'))
    leave()
    const saved = (await returning.recovery.read("a"))!
    saved.widgets[0].html = '<x-answer result="2"><script type="application/json" slot="solution">"stale solution"</script></x-answer>'
    await returning.recovery.save("a", saved, vi.fn())
    sessionStorage.clear()
    document.body.replaceChildren()
    returning = await join(returning.token)
    leave = mount()
    await vi.waitFor(() => expect(document.querySelector("input")?.value).toBe("My name"))
    expect(document.querySelectorAll("input")[1].value).toBe("")
    expect(document.querySelectorAll("input")[2].checked).toBe(true)
    expect(document.querySelector("textarea")!.value).toBe("Text")
    expect(document.querySelector("select")!.options[1].selected).toBe(true)
    expect(document.querySelector("x-answer")!.getAttribute("result")).toBe("2")
    expect(document.querySelector('x-answer [slot="solution"]')).toBeNull()
    await vi.waitFor(async () => expect((await returning.recovery.read("a"))?.widgets[0]?.html).toBe('<x-answer result="2"></x-answer>'))
    expect(document.querySelector("p")!.textContent).toBe("Instructions")
    host.switchDocument({key: "b", baseHTML})
    await vi.waitFor(() => expect(document.querySelector("input")?.value).toBe(""))
    expect(document.querySelector("x-answer")!.getAttribute("result")).toBe("0")
    host.stop()
    await vi.waitFor(async () => expect((await join(returning.token)).token).not.toEqual(returning.token))
  }
  finally { leave(); host.destroy() }
})
