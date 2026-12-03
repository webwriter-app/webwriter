// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {createHash} from "node:crypto"
import {parse} from "es-module-lexer"
import {appendSerializedAssets} from "./serialization"
import layoutRuntime from "virtual:layout-runtime-bundles"
import type {WebWriterPackage} from "./packages"
import {writeDistributionConfig} from "./distribution-dom"
import {emptyDistributionConfig} from "./distribution.js"

const setup = (permissions: ("edit" | "move" | "delete" | "duplicate" | "style" | "insert")[], add: string[] = [], items: {id: string; label: string; html: string}[] = [], body = "") => {
  const root = new DOMParser().parseFromString(`<html><head></head><body>${body}</body></html>`, "text/html")
  const target = root.createElement("div")
  target.id = "distribution-target"
  root.body.append(target)
  writeDistributionConfig(target, {...emptyDistributionConfig(), permissions, add, items})
  return root
}

const pkg = (members: {tagName: string; scriptUrl: string; styleUrl: string}[]) => ({
  scripts: members.map(member => member.scriptUrl),
  styles: members.map(member => member.styleUrl),
  members: members.map(member => ({kind: "widget", ...member})),
}) as unknown as WebWriterPackage

describe("distribution export", () => {
  it("omits the reader when permissions are empty, even with dormant templates", () => {
    const item = {id: "element:x-unused", label: "Unused", html: "<x-unused></x-unused>"}
    const root = setup([], [item.id], [item])
    appendSerializedAssets(root, [pkg([{tagName: "x-unused", scriptUrl: "/unused.js", styleUrl: "/unused.css"}])])
    expect(root.querySelector("#webwriter-distribution-reader")).toBeNull()
    expect(root.querySelector('[src="/unused.js"], [href="/unused.css"]')).toBeNull()
  })

  it("links a signed core and supplies the signed insert bundle only when permitted", () => {
    const root = setup(["insert"])
    appendSerializedAssets(root, [])
    appendSerializedAssets(root, [])
    const runtime = root.querySelector<HTMLScriptElement>("#webwriter-distribution-reader")!
    expect(root.querySelectorAll("#webwriter-distribution-reader")).toHaveLength(1)
    expect(runtime.type).toBe("module")
    expect(runtime.src).toMatch(/^https:\/\/cdn\.jsdelivr\.net\/npm\/@webwriter\/runtime@\d+\.\d+\.\d+\/dist\/distribution-reader\.js$/)
    expect(runtime.integrity).toBe(`sha384-${createHash("sha384").update(layoutRuntime.assets["distribution-reader"].source).digest("base64")}`)
    expect(runtime.crossOrigin).toBe("anonymous")
    expect(runtime.getAttribute("referrerpolicy")).toBe("no-referrer")
    expect(runtime.textContent).toBe("")
    expect(runtime.dataset.webwriterInsertSrc).toBe(runtime.src.replace("distribution-reader.js", "distribution-insert.js"))
    expect(runtime.dataset.webwriterInsertIntegrity).toMatch(/^sha384-/)
    expect(root.querySelector('script[src$="distribution-insert.js"]')).toBeNull()
    const edit = setup(["edit"])
    appendSerializedAssets(edit, [])
    const editRuntime = edit.querySelector<HTMLScriptElement>("#webwriter-distribution-reader")!
    expect(editRuntime.src).toBe(runtime.src)
    expect(editRuntime.hasAttribute("data-webwriter-insert-src")).toBe(false)
  })

  it.each([false, true])("embeds a self-contained offline reader with insert=%s", async insert => {
    const root = setup(insert ? ["edit", "insert"] : ["edit"])
    appendSerializedAssets(root, [], null, {inlineLayoutRuntime: true})
    const script = root.querySelector<HTMLScriptElement>("#webwriter-distribution-reader")!
    expect(script.hasAttribute("src")).toBe(false)
    expect(script.hasAttribute("data-webwriter-insert-src")).toBe(false)
    expect(script.textContent?.includes("var distributionReader=")).toBe(true)
    expect(script.textContent?.match(/var distributionAction=/g)?.length ?? 0).toBe(insert ? 1 : 0)
    expect((await parse(script.textContent!))[0]).toHaveLength(0)
  })

  it("includes resources for inserted and authored widgets, but omits unused template widget resources", () => {
    const chosen = {id: "element:x-chosen", label: "Chosen", html: "<x-chosen></x-chosen>"}
    const unused = {id: "element:x-unused", label: "Unused", html: "<x-unused></x-unused>"}
    const resources = pkg([
      {tagName: "x-chosen", scriptUrl: "/chosen.js", styleUrl: "/chosen.css"},
      {tagName: "x-unused", scriptUrl: "/unused.js", styleUrl: "/unused.css"},
      {tagName: "x-authored", scriptUrl: "/authored.js", styleUrl: "/authored.css"},
    ])
    const root = setup(["insert"], [chosen.id], [chosen], "<x-authored></x-authored>")
    const dormant = root.createElement("div")
    dormant.id = "dormant-target"
    root.body.append(dormant)
    writeDistributionConfig(dormant, {...emptyDistributionConfig(), add: [unused.id], items: [unused]})
    appendSerializedAssets(root, [resources])
    expect(root.querySelector('script[src="/chosen.js"]')).not.toBeNull()
    expect(root.querySelector('link[href="/chosen.css"]')).not.toBeNull()
    expect(root.querySelector('script[src="/authored.js"]')).not.toBeNull()
    expect(root.querySelector('link[href="/authored.css"]')).not.toBeNull()
    expect(root.querySelector('script[src="/unused.js"]')).toBeNull()
    expect(root.querySelector('link[href="/unused.css"]')).toBeNull()
  })

  it("keeps authored widget resources when insertion is disabled", () => {
    const dormant = {id: "element:x-unused", label: "Unused", html: "<x-unused></x-unused>"}
    const root = setup([], [dormant.id], [dormant], "<x-authored></x-authored>")
    appendSerializedAssets(root, [pkg([
      {tagName: "x-unused", scriptUrl: "/unused.js", styleUrl: "/unused.css"},
      {tagName: "x-authored", scriptUrl: "/authored.js", styleUrl: "/authored.css"},
    ])])
    expect(root.querySelector("#webwriter-distribution-reader")).toBeNull()
    expect(root.querySelector('script[src="/authored.js"]')).not.toBeNull()
    expect(root.querySelector('link[href="/authored.css"]')).not.toBeNull()
    expect(root.querySelector('script[src="/unused.js"]')).toBeNull()
    expect(root.querySelector('link[href="/unused.css"]')).toBeNull()
  })
  it("serializes widget editing declarations as data for the shared engine", () => {
    const root = setup(["edit"], [], [], '<x-authored></x-authored>')
    const resources = pkg([{tagName: "x-authored", scriptUrl: "/authored.js", styleUrl: "/authored.css"}])
    resources.members[0].editingConfig = {content: "p*", inline: false}
    appendSerializedAssets(root, [resources])
    const script = root.querySelector<HTMLScriptElement>("#webwriter-distribution-reader")!
    expect(JSON.parse(script.dataset.webwriterWidgets!)).toEqual([{tagName: "x-authored", editingConfig: {content: "p*", inline: false}}])
  })

  it.each([false, true])("uses one shared canvas viewer when reader editing is enabled (offline=%s)", inlineLayoutRuntime => {
    const root = setup(["move", "delete"])
    root.body.className = "ww-canvas"
    appendSerializedAssets(root, [], null, {inlineLayoutRuntime})
    const script = root.querySelector<HTMLScriptElement>("#webwriter-distribution-reader")!
    expect(script.textContent?.includes("function loadCanvasSnapdom()")).toBe(inlineLayoutRuntime)
    expect(script.hasAttribute("data-webwriter-snapshot-src")).toBe(!inlineLayoutRuntime)
    expect(Boolean(root.querySelector("#webwriter-canvas-fallback"))).toBe(!inlineLayoutRuntime)
    expect(root.querySelector("#webwriter-layout-print")).not.toBeNull()
    expect(root.querySelector("#webwriter-canvas-viewer")).toBeNull()
  })

})
