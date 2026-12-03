// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"

const embedFromApp = vi.hoisted(() => vi.fn())
vi.mock("./frame-origins", () => ({embedFromApp}))
vi.mock("./components/dom-editor", () => ({DomEditor: class DomEditor {}}))

afterEach(() => {
  vi.resetModules()
  delete globalThis.webwriterRuntimeConfig
})

describe("embed-entry", () => {
  it("resolves to the editor once WebWriter's own origin is set for its frames", async () => {
    const {ready} = await import("./embed-entry")
    const DomEditor = await ready
    expect(DomEditor.name).toBe("DomEditor")
    expect(embedFromApp).toHaveBeenCalledOnce()
    const app = new URL(embedFromApp.mock.calls[0]![0])
    expect(app.pathname).toBe("/")
  })

  it("keeps settings the page already has", async () => {
    globalThis.webwriterRuntimeConfig = {editorOrigin: "https://frame.example"}
    const {ready} = await import("./embed-entry")
    await ready
    expect(globalThis.webwriterRuntimeConfig).toEqual({editorOrigin: "https://frame.example"})
  })
})
