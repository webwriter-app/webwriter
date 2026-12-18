// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import {
  JSDELIVR_PACKAGE_FILES_ENDPOINT,
  NPM_SEARCH_ENDPOINT,
  PACKAGE_DOCUMENTATION_MAX_BYTES,
  PACKAGE_DOCUMENTATION_MAX_CHARS,
  PACKAGE_DOCUMENTATION_MAX_LINES,
  WebWriterPackageRegistry,
  customElementsManifestPath,
  defaultPackageExportSource,
  describePackageExport,
  isPackageLayout,
  localizeSnippet,
  mergeEditingConfig,
  packageCategoryLabel,
  packageCdnUrl,
  packageCompatibleSnippets,
  packageContents,
  packageInsertionItems,
  packageDisplayText,
  packageMemberAction,
  packageSnippetDependencies,
  packageWidgetSchemaDefinitions,
  packageDocumentationExcerpt,
  refreshPackageLabels,
  sanitizePackageSnippet,
  webWriterPackageExportName,
  withPackageExportSource,
  type WebWriterPackage,
  type WebWriterPackageManifest,
} from "./packages"

describe("snippet package contracts", () => {
  function makePackage(name: string, editingConfig: NonNullable<WebWriterPackageManifest["editingConfig"]>,
    optionalDependencies: Record<string, string> = {}, version = "1.0.0"): WebWriterPackage {
    const exports = Object.fromEntries(Object.keys(editingConfig).map(key => {
      const path = key + (key.startsWith("./widgets/") ? ".js" : ".html")
      return [path, path]
    }))
    const manifest = {name, version, optionalDependencies, exports}
    const {members} = packageContents(manifest, editingConfig, path => `https://example.com/${name}/${path}`, undefined, "en")
    return {name, version, label: name, manifest, authors: [], keywords: [], links: {}, scripts: [], styles: [],
      members: members.map(({member}) => member)}
  }

  it("resolves only the selected snippet's optional dependencies after merging its config", () => {
    const key = "./snippets/lesson"
    const pkg = makePackage("@webwriter/lesson", mergeEditingConfig({
      [key]: {dependencies: ["@webwriter/scale", "@webwriter/scale"]},
      "./snippets/cleared.html": {dependencies: ["@webwriter/chart"]},
      "./snippets/invalid": {dependencies: ["@webwriter/undeclared"]},
    }, {"./snippets/cleared": {dependencies: []}}), {"@webwriter/scale": "^2.1.0", "@webwriter/chart": "~1.4.0"})
    const [lesson, cleared, invalid] = pkg.members
    expect(packageSnippetDependencies(pkg, lesson)).toEqual([{name: "@webwriter/scale", range: "^2.1.0"}])
    expect(packageSnippetDependencies(pkg, cleared)).toEqual([])
    expect(() => packageSnippetDependencies(pkg, invalid)).toThrow("@webwriter/undeclared")
    expect(packageInsertionItems([pkg]).map(item => item.packageAction)).toEqual([
      packageMemberAction(lesson), undefined, packageMemberAction(invalid),
    ])
  })

  it("lists each compatible widget and snippet once through direct or transitive versioned matches", () => {
    const task = makePackage("@webwriter/tasks", {"./widgets/webwriter-task": {compatibleSnippets: {category: "Interact"}}})
    const quiz = makePackage("@webwriter/quiz", {"./widgets/webwriter-quiz": {
      compatibleSnippets: {category: "Quiz"},
      equivalentTo: ["@webwriter/tasks/widgets/webwriter-task"],
    }}, {[task.name]: "^1.0.0"})
    const practice = makePackage("@webwriter/practice", {"./widgets/webwriter-practice": {
      compatibleSnippets: {}, equivalentTo: ["@webwriter/quiz/widgets/webwriter-quiz"],
    }}, {[quiz.name]: "^1.0.0"})
    const newer = makePackage("@webwriter/newer", {"./widgets/webwriter-newer": {
      compatibleSnippets: {}, equivalentTo: ["@webwriter/tasks/widgets/webwriter-task"],
    }}, {[task.name]: "^2.0.0"})
    const activities = makePackage("@webwriter/activities", {
      "./widgets/webwriter-scale": {compatibleHosts: ["@webwriter/tasks/widgets/webwriter-task"]},
      "./snippets/graph": {compatibleHosts: ["@webwriter/tasks/widgets/webwriter-task", "@webwriter/quiz/widgets/webwriter-quiz"]},
      "./snippets/hidden": {compatibleHosts: ["@webwriter/tasks/widgets/webwriter-task"], uninsertable: true},
      "./snippets/unrelated": {},
    }, {[task.name]: "^1.0.0", [quiz.name]: "^1.0.0"})

    const choices = packageCompatibleSnippets([task, quiz, practice, newer, activities])
    for(const host of [task, quiz, practice]) {
      expect(choices.filter(choice => choice.packageName === host.name).map(choice => choice.source.id)).toEqual([
        activities.members[0].id, activities.members[1].id,
      ])
    }
    expect(choices.filter(choice => choice.packageName === newer.name)).toEqual([])
    expect(packageInsertionItems([task, activities]).filter(item => item.packageAction)).toEqual([
      expect.objectContaining({name: "Scale", category: "Interact", packageName: task.name}),
      expect.objectContaining({category: "Interact", packageName: task.name}),
    ])
    expect(packageCompatibleSnippets([quiz, practice, newer, activities])).toHaveLength(4)
  })

  it("keeps localized categories on package insertion items and resolves them with the label fallbacks", () => {
    const category = {_: "Practice", de: "Übung", "de-CH": "Üben", fr: " "}
    const pkg = makePackage("@webwriter/tasks", {"./snippets/task": {category}})
    expect(packageInsertionItems([pkg])[0].category).toEqual(category)
    expect(packageCategoryLabel(category, "de-CH")).toBe("Üben")
    expect(packageCategoryLabel(category, "de-AT")).toBe("Übung")
    expect(packageCategoryLabel(category, "it")).toBe("Practice")
    expect(packageCategoryLabel(category, "fr")).toBeUndefined()
    expect(packageCategoryLabel("  Explore  ", "de")).toBe("Explore")
  })
})

describe("WebWriterPackageRegistry", () => {
  it("loads the highest published version in a snippet's declared range", async () => {
    const name = "@webwriter/scale"
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if(String(input).startsWith("https://registry.npmjs.org/")) {
        return Response.json({versions: {"2.1.0": {}, "2.5.1": {}, "2.6.0-beta.1": {}, "3.0.0": {}}})
      }
      expect(String(input)).toBe(packageCdnUrl(name, "2.5.1", "package.json"))
      return Response.json({name, version: "2.5.1"})
    })
    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch)
    await expect(registry.getPackageForRange(name, "^2.1.0")).resolves.toMatchObject({name, version: "2.5.1"})
    await expect(registry.getPackageForRange(name, "^4.0.0")).rejects.toThrow("matches ^4.0.0")
  })

  it("reads a package's custom elements manifest from its declared path through the cache", async () => {
    expect(customElementsManifestPath({customElements: "./docs/elements.json", exports: {"./custom-elements.json": "./custom-elements.json"}})).toBe("docs/elements.json")
    expect(customElementsManifestPath({exports: {"./custom-elements.json": {default: "./custom-elements.json"}}})).toBe("custom-elements.json")
    expect(customElementsManifestPath({exports: {}})).toBeUndefined()
    let status = 503
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(packageCdnUrl("@webwriter/quiz", "1.0.0", "custom-elements.json"))
      // Manifests are larger than documentation: this one exceeds the README limit.
      return status === 200 ? Response.json({schemaVersion: "1.0.0", modules: [], padding: "x".repeat(PACKAGE_DOCUMENTATION_MAX_BYTES)}) : new Response("", {status})
    })
    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch)
    const pkg = {name: "@webwriter/quiz", version: "1.0.0", manifest: {name: "@webwriter/quiz", version: "1.0.0", customElements: "custom-elements.json"}}
    // A failed download is not cached.
    await expect(registry.readCustomElementsManifest(pkg)).rejects.toThrow("503")
    status = 200
    fetcher.mockClear()
    await expect(registry.readCustomElementsManifest(pkg)).resolves.toMatchObject({schemaVersion: "1.0.0", modules: []})
    await expect(registry.readCustomElementsManifest(pkg)).resolves.toMatchObject({schemaVersion: "1.0.0", modules: []})
    expect(fetcher).toHaveBeenCalledTimes(1)
    // A package that declares no manifest needs no request.
    await expect(registry.readCustomElementsManifest({...pkg, manifest: {name: pkg.name, version: pkg.version}})).resolves.toBeUndefined()
    await expect(registry.readCustomElementsManifest({...pkg, manifest: undefined})).resolves.toBeUndefined()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("reads and paginates an exact-version registry README through the cache", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe("https://registry.npmjs.org/%40webwriter%2Fdocs/1.0.0")
      return Response.json({name: "@webwriter/docs", version: "1.0.0", readme: "one\ntwo\nthree", readmeFilename: "README.md"})
    })
    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch)

    await expect(registry.readPackageReadme({name: "@webwriter/docs", version: "1.0.0"}, {startLine: 2, lineCount: 1}))
      .resolves.toEqual(expect.objectContaining({
        source: "published",
        packageName: "@webwriter/docs",
        version: "1.0.0",
        status: "available",
        path: "README.md",
        markdown: "two",
        startLine: 2,
        endLine: 2,
        totalLines: 3,
      }))
    await expect(registry.readPackageReadme({name: "@webwriter/docs", version: "1.0.0"}, {startLine: 3}))
      .resolves.toMatchObject({markdown: "three", startLine: 3, endLine: 3})
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("finds case variants from the pinned package file listing", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if(url === "https://registry.npmjs.org/%40webwriter%2Fdocs/1.0.1") {
        return Response.json({name: "@webwriter/docs", version: "1.0.1"})
      }
      if(url === "https://data.jsdelivr.com/v1/package/npm/@webwriter/docs@1.0.1/flat") {
        return Response.json({files: [{name: "/readme.md"}]})
      }
      if(url === "https://cdn.jsdelivr.net/npm/@webwriter/docs@1.0.1/readme.md") return new Response("# Docs\ncontent")
      throw new Error(`Unexpected request: ${url}`)
    })

    await expect(new WebWriterPackageRegistry(fetcher as typeof fetch).readPackageReadme({name: "@webwriter/docs", version: "1.0.1"}))
      .resolves.toMatchObject({status: "available", path: "readme.md", markdown: "# Docs\ncontent"})
  })

  it("returns an explicit unavailable result and retries transient failures", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response("busy", {status: 503}))
      .mockResolvedValueOnce(Response.json({readme: "ready"}))
    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch)
    const reference = {name: "@webwriter/retry", version: "1.0.0"}

    await expect(registry.readPackageReadme(reference)).resolves.toMatchObject({status: "unavailable", reason: "fetch-failed"})
    await expect(registry.readPackageReadme(reference)).resolves.toMatchObject({status: "available", markdown: "ready"})
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("caps README excerpts at the documented line limit", async () => {
    const lines = Array.from({length: PACKAGE_DOCUMENTATION_MAX_LINES + 1}, (_, index) => String(index + 1)).join("\n")
    const fetcher = vi.fn(async () => Response.json({readme: lines}))
    const result = await new WebWriterPackageRegistry(fetcher as typeof fetch)
      .readPackageReadme({name: "@webwriter/lines", version: "1.0.0"})
    expect(result).toMatchObject({status: "available", startLine: 1, endLine: PACKAGE_DOCUMENTATION_MAX_LINES, nextStartLine: PACKAGE_DOCUMENTATION_MAX_LINES + 1})
    if(result.status === "available") expect(result.markdown.split("\n")).toHaveLength(PACKAGE_DOCUMENTATION_MAX_LINES)
  })

  it("keeps excerpts within the character ceiling and resumes losslessly inside one long line", () => {
    const text = `first\n${"x".repeat(PACKAGE_DOCUMENTATION_MAX_CHARS + 17)}\nlast`
    const first = packageDocumentationExcerpt(text, {startLine: 2, lineCount: 2, maxCharacters: 3200})
    expect(first.markdown).toHaveLength(3200)
    expect(first).toMatchObject({next: {startLine: 2, lineOffset: 3200, lineCount: 2}})
    let result = first
    let rebuilt = result.markdown
    while(result.next) {
      result = packageDocumentationExcerpt(text, {...result.next, maxCharacters: 3200})
      expect(result.markdown.length).toBeLessThanOrEqual(3200)
      rebuilt += result.markdown
    }
    expect(rebuilt).toBe(`${"x".repeat(PACKAGE_DOCUMENTATION_MAX_CHARS + 17)}\nlast`)
  })

  it("caps multi-line pages at the requested character budget and returns a next cursor", () => {
    const markdown = "one\ntwo\nthree\nfour"
    const result = packageDocumentationExcerpt(markdown, {lineCount: 4, maxCharacters: 7})
    expect(result.markdown).toBe("one\ntwo")
    expect(result.next).toEqual({startLine: 2, lineOffset: 3, lineCount: 4})
    let page = result
    let stitched = page.markdown
    while(page.next) {
      page = packageDocumentationExcerpt(markdown, {...page.next, maxCharacters: 7})
      stitched += page.markdown
    }
    expect(stitched).toBe(markdown)
  })

  it("advances through empty lines and a one-character budget", () => {
    const markdown = "\n📦\n"
    let page = packageDocumentationExcerpt(markdown, {lineCount: 1, maxCharacters: 1})
    let stitched = page.markdown
    for(let i = 0; page.next && i < markdown.length; i++) {
      page = packageDocumentationExcerpt(markdown, {...page.next, maxCharacters: 1})
      stitched += page.markdown
    }
    expect(page.next).toBeUndefined()
    expect(stitched).toBe(markdown)
  })

  it("keeps surrogate pairs together when a page boundary would split one", () => {
    const markdown = "ab😀cd"
    const first = packageDocumentationExcerpt(markdown, {maxCharacters: 3})
    expect(first.markdown).toBe("ab")
    expect(first.next).toMatchObject({startLine: 1, lineOffset: 2})
    let second = packageDocumentationExcerpt(markdown, {...first.next!, maxCharacters: 3})
    expect(second.markdown).toBe("😀c")
    let stitched = first.markdown + second.markdown
    while(second.next) {
      second = packageDocumentationExcerpt(markdown, {...second.next, maxCharacters: 3})
      stitched += second.markdown
    }
    expect(stitched).toBe(markdown)
  })

  it("rejects oversized documentation with an explicit result", async () => {
    const fetcher = vi.fn(async () => Response.json({readme: "x".repeat(PACKAGE_DOCUMENTATION_MAX_BYTES)}))
    await expect(new WebWriterPackageRegistry(fetcher as typeof fetch)
      .readPackageReadme({name: "@webwriter/large", version: "1.0.0"}))
      .resolves.toMatchObject({status: "unavailable", reason: "too-large"})
  })

  it("passes cancellation to published documentation fetches", async () => {
    const controller = new AbortController()
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBe(controller.signal)
      await new Promise<void>(resolve => controller.signal.addEventListener("abort", () => resolve(), {once: true}))
      throw controller.signal.reason
    })
    const request = new WebWriterPackageRegistry(fetcher as typeof fetch)
      .readPackageReadme({name: "@webwriter/abort", version: "1.0.0"}, {signal: controller.signal})
    controller.abort()
    await expect(request).rejects.toMatchObject({name: "AbortError"})
  })

  it("checks cancellation even when an exact-version README is cached", async () => {
    const fetcher = vi.fn(async () => Response.json({readme: "cached"}))
    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch)
    const reference = {name: "@webwriter/cached", version: "1.0.0"}
    await expect(registry.readPackageReadme(reference)).resolves.toMatchObject({status: "available"})
    const controller = new AbortController()
    controller.abort()
    await expect(registry.readPackageReadme(reference, {signal: controller.signal})).rejects.toMatchObject({name: "AbortError"})
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("pages through an excerpt containing one excessively long line", async () => {
    const fetcher = vi.fn(async () => Response.json({readme: "x".repeat(PACKAGE_DOCUMENTATION_MAX_CHARS + 1)}))
    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch)
    const first = await registry.readPackageReadme({name: "@webwriter/long-line", version: "1.0.0"})
    expect(first).toMatchObject({status: "available", next: {startLine: 1, lineOffset: PACKAGE_DOCUMENTATION_MAX_CHARS}})
    if(first.status === "available" && first.next) {
      await expect(registry.readPackageReadme({name: "@webwriter/long-line", version: "1.0.0"}, first.next))
        .resolves.toMatchObject({status: "available", markdown: "x"})
    }
  })

  it("validates pagination values", async () => {
    const fetcher = vi.fn(async () => Response.json({readme: "one\ntwo"}))
    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch)
    const reference = {name: "@webwriter/range", version: "1.0.0"}
    await expect(registry.readPackageReadme(reference, {lineCount: 0})).rejects.toThrow("lineCount")
    await expect(registry.readPackageReadme(reference, {startLine: 3})).rejects.toThrow("startLine")
  })

  it("omits inferred CSS only when the jsDelivr listing confirms it is absent", async () => {
    const manifest = {
      name: "@webwriter/chemdraw",
      version: "2.1.1",
      exports: {
        "./widgets/webwriter-periodic-table.*": "./dist/widgets/webwriter-periodic-table.*",
      },
    }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if(url === "https://cdn.jsdelivr.net/npm/@webwriter/chemdraw@2.1.1/package.json") return Response.json(manifest)
      if(url.startsWith(JSDELIVR_PACKAGE_FILES_ENDPOINT)) {
        return Response.json({default: null, files: [
          {name: "/dist/widgets/webwriter-periodic-table.js"},
        ]})
      }
      throw new Error("Unexpected request: " + url)
    })

    const pkg = await new WebWriterPackageRegistry(fetcher as typeof fetch).getPackage(manifest)

    expect(fetcher).toHaveBeenCalledWith("https://data.jsdelivr.com/v1/package/npm/@webwriter/chemdraw@2.1.1/flat")
    expect(pkg.scripts).toEqual(["https://cdn.jsdelivr.net/npm/@webwriter/chemdraw@2.1.1/dist/widgets/webwriter-periodic-table.js"])
    expect(pkg.styles).toEqual([])
  })

  it("filters only the missing inferred CSS while retaining other widget assets", async () => {
    const manifest = {
      name: "@webwriter/branching-scenario",
      version: "1.2.1",
      exports: {
        "./widgets/webwriter-branching-scenario.*": "./dist/widgets/webwriter-branching-scenario.*",
        "./widgets/webwriter-gamebook-branch.*": "./dist/widgets/webwriter-gamebook-branch.*",
      },
    }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if(url === "https://cdn.jsdelivr.net/npm/@webwriter/branching-scenario@1.2.1/package.json") return Response.json(manifest)
      if(url.startsWith(JSDELIVR_PACKAGE_FILES_ENDPOINT)) {
        return Response.json({files: [
          {name: "/dist/widgets/webwriter-branching-scenario.js"},
          {name: "/dist/widgets/webwriter-branching-scenario.css"},
          {name: "/dist/widgets/webwriter-gamebook-branch.js"},
        ]})
      }
      throw new Error("Unexpected request: " + url)
    })

    const pkg = await new WebWriterPackageRegistry(fetcher as typeof fetch).getPackage(manifest)

    expect(pkg.scripts).toEqual([
      "https://cdn.jsdelivr.net/npm/@webwriter/branching-scenario@1.2.1/dist/widgets/webwriter-branching-scenario.js",
      "https://cdn.jsdelivr.net/npm/@webwriter/branching-scenario@1.2.1/dist/widgets/webwriter-gamebook-branch.js",
    ])
    expect(pkg.styles).toEqual([
      "https://cdn.jsdelivr.net/npm/@webwriter/branching-scenario@1.2.1/dist/widgets/webwriter-branching-scenario.css",
    ])
  })

  it("keeps inferred CSS when the jsDelivr listing is unavailable", async () => {
    const manifest = {
      name: "@webwriter/branching-scenario",
      version: "1.2.1",
      exports: {
        "./widgets/webwriter-gamebook-branch.*": "./dist/widgets/webwriter-gamebook-branch.*",
      },
    }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if(url === "https://cdn.jsdelivr.net/npm/@webwriter/branching-scenario@1.2.1/package.json") return Response.json(manifest)
      if(url.startsWith(JSDELIVR_PACKAGE_FILES_ENDPOINT)) return new Response(null, {status: 503})
      throw new Error("Unexpected request: " + url)
    })

    const pkg = await new WebWriterPackageRegistry(fetcher as typeof fetch).getPackage(manifest)

    expect(pkg.styles).toEqual([
      "https://cdn.jsdelivr.net/npm/@webwriter/branching-scenario@1.2.1/dist/widgets/webwriter-gamebook-branch.css",
    ])
  })

  it("discovers scoped packages and uses published export order when registry metadata differs", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if(url.startsWith(NPM_SEARCH_ENDPOINT)) {
        const query = new URL(url)
        expect(query.searchParams.get("text")).toContain("scope:webwriter")
        expect(query.searchParams.get("size")).toBe("250")
        return Response.json({objects: [{package: {
          name: "@webwriter/demo",
          version: "1.2.3",
          description: "Search description",
          keywords: ["webwriter-widget", "widget-practical"],
          publisher: {username: "publisher"},
          license: "MIT",
          links: {npm: "https://www.npmjs.com/package/@webwriter/demo"},
        }}]})
      }
      if(url === "https://registry.npmjs.org/%40webwriter%2Fdemo/1.2.3"
        || url === "https://cdn.jsdelivr.net/npm/@webwriter/demo@1.2.3/package.json") {
        const exports = {
          "./icon": "./icon.svg",
          "./editing-config.json": {default: "./editing-config.json", import: "./import-config.json", browser: {import: "./browser-config.json"}},
          "./widgets/webwriter-demo.*": {source: "./src/demo.ts", default: "./dist/demo.*"},
          "./snippets/example.html": "./snippets/example.html",
        }
        return Response.json({
          name: "@webwriter/demo",
          version: "1.2.3",
          description: "Manifest description",
          keywords: ["webwriter-widget", "widget-practical"],
          author: {name: "Ada Author"},
          license: "Apache-2.0",
          exports: url.startsWith("https://registry.npmjs.org/")
            ? Object.fromEntries(Object.entries(exports).reverse()) : exports,
          editingConfig: {
            ".": {label: {de: "Demo-Paket"}},
            "./widgets/webwriter-demo": {derivedAttributes: ["data-code", "data-style"]},
          },
        })
      }
      if(url === "https://cdn.jsdelivr.net/npm/@webwriter/demo@1.2.3/browser-config.json") {
        return Response.json({
          ".": {label: {_: "Demo Package"}, description: {de: "Detaillierte Beschreibung"}},
          "./widgets/webwriter-demo.js": {
            label: {_: "Demo Widget"}, content: "(p | flow)+", isolating: false,
            derivedAttributes: ["data-src"], editableSlots: ["title"],
          },
          "./snippets/example": {label: {_: "Example Snippet", de: "Beispielbaustein"}},
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch, "de-DE")
    const [pkg] = await registry.search()

    expect(pkg).toMatchObject({
      name: "@webwriter/demo",
      version: "1.2.3",
      label: "Demo-Paket",
      description: "Detaillierte Beschreibung",
      iconUrl: "https://cdn.jsdelivr.net/npm/@webwriter/demo@1.2.3/icon.svg",
      authors: ["Ada Author"],
      license: "Apache-2.0",
    })
    expect(pkg.members.map(member => [member.kind, member.label])).toEqual([
      ["widget", "Demo Widget"],
      ["snippet", "Beispielbaustein"],
    ])
    expect(packageDisplayText(pkg, "label", "en")).toBe("Demo Package")
    expect(packageDisplayText(pkg, "description", "en")).toBe("Manifest description")
    expect(packageDisplayText(pkg, "label", "en", pkg.members[1])).toBe("Example Snippet")
    expect(pkg.members.find(member => member.insertable)?.tagName).toBe("webwriter-demo")
    expect(Object.keys(pkg.manifest!.exports!)).toEqual([
      "./icon", "./editing-config.json", "./widgets/webwriter-demo.*", "./snippets/example.html",
    ])
    expect(pkg.scripts).toEqual(["https://cdn.jsdelivr.net/npm/@webwriter/demo@1.2.3/dist/demo.js"])
    expect(pkg.editingConfig?.["./widgets/webwriter-demo"]).toMatchObject({
      content: "(p | flow)+",
      isolating: false,
    })
    expect(pkg.manifest?.editingConfig).toEqual({
      ".": {label: {de: "Demo-Paket"}},
      "./widgets/webwriter-demo": {derivedAttributes: ["data-code", "data-style"]},
    })
    expect(pkg.members[0].editingConfig).toBe(pkg.editingConfig?.["./widgets/webwriter-demo"])
    expect(pkg.members[0].editingConfig).toMatchObject({
      derivedAttributes: ["data-code", "data-style"], editableSlots: ["title"],
    })
    expect(packageWidgetSchemaDefinitions([pkg])).toEqual([{
      tagName: "webwriter-demo",
      editingConfig: expect.objectContaining({content: "(p | flow)+", isolating: false}),
    }])
    expect(pkg.styles).toEqual(["https://cdn.jsdelivr.net/npm/@webwriter/demo@1.2.3/dist/demo.css"])
    expect(packageInsertionItems([pkg])).toEqual([
      expect.objectContaining({section: "Packages", kind: "widget", tag: "webwriter-demo"}),
      expect.objectContaining({section: "Packages", kind: "snippet", htmlUrl: "https://cdn.jsdelivr.net/npm/@webwriter/demo@1.2.3/snippets/example.html"}),
    ])
  })

  it("retries a failed published manifest request instead of caching the failure", async () => {
    const manifest = {name: "@webwriter/demo", version: "1.2.3", exports: {}}
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, {status: 404}))
      .mockResolvedValueOnce(Response.json(manifest))
    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch)

    await expect(registry.getPackage(manifest)).rejects.toThrow("Package metadata failed (404)")
    await expect(registry.getPackage(manifest)).resolves.toMatchObject({manifest})
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://cdn.jsdelivr.net/npm/@webwriter/demo@1.2.3/package.json",
      "https://cdn.jsdelivr.net/npm/@webwriter/demo@1.2.3/package.json",
    ])
  })

  it("paginates npm search and deduplicates packages by name", async () => {
    const packages = Array.from({length: 250}, (_, index) => ({package: {
      name: `@webwriter/pkg-${index}`,
      version: "1.0.0",
      keywords: ["webwriter-widget"],
    }}))
    const fetcher = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = new URL(String(input))
      if(url.origin === "https://registry.npmjs.org" && url.pathname === "/-/v1/search") {
        expect(options?.cache).toBe("no-cache")
        const from = Number(url.searchParams.get("from"))
        expect(url.searchParams.get("text")).toBe("scope:webwriter keywords:webwriter-widget")
        return Response.json({total: 252, objects: from === 0 ? packages : [packages[0], {package: {
          name: "@webwriter/last", version: "2.0.0", keywords: ["webwriter-widget"],
        }}]})
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    const result = await new WebWriterPackageRegistry(fetcher as typeof fetch).search()

    expect(result).toHaveLength(251)
    expect(result[0]).toMatchObject({name: "@webwriter/pkg-0", version: "1.0.0"})
    expect(result.at(-1)).toMatchObject({name: "@webwriter/last", version: "2.0.0"})
    expect(fetcher.mock.calls.filter(([input]) => String(input).includes("/-/v1/search"))
      .map(([input]) => new URL(String(input)).searchParams.get("from"))).toEqual(["0", "250"])
  })

  it("annotates search results from exact-version npm deprecation metadata", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = new URL(String(input))
      if(url.pathname === "/-/v1/search") return Response.json({total: 2, objects: [
        {package: {name: "@webwriter/active", version: "1.0.0", keywords: ["webwriter-widget"]}},
        {package: {name: "@webwriter/retired", version: "2.0.0", keywords: ["webwriter-widget"]}},
      ]})
      if(url.pathname === "/%40webwriter%2Factive/1.0.0" || url.pathname === "/%40webwriter%2Fretired/2.0.0") {
        expect(options?.cache).toBe("no-cache")
        return Response.json({name: decodeURIComponent(url.pathname.split("/")[1]),
          version: url.pathname.endsWith("1.0.0") ? "1.0.0" : "2.0.0",
          ...(url.pathname.includes("retired") ? {deprecated: "Use @webwriter/active instead"} : {})})
      }
      if(url.origin === "https://cdn.jsdelivr.net") {
        const name = url.pathname.includes("/active@") ? "@webwriter/active" : "@webwriter/retired"
        const version = name.endsWith("active") ? "1.0.0" : "2.0.0"
        return Response.json({name, version, exports: {}})
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    const result = await new WebWriterPackageRegistry(fetcher as typeof fetch).search({includeDeprecation: true})

    expect(result.map(pkg => [pkg.name, pkg.deprecated])).toEqual([
      ["@webwriter/active", undefined], ["@webwriter/retired", "Use @webwriter/active instead"],
    ])
    expect(fetcher.mock.calls.filter(([input]) => String(input).includes("registry.npmjs.org/%40webwriter%2F")))
      .toHaveLength(2)
  })

  it("skips a deprecated latest release before fetching its published files when requested", async () => {
    const name = "@webwriter/retired"
    const fetcher = vi.fn().mockResolvedValue(Response.json({name, version: "2.0.0", deprecated: "Please migrate."}))
    const registry = new WebWriterPackageRegistry(fetcher)

    await expect(registry.getLatestPackage(name, {excludeDeprecated: true})).resolves.toBeNull()
    expect(fetcher).toHaveBeenCalledExactlyOnceWith("https://registry.npmjs.org/%40webwriter%2Fretired/latest", {cache: "no-cache"})
  })

  it("looks up the newest stable version in the requested major directly on npm", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({versions: {
      "1.9.0": {}, "1.10.1": {}, "1.10.0": {}, "1.11.0-beta.0": {}, "2.0.0": {},
    }}))
    const registry = new WebWriterPackageRegistry(fetcher)
    await expect(registry.latestCompatibleVersion("@webwriter/demo", "1.9.1")).resolves.toBe("1.10.1")
    expect(fetcher).toHaveBeenCalledWith("https://registry.npmjs.org/%40webwriter%2Fdemo", expect.objectContaining({cache: "no-cache"}))
  })

  it("excludes other publishers and accepts a final page without a total", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      if(url.pathname === "/-/v1/search") {
        expect(url.searchParams.get("text")).toBe("scope:webwriter keywords:webwriter-widget")
        return Response.json({objects: [
          {package: {name: "@webwriter/official", version: "1.0.0", keywords: ["webwriter-widget"]}},
          {package: {name: "@school/lesson", version: "1.0.0", keywords: ["webwriter-widget"]}},
          {package: {name: "lesson-widget", version: "1.0.0", keywords: ["webwriter-widget"]}},
        ]})
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const result = await new WebWriterPackageRegistry(fetcher as typeof fetch).search()
    expect(result.map(pkg => pkg.name)).toEqual(["@webwriter/official"])
    expect(fetcher.mock.calls.filter(([input]) => String(input).includes("/-/v1/search"))).toHaveLength(1)
  })

  it("pins scoped package assets to their selected versions", () => {
    expect(packageCdnUrl("@webwriter/demo", "2.0.1", "./dist/widget.js"))
      .toBe("https://cdn.jsdelivr.net/npm/@webwriter/demo@2.0.1/dist/widget.js")
    expect(() => packageCdnUrl("@webwriter/demo", "2.0.1", "../../outside.js")).toThrow()
    expect(() => packageCdnUrl("@webwriter/demo", "2.0.1", "./dist/../outside.js")).toThrow()
  })

  it("translates snippets with their embedded localization", () => {
    const translations = {
      "Hello#1": {de: "Hallo"},
      "Hello#2": {"de-at": "Servus"},
      "World#1": {fr: "Monde"},
      "x#1": {de: "y"},
    }
    const html = `<p> Hello </p><p>Hello</p><p>World</p><math><mi>x</mi></math><script type="application/json" class="snippet-localization">${JSON.stringify(translations)}</script>`
    expect(localizeSnippet(html, "de-DE")).toBe("<p> Hallo </p><p>Hello</p><p>World</p><math><mi>x</mi></math>")
    expect(localizeSnippet(html, "de-AT")).toBe("<p> Hallo </p><p>Servus</p><p>World</p><math><mi>x</mi></math>")
    expect(localizeSnippet("<p>Plain</p>", "de")).toBe("<p>Plain</p>")
    expect(localizeSnippet('<p>Text</p><script type="application/json" class="snippet-localization">{broken</script>', "de")).toBe("<p>Text</p>")
    const priced = `<p>Price</p><script type="application/json" class="snippet-localization">${JSON.stringify({"Price#1": {de: "Preis: $& netto $$"}})}</script>`
    expect(localizeSnippet(priced, "de")).toBe("<p>Preis: $&amp; netto $$</p>")
  })

  it("matches multiline snippet text against its unchanged XLIFF ID", () => {
    const source = "This text contains\n    a line break"
    const html = `<p>\n  ${source}\n</p><script type="application/json" class="snippet-localization">${JSON.stringify({[`${source}#1`]: {de: "Dieser Text enthält einen Zeilenumbruch"}})}</script>`
    expect(localizeSnippet(html, "de")).toBe("<p>\n  Dieser Text enthält einen Zeilenumbruch\n</p>")
  })

  it("skips empty regional translations in package labels and snippets", () => {
    const label = {"de-AT": "", de: "Größe", _: "Size"}
    expect(packageCategoryLabel(label, "de-AT")).toBe("Größe")
    expect(packageCategoryLabel({...label, de: ""}, "de-AT")).toBe("Size")
    const html = `<p>Source</p><script type="application/json" class="snippet-localization">${JSON.stringify({"Source#1": label})}</script>`
    expect(localizeSnippet(html, "de-AT")).toBe("<p>Größe</p>")
    expect(localizeSnippet(html, "fr")).toBe("<p>Size</p>")
  })

  it("infers snippet icons and badges from cached package files without loading widget code", async () => {
    const manifest = {
      name: "@webwriter/example", version: "1.0.0", keywords: ["webwriter-widget", "widget-responsive"],
      exports: {
        "./icon": "./package.svg",
        "./widgets/ww-poll.js": "./poll.js",
        "./widgets/ww-poll.icon.svg": {browser: "./poll.svg"},
        "./widgets/ww-special.icon.svg": "./special.svg",
        "./snippets/start.html": "./start.html",
        "./snippets/override.html": "./override.html",
        "./snippets/several.html": "./several.html",
        "./snippets/text.html": "./text.html",
        "./snippets/unavailable.html": "./unavailable.html",
        "./editing-config.json": "./config.json",
        "./custom-elements.json": "./elements.json",
        "./tests/poll.js": {import: "./test.js"},
      },
      editingConfig: {"./widgets/ww-poll": {sharedData: true}},
    }
    const files: Record<string, string> = {
      "package.json": JSON.stringify(manifest),
      "config.json": JSON.stringify({"./widgets/ww-poll.js": {content: "p+"}, "./snippets/override": {iconWidget: "ww-special"}}),
      "elements.json": JSON.stringify({modules: [{declarations: [{tagName: "ww-poll", signals: [{name: "votes"}], members: [{kind: "field", name: "options"}]}]}]}),
      "start.html": '<!-- intro --> <ww-poll>Vote</ww-poll> <script type="application/json" class="snippet-localization">{"Vote#1":{"de":"Wählen"}}</script>',
      "several.html": "<ww-poll></ww-poll><p>More</p>",
      "text.html": "More <ww-poll></ww-poll>",
    }
    const paths: string[] = []
    const registry = new WebWriterPackageRegistry(async input => {
      const path = String(input).split("/").at(-1)!
      paths.push(path)
      return new Response(files[path], {status: path in files ? 200 : 404})
    }, "de")
    const pkg = await registry.getPackage({name: manifest.name, version: manifest.version})
    const snippets = pkg.members.filter(member => member.kind === "snippet")
    expect(snippets.map(member => member.iconUrl?.split("/").at(-1))).toEqual([
      "poll.svg", "special.svg", "package.svg", "package.svg", "package.svg",
    ])
    expect(pkg.manifest?.keywords).toEqual(manifest.keywords)
    expect(pkg.keywords.sort()).toEqual([...manifest.keywords, "widget-configurable", "widget-has-content",
      "widget-reactive", "widget-shareable", "widget-testable"].sort())
    await expect(registry.fetchSnippet(snippets[0])).resolves.toContain("<ww-poll>Wählen</ww-poll>")
    await registry.readCustomElementsManifest(pkg)
    expect(paths.filter(path => path === "start.html" || path === "elements.json").sort()).toEqual(["elements.json", "start.html"])
    expect(paths).not.toContain("override.html")
    expect(paths.some(path => path.endsWith(".js"))).toBe(false)
  })

  it("skips snippet downloads when there is no usable per-widget icon", async () => {
    const manifest = {
      name: "@webwriter/example", version: "1.0.0", exports: {
        "./widgets/ww-poll.icon.svg": "./../invalid.svg", "./snippets/sample.html": "./sample.html",
      },
    }
    const fetcher = vi.fn(async () => Response.json(manifest))
    await new WebWriterPackageRegistry(fetcher as typeof fetch).getPackage(manifest)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("fetches snippets translated to the requested language", async () => {
    const html = `<p>Hello</p><script type="application/json" class="snippet-localization">{"Hello#1": {"de": "Hallo"}}</script>`
    const fetcher = vi.fn(async () => new Response(html))
    const registry = new WebWriterPackageRegistry(fetcher as typeof fetch, "en")
    const member = {id: "x", packageName: "@webwriter/demo", packageVersion: "1.0.0", exportName: "./snippets/a.html",
      kind: "snippet", label: "A", insertable: true, htmlUrl: "https://cdn.test/a.html"} as const
    await expect(registry.fetchSnippet(member, "de")).resolves.toBe("<p>Hallo</p>")
    await expect(registry.fetchSnippet(member)).resolves.toBe("<p>Hello</p>")
  })

  it("removes active content from package snippets before insertion", () => {
    const result = sanitizePackageSnippet('<style>body{display:none}</style><link rel="stylesheet"><p onclick="alert(1)" style="color: red">Safe</p><script>alert(2)</script><a href="javascript:alert(3)" srcdoc="<script>evil()</script>" style="background:url(javascript:evil())">link</a><img src="data:image/svg+xml,<svg onload=evil()>" alt="image"><template><script>later()</script><style>p{display:none}</style><span onmouseover="later()">template</span></template>')
    expect(result).toBe('<p style="color: red">Safe</p><a>link</a><img alt="image"><template><span>template</span></template>')
    expect(() => sanitizePackageSnippet("x".repeat(10), 5)).toThrow("too large")
  })
})

describe("package contents", () => {
  const manifest = (exports: Record<string, string>) => ({name: "@webwriter/demo", version: "1.0.0", exports})
  const urlFor = (path: string) => `https://cdn.test/${path}`

  it("accepts named layout variants and finite sort positions", () => {
    expect(isPackageLayout({host: "test-pages", variant: "branches", order: 5})).toBe(true)
    for(const invalid of [{variant: ""}, {variant: " "}, {variant: true}, {order: "1"}, {order: Infinity}]) {
      expect(isPackageLayout(invalid)).toBe(false)
    }
  })

  it("accepts an infinite viewport on a layout", () => {
    expect(isPackageLayout({viewport: "infinite"})).toBe(true)
    expect(isPackageLayout({viewport: true})).toBe(false)
    expect(isPackageLayout({viewport: "widget"})).toBe(false)
  })

  it("resolves package layout previews only from exported SVG files", () => {
    const definition = manifest({
      "./widgets/test-deck.js": "./deck.js", "./snippets/slides.html": "./slides.html",
      "./layouts/slides.svg": "./assets/slides.svg", "./bad": "./../outside.svg",
    })
    for(const preview of ["./layouts/slides.svg", "./widgets/test-deck.js", "./bad", "https://example.org/a.svg"]) {
      const {members} = packageContents(definition, {
        "./snippets/slides": {layout: {host: "test-deck", preview}},
      }, urlFor, undefined, "en")
      expect(members).toHaveLength(2)
      expect(members[1].member.layoutPreviewUrl).toBe(preview === "./layouts/slides.svg" ? urlFor("assets/slides.svg") : undefined)
    }
  })

  it("resolves widget icons by the exact tag and uses the package icon as a fallback", () => {
    const definition = {name: "@webwriter/demo", version: "1.0.0", exports: {
      "./widgets/webwriter-quiz.js": "./dist/quiz.js",
      "./widgets/webwriter-prompt.js": "./dist/prompt.js",
      "./widgets/webwriter-results.js": "./dist/results.js",
      "./widgets/webwriter-quiz.icon.svg": {browser: "./assets/quiz.svg", default: "./assets/default-quiz.svg"},
      "./widgets/webwriter-prompt.icon.svg": "./assets/prompt.js",
    }}
    const iconUrl = urlFor("assets/package.svg")
    const {members} = packageContents(definition, {}, urlFor, iconUrl, "en")
    const pkg: WebWriterPackage = {...definition, manifest: definition, iconUrl, members: members.map(({member}) => member),
      label: "Demo", authors: [], keywords: [], links: {}, scripts: [], styles: []}

    expect(packageInsertionItems([pkg]).map(item => [item.tag, item.iconUrl])).toEqual([
      ["webwriter-quiz", urlFor("assets/quiz.svg")], ["webwriter-prompt", iconUrl], ["webwriter-results", iconUrl],
    ])
    expect(describePackageExport("./widgets/webwriter-quiz.icon.svg", "./assets/quiz.svg")).toEqual({
      type: "widget-icon", name: "webwriter-quiz", source: "./assets/quiz.svg",
    })
    expect(webWriterPackageExportName("widget-icon", "webwriter-quiz")).toBe("./widgets/webwriter-quiz.icon.svg")
  })

  it("includes non-insertable widgets for presentation with their package icon and readable names", () => {
    const contents = packageContents(manifest({
      "./widgets/webwriter-quiz.js": "./dist/quiz.js",
      "./widgets/webwriter-task-prompt.js": "./dist/prompt.js",
    }), {"./widgets/webwriter-task-prompt": {uninsertable: true}}, urlFor, "https://cdn.test/old.svg", "en")
    const pkg = {iconUrl: "https://cdn.test/package.svg", members: contents.members.map(({member}) => member)} as WebWriterPackage
    expect(packageInsertionItems([pkg]).map(item => item.name)).toEqual(["Quiz"])
    expect(packageInsertionItems([pkg], true)).toEqual([
      expect.objectContaining({name: "Quiz", iconUrl: pkg.iconUrl}),
      expect.objectContaining({name: "Task Prompt", tag: "webwriter-task-prompt", iconUrl: pkg.iconUrl, insertable: false}),
    ])
  })

  it("lets snippets reference a widget icon by tag", () => {
    const definition = manifest({
      "./snippets/quiz.html": "./snippets/quiz.html",
      "./snippets/prompt.html": "./snippets/prompt.html",
      "./snippets/overview.html": "./snippets/overview.html",
      "./widgets/webwriter-quiz.js": "./dist/quiz.js",
      "./widgets/webwriter-quiz.icon.svg": "./assets/quiz.svg",
      "./widgets/webwriter-prompt.js": "./dist/prompt.js",
    })
    const iconUrl = urlFor("assets/package.svg")
    const {members} = packageContents(definition, {
      "./snippets/quiz": {iconWidget: "webwriter-quiz"},
      "./snippets/prompt": {iconWidget: "webwriter-prompt"},
    }, urlFor, iconUrl, "en")

    expect(members.filter(({member}) => member.kind === "snippet")).toEqual([
      expect.objectContaining({member: expect.objectContaining({iconUrl: urlFor("assets/quiz.svg")}), iconPath: "assets/quiz.svg"}),
      expect.objectContaining({member: expect.objectContaining({iconUrl}), iconPath: undefined}),
      expect.objectContaining({member: expect.objectContaining({iconUrl}), iconPath: undefined}),
    ])
  })

  it("pretty prints widget names without their first dash-separated part", () => {
    const contents = packageContents(manifest({
      "./widgets/webwriter-automaton-thing.*": "./dist/automaton.*",
      "./widgets/acme-periodic-table.js": "./dist/table.js",
      "./widgets/nested/webwriter-map.js": "./dist/map.js",
      "./widgets/demo.js": "./dist/demo.js",
      "./snippets/automaton-thing.html": "./snippets/automaton.html",
    }), {}, urlFor, undefined, "en")
    expect(contents.members.map(({member}) => [member.tagName, member.label])).toEqual([
      ["webwriter-automaton-thing", "Automaton Thing"],
      ["acme-periodic-table", "Periodic Table"],
      ["webwriter-map", "Map"],
      ["demo", "Demo"],
      [undefined, "Automaton Thing"],
    ])
  })

  it("preserves explicit widget label variants and formats names when none match", () => {
    const exports = manifest({"./widgets/webwriter-automaton-thing.js": "./dist/automaton.js"})
    const config = {"./widgets/webwriter-automaton-thing": {label: {de: "Automat", _: "Custom label"}}}
    expect(packageContents(exports, config, urlFor, undefined, "de-DE").members[0].member.label).toBe("Automat")
    expect(packageContents(exports, config, urlFor, undefined, "en").members[0].member.label).toBe("Custom label")
    expect(packageContents(exports, {
      "./widgets/webwriter-automaton-thing": {label: {de: "Automat"}},
    }, urlFor, undefined, "en").members[0].member.label).toBe("Automaton Thing")
  })

  it("groups separate script and stylesheet exports of one widget", () => {
    const contents = packageContents(manifest({
      "./widgets/demo-widget.js": "./dist/demo-widget.js",
      "./widgets/demo-widget.css": "./dist/demo-widget.css",
      "./widgets/plain-widget": "./dist/plain.mjs",
    }), {}, urlFor, undefined, "en")
    expect(contents.members.map(({member, requiredPaths, inferredStylePath}) => ({
      tag: member.tagName, script: member.scriptUrl, style: member.styleUrl, requiredPaths, inferredStylePath,
    }))).toEqual([
      {tag: "demo-widget", script: "https://cdn.test/dist/demo-widget.js", style: "https://cdn.test/dist/demo-widget.css",
        requiredPaths: ["dist/demo-widget.js", "dist/demo-widget.css"], inferredStylePath: undefined},
      {tag: "plain-widget", script: "https://cdn.test/dist/plain.mjs", style: undefined,
        requiredPaths: ["dist/plain.mjs"], inferredStylePath: undefined},
    ])
  })

  it("prefers an explicit stylesheet over one inferred from a wildcard", () => {
    const [{member, inferredStylePath}] = packageContents(manifest({
      "./widgets/demo-widget.*": "./dist/demo-widget.*",
      "./widgets/demo-widget.css": "./styles/demo.css",
    }), {}, urlFor, undefined, "en").members
    expect(member.styleUrl).toBe("https://cdn.test/styles/demo.css")
    expect(inferredStylePath).toBeUndefined()
  })

  it("resolves the migration script and tests without loading them as widgets", () => {
    const contents = packageContents(manifest({
      "./migrate.js": "./dist/migrate.js",
      "./tests/basics.*": "./dist/tests/basics.*",
      "./widgets/demo-widget.*": "./dist/demo-widget.*",
    }), {}, urlFor, undefined, "en")
    expect(contents.migrationPath).toBe("dist/migrate.js")
    expect(contents.tests).toEqual([{name: "basics", scriptPath: "dist/tests/basics.js", inferredStylePath: "dist/tests/basics.css"}])
    expect(contents.members.map(({member}) => member.tagName)).toEqual(["demo-widget"])
  })

  it("addresses editing config entries with or without an export extension", () => {
    const config = mergeEditingConfig(
      {"./widgets/demo-widget.*": {label: "External", group: "flow"}, "snippets/example.html": {label: "Snippet"}},
      {"./widgets/demo-widget.js": {label: "Inline"}},
    )
    expect(config).toEqual({
      "./widgets/demo-widget": {label: "Inline", group: "flow"},
      "./snippets/example": {label: "Snippet"},
    })
    const [widget] = packageContents(manifest({"./widgets/demo-widget.*": "./dist/demo-widget.*"}), config, urlFor, undefined, "en").members
    expect(widget.member.label).toBe("Inline")
  })
})

describe("stored package labels", () => {
  const pkg: WebWriterPackage = {
    name: "@webwriter/word-puzzle", version: "1.0.6", label: "Word Puzzle",
    authors: [], keywords: [], links: {}, scripts: ["https://cdn.test/puzzle.js"], styles: [],
    members: [{
      id: "puzzle", packageName: "@webwriter/word-puzzle", packageVersion: "1.0.6",
      exportName: "./widgets/webwriter-word-puzzle.*", kind: "widget", insertable: true,
      tagName: "webwriter-word-puzzle", label: "Webwriter Word Puzzle",
    }, {
      id: "fruits", packageName: "@webwriter/word-puzzle", packageVersion: "1.0.6",
      exportName: "./snippets/Find-The-Words-Fruits.html", kind: "snippet", insertable: true,
      label: "Find The Words Fruits", htmlUrl: "https://cdn.test/fruits.html",
    }],
  }

  it("updates legacy inferred labels without altering snippets, resources, or the stored object", () => {
    const refreshed = refreshPackageLabels(pkg, "en")
    expect(refreshed).toEqual({...pkg, members: [{...pkg.members[0], label: "Word Puzzle"}, pkg.members[1]]})
    expect(pkg.members[0].label).toBe("Webwriter Word Puzzle")
    expect(packageInsertionItems([refreshed])[0].name).toBe("Word Puzzle")
    expect(refreshPackageLabels(refreshed, "en")).toEqual(refreshed)
  })

  it.each(["member", "package", "manifest"])("preserves explicit labels in %s config, even when they match the old inferred name", source => {
    const config = {label: {_: "Webwriter Word Puzzle"}}
    const configured = source === "member" ? {...pkg, members: [{...pkg.members[0], editingConfig: config}]}
      : source === "package" ? {...pkg, editingConfig: {"./widgets/webwriter-word-puzzle": config}}
      : {...pkg, manifest: {name: pkg.name, version: pkg.version, editingConfig: {"./widgets/webwriter-word-puzzle": config}}}
    expect(refreshPackageLabels(configured, "en")).toEqual(configured)
  })

  it("preserves custom stored labels when their configuration is unavailable", () => {
    const configured = {...pkg, members: [{...pkg.members[0], label: "Custom puzzle"}]}
    expect(refreshPackageLabels(configured, "en")).toEqual(configured)
  })
})

describe("package export editing", () => {
  it("maps documented export keys to editable type, name, and source fields", () => {
    expect(describePackageExport("./widgets/demo.*", {source: "./src/demo.ts", default: "./dist/demo.*"}))
      .toEqual({type: "widget", name: "demo", source: "./src/demo.ts"})
    expect(describePackageExport("./themes/course.html", "./src/course.css"))
      .toEqual({type: "theme", name: "course", source: "./src/course.css"})
    expect(describePackageExport("./custom-elements.json", "./custom-elements.json"))
      .toEqual({type: "custom-elements", name: "custom-elements", source: "./custom-elements.json"})
  })

  it("builds typed names and preserves conditional targets when the source changes", () => {
    expect(webWriterPackageExportName("snippet", "example")).toBe("./snippets/example.html")
    expect(webWriterPackageExportName("icon", "ignored")).toBe("./icon")
    expect(withPackageExportSource(
      {source: "./src/old.ts", default: "./dist/demo.*"},
      "./src/new.ts",
    )).toEqual({source: "./src/new.ts", default: "./dist/demo.*"})
    expect(defaultPackageExportSource("widget", "demo")).toBe("./src/widgets/demo.ts")
    expect(defaultPackageExportSource("snippet", "example")).toBe("./src/snippets/example.html")
    expect(defaultPackageExportSource("other", "helpers/index.js")).toBe("./src/helpers/index.js")
  })
})
