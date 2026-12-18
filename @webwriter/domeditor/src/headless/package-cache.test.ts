import {mkdtemp, rm} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {afterAll, beforeAll, describe, expect, it, vi} from "vitest"
import {HeadlessPackageCache, dependencyPlanKey, isCacheablePackageUrl} from "./package-cache"
import {createHeadlessServer} from "./server"
import {aiWidgetMarkupProblems} from "../ai-widget-checks"
import {widgetReferenceFromManifest, type AIWidgetElementReference} from "../ai-widget-reference"
import {WebWriterPackageRegistry, type WebWriterPackage} from "../packages"
import {installHappyDomWindow} from "./happy-dom-env"

describe("HeadlessPackageCache", () => {
  let dom: ReturnType<typeof installHappyDomWindow>
  beforeAll(() => {
    // The editor modules register their custom elements in this window at import time.
    dom = installHappyDomWindow()
  })
  afterAll(() => dom?.close())

  it("uses the supplied catalog layout for new headless documents and preserves its semantic layout", async () => {
    const {HeadlessDocumentSession} = await import("./document-session")
    const pkg: WebWriterPackage = {
      name: "@webwriter/pages", version: "1.0.0", label: "Layout", authors: [], keywords: [], links: {}, scripts: [], styles: [],
      members: [
        {id: "plane", packageName: "@webwriter/pages", packageVersion: "1.0.0", exportName: "./widgets/webwriter-canvas.js",
          tagName: "webwriter-canvas", kind: "widget", label: "Plane", insertable: false, editingConfig: {
            content: "flow*", layout: {viewport: "infinite"},
          }},
        {id: "starter", packageName: "@webwriter/pages", packageVersion: "1.0.0", exportName: "./snippets/starter.html",
          kind: "snippet", label: "Starter", insertable: true, editingConfig: {layout: {host: "webwriter-canvas"}}},
      ],
    }
    const registry = new WebWriterPackageRegistry()
    vi.spyOn(registry, "fetchSnippet").mockResolvedValue('<webwriter-canvas data-paper="graph"><p>Package starter</p></webwriter-canvas>')
    const session = await HeadlessDocumentSession.open({layout: "canvas", catalog: [pkg], registry,
      resolveDependencies: async () => ({entries: [], map: {imports: {}}}) as never,
    })
    try {
      expect(document.body.firstElementChild?.localName).toBe("webwriter-canvas")
      expect(document.body.firstElementChild?.getAttribute("data-paper")).toBe("graph")
      expect(document.body.firstElementChild?.textContent).toBe("Package starter")
      expect(document.body.classList.contains("ww-canvas")).toBe(false)
      expect(session.editor.features.state.actions.readAIDocument({type: "readAIDocument"})).toMatchObject({layout: "canvas"})
      const saved = await session.serialize()
      expect(saved.layout).toBe("canvas")
      expect(saved.packages).toEqual([{name: pkg.name, version: pkg.version}])
      expect(new DOMParser().parseFromString(saved.html, "text/html").querySelector("webwriter-canvas[role=document]")).not.toBeNull()
    }
    finally {
      session.dispose()
    }
  }, 30_000)

  it("checks accumulated set_attributes against the complete headless widget host", async () => {
    const {HeadlessDocumentSession} = await import("./document-session")
    const pkg: WebWriterPackage = {
      name: "@webwriter/host", version: "1.0.0", label: "Host", authors: [], keywords: [], links: {}, scripts: [], styles: [],
      manifest: {name: "@webwriter/host", version: "1.0.0", customElements: "custom-elements.json"},
      members: [{id: "@webwriter/host@1.0.0:./widget.js", packageName: "@webwriter/host", packageVersion: "1.0.0",
        exportName: "ww-host", kind: "widget", label: "Host", insertable: true, tagName: "ww-host"}],
    }
    const registry = new WebWriterPackageRegistry()
    vi.spyOn(registry, "readCustomElementsManifest").mockResolvedValue({modules: [{kind: "javascript-module", path: "widget.js",
      declarations: [{kind: "class", name: "WWHost", attributes: [{name: "solution", type: {text: "string[]"}}]}],
      exports: [{kind: "custom-element-definition", name: "ww-host", declaration: {name: "WWHost"}}]}]})
    const session = await HeadlessDocumentSession.open({
      html: `<ww-host solution="[]"><script type="application/json" slot="data">{"items":[]}</script><p>${"x".repeat(12_500)}</p></ww-host>`,
      packages: [pkg], registry,
      resolveDependencies: async() => ({entries: [], map: {imports: {}}}) as never,
    })
    try {
      const {elements} = session.editor.features.state.actions.inspectAIElements({type: "inspectAIElements", selector: "ww-host"})
      const {elements: secondRead} = session.editor.features.state.actions.inspectAIElements({type: "inspectAIElements", selector: "ww-host"})
      const target = elements[0].target
      const secondTarget = secondRead[0].target
      const configured = session.editor.features.state.actions.readAIWidgetAttributeEdits({type: "readAIWidgetAttributeEdits", operations: [
        {type: "set_attributes", target, attributes: {solution: '["a"]'}},
        {type: "set_attributes", target: secondTarget, attributes: {solution: "not-json"}},
      ]})
      expect(configured.widgets).toHaveLength(1)
      expect(configured.widgets[0].length).toBeGreaterThan(12_000)
      await expect((session as any).proposalWidgetProblems([
        {type: "set_attributes", target, attributes: {solution: '["a"]'}},
        {type: "set_attributes", target: secondTarget, attributes: {solution: "not-json"}},
      ])).resolves.toContain("<ww-host solution>: the value must be JSON of type string[].")

      const bodyTarget = session.editor.features.state.actions.readAIDocument({type: "readAIDocument"}).target
      await expect((session as any).proposalWidgetProblems([
        {type: "set_attributes", target: bodyTarget, attributes: {solution: "not-json"}},
      ])).resolves.toEqual([])
    }
    finally {
      session.dispose()
    }
  }, 30_000)

  it("deduplicates public npm/jsdelivr GETs and persists dependency plans across restarts", async() => {
    const dir = await mkdtemp(join(tmpdir(), "ww-headless-cache-"))
    try {
      let fetchCalls = 0
      const mockFetch: typeof fetch = async() => {
        fetchCalls++
        return new Response(JSON.stringify({ok: true}), {
          status: 200,
          headers: {"content-type": "application/json"},
        })
      }
      let linkCalls = 0
      const fakePkg = {
        name: "@webwriter/tasks",
        version: "3.2.0",
        label: "Tasks",
        authors: [],
        keywords: [],
        links: {},
        members: [],
        scripts: ["https://cdn.jsdelivr.net/npm/@webwriter/tasks@3.2.0/widgets/webwriter-choice.js"],
        styles: [],
      }
      const cache1 = new HeadlessPackageCache({
        cacheDir: dir,
        fetcher: mockFetch,
        resolveDependenciesFn: async pkgs => {
          linkCalls++
          return {
            entries: pkgs.flatMap(p => p.scripts),
            map: {imports: {lit: "https://cdn.jsdelivr.net/npm/lit@3.3.2/index.js"}},
          }
        },
      })

      expect(isCacheablePackageUrl("https://cdn.jsdelivr.net/npm/@webwriter/tasks@3.2.0/package.json")).toBe(true)
      expect(isCacheablePackageUrl("http://127.0.0.1:8080/secret")).toBe(false)
      expect(dependencyPlanKey([fakePkg], "https://cdn.jsdelivr.net/npm/"))
        .toBe("https://cdn.jsdelivr.net/npm/|@webwriter/tasks@3.2.0")

      const [r1, r2] = await Promise.all([
        cache1.httpGet("https://cdn.jsdelivr.net/npm/@webwriter/tasks@3.2.0/package.json"),
        cache1.httpGet("https://cdn.jsdelivr.net/npm/@webwriter/tasks@3.2.0/package.json"),
      ])
      expect(r1?.body).toBe(`{"ok":true}`)
      expect(r2?.body).toBe(`{"ok":true}`)
      expect(fetchCalls).toBe(1)

      const p1 = await cache1.resolveDependencies([fakePkg], "https://cdn.jsdelivr.net/npm/")
      const p2 = await cache1.resolveDependencies([fakePkg], "https://cdn.jsdelivr.net/npm/")
      expect(p1.map?.imports?.lit).toBe("https://cdn.jsdelivr.net/npm/lit@3.3.2/index.js")
      expect(p2.map?.imports?.lit).toBe("https://cdn.jsdelivr.net/npm/lit@3.3.2/index.js")
      expect(linkCalls).toBe(1)
      await cache1.flush()

      const cache2 = new HeadlessPackageCache({
        cacheDir: dir,
        fetcher: async() => {
          throw new Error("should not hit network when cache is warm on disk")
        },
        resolveDependenciesFn: async() => {
          throw new Error("should not re-link dependency plan when cache is warm on disk")
        },
      })
      const persistedHttp = await cache2.httpGet("https://cdn.jsdelivr.net/npm/@webwriter/tasks@3.2.0/package.json")
      const persistedPlan = await cache2.resolveDependencies([fakePkg], "https://cdn.jsdelivr.net/npm/")
      expect(persistedHttp?.ok).toBe(true)
      expect(persistedPlan.map?.imports?.lit).toBe("https://cdn.jsdelivr.net/npm/lit@3.3.2/index.js")
      expect(cache2.stats().cachedPlans).toBe(1)
      expect(cache2.stats().cachedHttp).toBe(1)
    }
    finally {
      await rm(dir, {recursive: true, force: true})
    }
  })

  it("exposes cache stats on GET /health", async() => {
    const cache = new HeadlessPackageCache()
    const instance = createHeadlessServer({port: 0, host: "127.0.0.1", packageCache: cache})
    const addr = await instance.listen()
    try {
      const res = await fetch(`${addr.url}/health`)
      expect(res.status).toBe(200)
      const body = await res.json() as Record<string, unknown>
      expect(body.ok).toBe(true)
      expect(body.cache_warm).toBe(false)
      expect(body.cached_plans).toBe(0)
      expect(Array.isArray(body.warmed_packages)).toBe(true)
    }
    finally {
      await instance.close()
    }
  })

  it("allows plain string values when attribute type is string | string[]", async() => {
    const template = document.createElement("template")
    template.innerHTML = `<webwriter-text solution="Lichtenergie treibt die Reaktion an."><p slot="prompt">Erkläre.</p></webwriter-text>`
    const elements = new Map<string, AIWidgetElementReference>([
      ["webwriter-text", {
        tag: "webwriter-text", description: "Free-text question",
        attributes: [{name: "solution", type: "string | string[]", description: "Accepted answers"}],
        slots: [{name: "prompt", description: "Question text"}],
        signals: [],
      }],
    ])
    const problems = await aiWidgetMarkupProblems([template.content], elements, new Set(["webwriter-text"]))
    expect(problems).toEqual([])
  })

  it("inherits attribute mappings across subclasses sharing a CEM superclass", async() => {
    const manifest = {
      modules: [
        {
          path: "src/widgets/webwriter-choice.ts",
          exports: [{kind: "custom-element-definition", name: "webwriter-choice", declaration: {name: "WebwriterChoice"}}],
          declarations: [{
            kind: "class",
            name: "WebwriterChoice",
            superclass: {name: "WebwriterTask", module: "/src/components/webwriter-task"},
            attributes: [{name: "grading-method", fieldName: "gradingMethod", type: {text: "string"}}],
            members: [{kind: "field", name: "gradingMethod", attribute: "grading-method", type: {text: "string"}}],
          }],
        },
        {
          path: "src/widgets/webwriter-text.ts",
          exports: [{kind: "custom-element-definition", name: "webwriter-text", declaration: {name: "WebwriterText"}}],
          declarations: [{
            kind: "class",
            name: "WebwriterText",
            superclass: {name: "WebwriterTask", module: "/src/components/webwriter-task"},
            attributes: [{name: "rows", fieldName: "rows", type: {text: "number"}}],
            members: [
              {kind: "field", name: "rows", attribute: "rows", type: {text: "number"}},
              {kind: "field", name: "gradingMethod", type: {text: "string"}, description: "How answers are scored."},
            ],
          }],
        },
      ],
    }
    const refs = widgetReferenceFromManifest(manifest, ["webwriter-text"])
    expect(refs).toHaveLength(1)
    expect(refs[0].attributes.some(a => a.name === "grading-method")).toBe(true)

    const template = document.createElement("template")
    template.innerHTML = `<webwriter-text grading-method="completion"><p slot="prompt">Erkläre.</p></webwriter-text>`
    const elements = new Map(refs.map(ref => [ref.tag, ref]))
    const problems = await aiWidgetMarkupProblems([template.content], elements, new Set(["webwriter-text"]))
    expect(problems).toEqual([])
  })
})
