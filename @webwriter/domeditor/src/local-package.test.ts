// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {PACKAGE_DOCUMENTATION_MAX_BYTES, PACKAGE_DOCUMENTATION_MAX_CHARS, packageContents, type PackageContents, type PackageEditingConfig} from "./packages"
import {packagePreviewCandidates} from "./package-preview"
import {
  editingConfigWarnings,
  isLocalPackageExportTarget,
  loadLocalPackage,
  localPackageWatchPaths,
  parseLocalPackageMetadata,
  parsePackagePerson,
  readLocalPackageReadme,
  type LocalPackageDirectory,
} from "./local-package"

type Node = {files?: Record<string, string>, directories?: Record<string, Node>}
const directory = (node: Node): LocalPackageDirectory => ({
  getFileHandle: async (name: string) => {
    const text = node.files?.[name]
    if(text === undefined) throw new Error(`Missing ${name}`)
    return {getFile: async () => ({size: new TextEncoder().encode(text).byteLength, text: async () => text})}
  },
})

const nestedDirectory = (root: Node): LocalPackageDirectory => ({
  getFileHandle: async (name: string) => {
    if(root.files?.[name] !== undefined) return {getFile: async () => ({size: new TextEncoder().encode(root.files![name]).byteLength, text: async () => root.files![name]})}
    const child = root.directories?.[name]
    if(child) return nestedDirectory(child) as never
    throw new Error(`Missing ${name}`)
  },
})

const manifest = (overrides: Record<string, unknown> = {}) => JSON.stringify({
  name: "@local/demo",
  version: "0.1.0",
  description: "Local demo",
  exports: {
    "./icon": "./icon.svg",
    "./widgets/demo-widget.*": "./dist/demo.*",
    "./snippets/example.html": "./snippets/example.html",
    ...overrides,
  },
  editingConfig: {"./widgets/demo-widget": {label: "Inline demo"}},
})

const urlFor = (path: string) => `http://local.test/pkg/${path}`

describe("local package metadata", () => {
  it("validates nested conditional export targets and rejects unsafe paths", () => {
    expect(isLocalPackageExportTarget("./dist/widget.js")).toBe(true)
    expect(isLocalPackageExportTarget({browser: "./dist/widget.js", default: {import: "./src/widget.js"}})).toBe(true)
    expect(isLocalPackageExportTarget({browser: "./dist/widget.js", default: "../outside.js"})).toBe(false)
    expect(isLocalPackageExportTarget({})).toBe(false)
    expect(isLocalPackageExportTarget({browser: ["./dist/widget.js"]})).toBe(false)
  })

  it("parses package metadata while preserving its optional and structured forms", () => {
    expect(parseLocalPackageMetadata("license", "  ")).toEqual({remove: true})
    expect(parseLocalPackageMetadata("keywords", "widget, webwriter-widget\nwidget")).toEqual({
      remove: false, value: ["widget", "webwriter-widget"],
    })
    expect(parseLocalPackageMetadata("author", '{"name":"Ada Lovelace","email":"ada@example.test"}')).toEqual({
      remove: false, value: {name: "Ada Lovelace", email: "ada@example.test"},
    })
    expect(parseLocalPackageMetadata("contributors", '["Grace Hopper", {"name":"Katherine Johnson"}]')).toEqual({
      remove: false, value: ["Grace Hopper", {name: "Katherine Johnson"}],
    })
    expect(parsePackagePerson("Contributor", "  Grace Hopper  ")).toBe("Grace Hopper")
    expect(() => parseLocalPackageMetadata("keywords", "widget")).toThrow("must include webwriter-widget")
    expect(() => parseLocalPackageMetadata("contributors", '[{"name":1}]')).toThrow("JSON array of names or person objects")
  })
})

describe("loadLocalPackage", () => {
  it("derives polling paths for the manifest and generated wildcard assets", () => {
    expect(localPackageWatchPaths(JSON.parse(manifest()) as never)).toEqual([
      "package.json", "icon.svg", "dist/demo.js", "dist/demo.css", "snippets/example.html",
    ])
  })

  it("resolves local widget/snippet assets and metadata through the injected URL builder", async () => {
    const result = await loadLocalPackage(nestedDirectory({
      files: {"package.json": manifest({"./preview": "./preview.webp", "./preview/de": "./assets/preview-de.mp4"}), "icon.svg": "icon"},
      directories: {
        dist: {files: {"demo.js": "bundle", "demo.css": "style"}},
        snippets: {files: {"example.html": "<p>Example</p>"}},
      },
    }), {urlFor, locale: "en"})

    expect(result.warnings).toEqual([])
    expect(result.package).toMatchObject({
      name: "@local/demo",
      label: "Demo",
      iconUrl: "http://local.test/pkg/icon.svg",
      scripts: ["http://local.test/pkg/dist/demo.js"],
      styles: ["http://local.test/pkg/dist/demo.css"],
    })
    expect(result.package.members).toEqual(expect.arrayContaining([
      expect.objectContaining({kind: "widget", scriptUrl: "http://local.test/pkg/dist/demo.js", styleUrl: "http://local.test/pkg/dist/demo.css"}),
      expect.objectContaining({kind: "snippet", htmlUrl: "http://local.test/pkg/snippets/example.html"}),
    ]))
    expect(packagePreviewCandidates(result.package, "de-CH")).toEqual([
      {kind: "video", url: urlFor("assets/preview-de.mp4")},
      {kind: "image", url: urlFor("preview.webp")},
    ])
  })

  it("uses browser, then import, then default export targets", async () => {
    const result = await loadLocalPackage(nestedDirectory({
      files: {"package.json": manifest({"./widgets/demo-widget.*": {browser: "./dist/browser.*", import: "./dist/import.*", default: "./dist/default.*"}}), "icon.svg": "icon"},
      directories: {dist: {files: {"browser.js": "bundle"}}},
    }), {urlFor})
    expect(result.package.scripts).toEqual(["http://local.test/pkg/dist/browser.js"])
  })

  it.each([true, false])("keeps a widget loadable with a present or missing icon (present=%s)", async present => {
    const result = await loadLocalPackage(nestedDirectory({
      files: {"package.json": manifest({"./widgets/demo-widget.icon.svg": "./assets/demo.svg"}), "icon.svg": "package icon"},
      directories: {
        assets: {files: present ? {"demo.svg": "widget icon"} : {}},
        dist: {files: {"demo.js": "bundle"}},
        snippets: {files: {"example.html": "<p>Example</p>"}},
      },
    }), {urlFor})
    expect(result.package.members.find(member => member.tagName === "demo-widget")?.iconUrl)
      .toBe(urlFor(present ? "assets/demo.svg" : "icon.svg"))
    expect(result.warnings).toEqual(present ? [] : [expect.objectContaining({code: "missing-export", path: "assets/demo.svg"})])
  })

  it.each([true, false])("loads a package layout with an optional SVG preview (present=%s)", async present => {
    const definition = JSON.parse(manifest({"./layouts/demo.svg": "./assets/demo.svg"}))
    definition.editingConfig["./widgets/demo-widget"].layout = {preview: "./layouts/demo.svg"}
    const result = await loadLocalPackage(nestedDirectory({
      files: {"package.json": JSON.stringify(definition), "icon.svg": "icon"},
      directories: {
        assets: {files: present ? {"demo.svg": "<svg/>"} : {}},
        dist: {files: {"demo.js": "bundle"}},
        snippets: {files: {"example.html": "<p>Example</p>"}},
      },
    }), {urlFor})
    expect(result.package.members.find(member => member.tagName === "demo-widget")?.layoutPreviewUrl)
      .toBe(present ? urlFor("assets/demo.svg") : undefined)
    expect(result.warnings).toEqual(present ? [] : [expect.objectContaining({code: "missing-export", path: "assets/demo.svg"})])
  })

  it("reports a missing configured bundle while returning usable metadata", async () => {
    const result = await loadLocalPackage(directory({files: {"package.json": manifest(), "icon.svg": "icon"}}), {urlFor})
    expect(result.package.members).toEqual([])
    expect(result.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({code: "missing-export", path: "dist/demo.js"}),
      expect.objectContaining({code: "missing-bundle"}),
    ]))
  })

  it("keeps inline config when optional external editing config is missing", async () => {
    const result = await loadLocalPackage(nestedDirectory({
      files: {"package.json": manifest({"./editing-config.json": "./config/editing-config.json"}), "icon.svg": "icon"},
      directories: {dist: {files: {"demo.js": "bundle"}}},
    }), {urlFor})
    expect(result.package.members).toEqual(expect.arrayContaining([expect.objectContaining({label: "Inline demo"})]))
    expect(result.warnings).toEqual(expect.arrayContaining([expect.objectContaining({code: "editing-config-unavailable"})]))
  })

  it("derives local badges and snippet icons from the same package metadata as the registry", async () => {
    const definition = {
      ...JSON.parse(manifest({
        "./widgets/demo-widget.icon.svg": "./demo.svg",
        "./snippets/override.html": "./custom.html",
        "./widgets/demo-custom.icon.svg": "./custom.svg",
        "./tests/demo.*": {browser: "./test.*"},
        "./editing-config.json": "./config.json",
      })),
      keywords: ["webwriter-widget", "widget-conceptual"], customElements: "./elements.json",
    }
    const source = nestedDirectory({
      files: {
        "package.json": JSON.stringify(definition), "test.js": "", "demo.svg": "", "custom.svg": "",
        "custom.html": "<demo-widget></demo-widget>",
        "config.json": JSON.stringify({"./widgets/demo-widget.*": {sharedData: true, content: "text*"}, "./snippets/override": {iconWidget: "demo-custom"}}),
        "elements.json": JSON.stringify({modules: [{declarations: [{tagName: "demo-widget", effects: [{attribute: "text-from"}]}]}]}),
      },
      directories: {
        dist: {files: {"demo.js": ""}},
        snippets: {files: {"example.html": '<demo-widget></demo-widget><script type="application/json" class="snippet-localization">{}</script>'}},
      },
    })
    const {package: pkg} = await loadLocalPackage(source, {urlFor})
    expect(pkg.members.filter(member => member.kind === "snippet").map(member => member.iconUrl)).toEqual([urlFor("demo.svg"), urlFor("custom.svg")])
    expect(pkg.manifest?.keywords).toEqual(definition.keywords)
    expect(pkg.keywords.sort()).toEqual([...definition.keywords, "widget-has-content", "widget-reactive", "widget-shareable", "widget-testable"].sort())
    expect(localPackageWatchPaths(pkg.manifest)).toContain("elements.json")
  })

  it("rejects a missing and malformed manifest explicitly", async () => {
    await expect(loadLocalPackage(directory({files: {}}), {urlFor})).rejects.toMatchObject({code: "missing-manifest"})
    await expect(loadLocalPackage(directory({files: {"package.json": "{}"}}), {urlFor})).rejects.toMatchObject({code: "invalid-manifest"})
    await expect(loadLocalPackage(directory({files: {"package.json": JSON.stringify({name: "demo", version: "1.0.0"})}}), {urlFor}))
      .rejects.toMatchObject({code: "invalid-manifest"})
    await expect(loadLocalPackage(directory({files: {"package.json": JSON.stringify({name: "@local/demo", version: "next"})}}), {urlFor}))
      .rejects.toMatchObject({code: "invalid-manifest"})
    await expect(loadLocalPackage(directory({files: {"package.json": manifest({"./widgets/unsafe.js": "../outside.js"})}}), {urlFor}))
      .rejects.toMatchObject({code: "invalid-manifest"})
  })

  it("preserves folder permission failures as a recoverable error", async () => {
    const denied: LocalPackageDirectory = {
      getFileHandle: async () => { throw Object.assign(new Error("Denied"), {name: "NotAllowedError"}) },
    }
    await expect(loadLocalPackage(denied, {urlFor})).rejects.toMatchObject({
      code: "manifest-read-failed",
      message: expect.stringContaining("Select the folder again"),
    })
  })
})

describe("local package checks", () => {
  it.each([
    {category: "Media", valid: true},
    {category: "", valid: true},
    {category: {_: "Media", de: "Medien"}, valid: true},
    {category: {_: "Media", de: 42}, valid: false},
    {category: 42, valid: false},
  ])("validates insertion category $category", async ({category, valid}) => {
    const result = await loadLocalPackage(nestedDirectory({
      files: {"package.json": JSON.stringify({
        name: "@local/demo",
        version: "0.1.0",
        exports: {"./snippets/example.html": "./snippets/example.html"},
        editingConfig: {"./snippets/example": {category}},
      })},
      directories: {snippets: {files: {"example.html": "<p>Example</p>"}}},
    }), {urlFor})

    expect(result.warnings).toEqual(valid ? [] : [expect.objectContaining({
      code: "invalid-editing-option", path: "./snippets/example", message: expect.stringContaining("category"),
    })])
    expect(result.package.members[0].editingConfig?.category).toEqual(category)
  })

  it.each([true, false, "yes", 1, null])("validates sharedData=%s without interrupting package loading", async sharedData => {
    const result = await loadLocalPackage(nestedDirectory({
      files: {"package.json": JSON.stringify({
        name: "@local/demo",
        version: "0.1.0",
        exports: {"./widgets/demo-widget.js": "./dist/demo.js"},
        editingConfig: {"./widgets/demo-widget": {sharedData}},
      })},
      directories: {dist: {files: {"demo.js": "bundle"}}},
    }), {urlFor})

    expect(result.package.name).toBe("@local/demo")
    expect(result.warnings).toEqual(typeof sharedData === "boolean" ? [] : [expect.objectContaining({
      code: "invalid-editing-option",
      path: "./widgets/demo-widget",
      message: expect.stringContaining("sharedData"),
    })])
  })

  it.each([
    {excludedDescendants: ["demo-widget", "table"], valid: true},
    {excludedDescendants: [], valid: true},
    {excludedDescendants: "demo-widget", valid: false},
    {excludedDescendants: ["div > table"], valid: false},
  ])("validates descendant exclusions $excludedDescendants", async ({excludedDescendants, valid}) => {
    const result = await loadLocalPackage(nestedDirectory({
      files: {"package.json": JSON.stringify({
        name: "@local/demo",
        version: "0.1.0",
        exports: {"./widgets/demo-widget.js": "./dist/demo.js"},
        editingConfig: {"./widgets/demo-widget": {excludedDescendants}},
      })},
      directories: {dist: {files: {"demo.js": "bundle"}}},
    }), {urlFor})

    expect(result.warnings).toEqual(valid ? [] : [expect.objectContaining({
      code: "invalid-editing-option", message: expect.stringContaining("excludedDescendants"),
    })])
    if(valid) expect(result.package.members[0].editingConfig?.excludedDescendants).toEqual(excludedDescendants)
  })

  it("reports editing config the editor would ignore or reject", async () => {
    const result = await loadLocalPackage(nestedDirectory({
      files: {"package.json": JSON.stringify({
        name: "@local/demo",
        version: "0.1.0",
        exports: {"./widgets/demo-widget.*": "./dist/demo.*", "./widgets/nohyphen.js": "./dist/plain.js"},
        editingConfig: {
          "./widgets/demo-widget": {content: "p+ (", inline: "yes", selectable: true},
          "./widgets/missing": {label: "Missing"},
        },
      })},
      directories: {dist: {files: {"demo.js": "bundle", "plain.js": "bundle"}}},
    }), {urlFor})
    expect(result.warnings.map(({code, path}) => [code, path])).toEqual([
      ["invalid-editing-option", "./widgets/demo-widget"],
      ["unknown-editing-option", "./widgets/demo-widget"],
      ["unmatched-editing-config", "./widgets/missing"],
      ["invalid-widget", "demo-widget"],
      ["invalid-widget", "nohyphen"],
    ])
    expect(result.warnings.find(warning => warning.path === "demo-widget")?.message).toContain("content expression")
  })
})

describe("readLocalPackageReadme", () => {
  it("reads the current README and reflects edits without caching", async () => {
    const files = {"README.md": "one\ntwo\nthree"}
    const root = directory({files})
    const options = {packageName: "@local/demo", version: "0.1.0", startLine: 2, lineCount: 1}

    await expect(readLocalPackageReadme(root, options)).resolves.toMatchObject({
      source: "local",
      packageName: "@local/demo",
      version: "0.1.0",
      status: "available",
      path: "README.md",
      markdown: "two",
      startLine: 2,
      endLine: 2,
      totalLines: 3,
    })
    files["README.md"] = "updated"
    await expect(readLocalPackageReadme(root, {...options, startLine: 1})).resolves.toMatchObject({markdown: "updated", startLine: 1, endLine: 1})
  })

  it("reports missing documentation explicitly and honors cancellation", async () => {
    await expect(readLocalPackageReadme(directory({files: {}}), {
      packageName: "@local/demo", version: "0.1.0",
    })).resolves.toMatchObject({source: "local", status: "unavailable", reason: "not-found"})
    const controller = new AbortController()
    controller.abort()
    await expect(readLocalPackageReadme(directory({files: {"README.md": "text"}}), {
      packageName: "@local/demo", version: "0.1.0", signal: controller.signal,
    })).rejects.toMatchObject({name: "AbortError"})
  })

  it("rejects an oversized local README before reading its body", async () => {
    let read = false
    const root: LocalPackageDirectory = {
      getFileHandle: async (name: string) => {
        if(name !== "README.md") throw new Error(`Missing ${name}`)
        return {getFile: async () => ({
          size: PACKAGE_DOCUMENTATION_MAX_BYTES + 1,
          text: async () => { read = true; return "unavailable" },
        })}
      },
    }
    await expect(readLocalPackageReadme(root, {packageName: "@local/demo", version: "0.1.0"}))
      .resolves.toMatchObject({status: "unavailable", reason: "too-large"})
    expect(read).toBe(false)
  })

  it("pages through an excessively long local README line", async () => {
    const root = directory({files: {"README.md": "x".repeat(PACKAGE_DOCUMENTATION_MAX_CHARS + 1)}})
    const first = await readLocalPackageReadme(root, {
      packageName: "@local/demo", version: "0.1.0",
    })
    expect(first).toMatchObject({status: "available", next: {startLine: 1, lineOffset: PACKAGE_DOCUMENTATION_MAX_CHARS}})
    if(first.status === "available" && first.next) {
      await expect(readLocalPackageReadme(root, {packageName: "@local/demo", version: "0.1.0", ...first.next}))
        .resolves.toMatchObject({status: "available", markdown: "x"})
    }
  })

  it("validates split editing-config options without throwing or warning on block, self, and line", () => {
    const contents = {
      members: [
        {member: {kind: "widget", exportName: "./widgets/w-self", tagName: "w-self", editingConfig: {split: "self", isolating: false}}},
        {member: {kind: "widget", exportName: "./widgets/w-line", tagName: "w-line", editingConfig: {split: "line"}}},
        {member: {kind: "widget", exportName: "./widgets/w-block", tagName: "w-block", editingConfig: {split: "block"}}},
      ],
    } as unknown as PackageContents
    expect(editingConfigWarnings({
      "./widgets/w-self": {split: "self", isolating: false},
      "./widgets/w-line": {split: "line"},
      "./widgets/w-block": {split: "block"},
    }, contents)).toEqual([])
    expect(editingConfigWarnings({
      "./widgets/w-self": {split: "invalid" as never},
    }, contents)).toEqual([expect.objectContaining({code: "invalid-editing-option", path: "./widgets/w-self"})])
  })

  it("accepts named editable slots on widgets with a content expression", () => {
    const metadata = {name: "@local/demo", version: "0.1.0", exports: {
      "./widgets/demo-widget.js": "./widget.js", "./snippets/demo.html": "./demo.html",
    }}
    const key = "./widgets/demo-widget"
    const editingConfig = {[key]: {content: "flow+", editableSlots: ["front", "back"]}}
    const contents = packageContents(metadata, editingConfig, urlFor, undefined, "en")
    expect(editingConfigWarnings(editingConfig, contents)).toEqual([])
    expect(editingConfigWarnings({
      [key]: {editableSlots: ["front"]},
      "./snippets/demo": {content: "flow+", editableSlots: ["back"]},
    }, contents).map(({message}) => message)).toEqual([
      expect.stringContaining("requires a widget 'content' expression"),
      expect.stringContaining("requires a widget 'content' expression"),
    ])
    expect(editingConfigWarnings({[key]: {content: "flow+", editableSlots: [""]}}, contents)).toEqual([
      expect.objectContaining({code: "invalid-editing-option", path: key}),
    ])
  })

  it("validates snippet dependencies and full compatible host export names", () => {
    const editingConfig: PackageEditingConfig = {
      "./widgets/demo-widget": {compatibleSnippets: {category: "Interact"}, equivalentTo: ["@webwriter/tasks/widgets/webwriter-task"]},
      "./snippets/demo": {dependencies: ["@webwriter/scale"], compatibleHosts: ["@webwriter/tasks/widgets/webwriter-task"]},
    }
    const metadata = {name: "@local/demo", version: "0.1.0", optionalDependencies: {
      "@webwriter/tasks": "^1.0.0", "@webwriter/scale": "^2.0.0",
    }, exports: {"./widgets/demo-widget.js": "./widget.js", "./snippets/demo.html": "./demo.html"}}
    const contents = packageContents(metadata, editingConfig, urlFor, undefined, "en")
    expect(editingConfigWarnings(editingConfig, contents, metadata)).toEqual([])
    expect(editingConfigWarnings({
      "./widgets/demo-widget": {dependencies: ["@webwriter/scale"]},
      "./snippets/demo": {dependencies: ["@webwriter/missing"], compatibleHosts: ["@webwriter/tasks"]},
    }, contents, metadata).map(({message}) => message)).toEqual([
      expect.stringContaining("cannot declare 'dependencies'"),
      expect.stringContaining("@webwriter/missing in optionalDependencies"),
      expect.stringContaining("invalid value for 'compatibleHosts'"),
    ])
  })
})
