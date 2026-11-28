import {describe, expect, it} from "vitest"
import {editorFrameOrigin, editorHostOrigin, embedFromApp, embeddingHostOrigin} from "./frame-origins"

const locationAt = (hostname: string) => ({hostname, protocol: "http:", port: "1234",
  origin: `http://${hostname}:1234`}) as Location

describe("dedicated editor origin", () => {
  it("pairs distinct loopback hostnames on the same port", () => {
    expect(editorFrameOrigin(locationAt("127.0.0.1"))).toBe("http://localhost:1234")
    expect(editorHostOrigin(locationAt("localhost"))).toBe("http://127.0.0.1:1234")
  })

  it("requires an explicit origin outside loopback development", () => {
    expect(() => editorFrameOrigin(locationAt("app.example"))).toThrow("VITE_EDITOR_ORIGIN")
  })

  it("refuses to reverse the application and content roles on the application origin", () => {
    expect(() => editorHostOrigin(locationAt("127.0.0.1"))).toThrow("VITE_APP_ORIGIN")
  })

  it("prefers the origins the server sets at startup, so one build serves several environments", () => {
    globalThis.webwriterRuntimeConfig = {appOrigin: "https://app.example", editorOrigin: "https://frame.example"}
    try {
      expect(editorFrameOrigin(locationAt("app.example"))).toBe("https://frame.example")
      expect(editorHostOrigin(locationAt("frame.example"))).toBe("https://app.example")
      globalThis.webwriterRuntimeConfig = {appOrigin: "https://app.example/editor"}
      expect(() => editorHostOrigin(locationAt("frame.example"))).toThrow("without a path")
    }
    finally {
      delete globalThis.webwriterRuntimeConfig
    }
  })

  it("serves only the configured edumix as an embedding host, named by the frame's host parameter", () => {
    globalThis.webwriterRuntimeConfig = {edumixURL: "https://edumix.example/app"}
    const frame = (search: string) => ({...locationAt("frame.example"), href: `https://frame.example/frame-shell.html${search}`})
    try {
      expect(embeddingHostOrigin(frame("?kind=editor&host=https%3A%2F%2Fedumix.example"))).toBe("https://edumix.example")
      expect(editorHostOrigin(frame("?kind=editor&host=https%3A%2F%2Fedumix.example"))).toBe("https://edumix.example")
      expect(embeddingHostOrigin(frame("?kind=editor&host=https%3A%2F%2Fevil.example"))).toBeNull()
      expect(embeddingHostOrigin(frame("?kind=editor"))).toBeNull()
      expect(embeddingHostOrigin({href: "https://edumix.example/x?host=https%3A%2F%2Fedumix.example", origin: "https://edumix.example"})).toBeNull()
    }
    finally {
      delete globalThis.webwriterRuntimeConfig
    }
  })

  it("keeps embedded frames on WebWriter's editor origin, not the embedding page's", () => {
    // Loaded from either loopback name, the application is 127.0.0.1 and its frames are on localhost.
    embedFromApp("http://localhost:1234/embed/dom-editor.js")
    expect(editorFrameOrigin()).toBe("http://localhost:1234")
    embedFromApp("http://127.0.0.1:1234/embed/dom-editor.js")
    expect(editorFrameOrigin()).toBe("http://localhost:1234")
    globalThis.webwriterRuntimeConfig = {appOrigin: "https://app.example", editorOrigin: "https://frame.example"}
    try {
      embedFromApp("https://cdn.example/embed/dom-editor.js")
      expect(editorFrameOrigin()).toBe("https://frame.example")
    }
    finally {
      delete globalThis.webwriterRuntimeConfig
    }
  })
})
