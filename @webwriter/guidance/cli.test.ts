// @vitest-environment node
import {spawnSync} from "node:child_process"
import {closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {fileURLToPath} from "node:url"
import {expect, it} from "vitest"

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url))
const docs = new URL("../domeditor/docs/widgets/", import.meta.url)

// The CLI redirects long guides to a temporary file when stdout is a pipe.
// Redirect it explicitly here so every test can inspect the complete Markdown.
function retrieve(ids: string) {
  const directory = mkdtempSync(join(tmpdir(), "webwriter-guidance-test-"))
  const path = join(directory, "guides.md")
  const output = openSync(path, "w")
  try {
    const result = spawnSync(process.execPath, [cli, "retrieve", ids], {stdio: ["ignore", output, "pipe"]})
    expect(result.status).toBe(0)
    return readFileSync(path, "utf8")
  }
  finally {
    closeSync(output)
    rmSync(directory, {recursive: true, force: true})
  }
}

function run(...args: string[]) {
  return spawnSync(process.execPath, [cli, ...args], {encoding: "utf8"})
}

it.each([
  ["widget package exports", "reference/distribution"],
  ["participant data scopes", "guides/sharing"],
  ["optionschange", "reference/options"],
  ["withWidgetRuntime", "reference/adapters"],
])("finds %s in the WebWriter documentation", (query, id) => {
  const result = run("search", query)

  expect(result.status).toBe(0)
  expect(JSON.parse(result.stdout)[0]).toEqual({id, description: expect.any(String)})
})

it("lists distinct documentation paths and omits example files", () => {
  const result = run("list")

  expect(result.status).toBe(0)
  const ids = JSON.parse(result.stdout).map(({id}) => id)
  expect(ids).toEqual(expect.arrayContaining(["index", "guides/index", "reference/index"]))
  expect(new Set(ids).size).toBe(ids.length)
  expect(ids.some(id => id.startsWith("examples/"))).toBe(false)
  expect(ids.some(id => id.startsWith("reference/.shared/"))).toBe(false)
})

it("keeps the task categories and all guide links in the offline guide index", () => {
  const markdown = retrieve("guides/index")
  const sections = markdown.split(/^## /m).slice(1)
  expect(sections.map(section => section.split("\n")[0])).toEqual([
    "Authoring", "Presentation", "State and participation", "Build and distribution",
  ])
  expect(sections[0]).toContain("[Support editing](editing.md)")
  expect(retrieve("guides/editing")).toContain("## Configure the drawer")
  expect(sections[2]).toContain("[Make data reactive](reactivity.md)")
  const guides = sections.map(section => Array.from(section.matchAll(/\]\(([\w-]+)\.md\)/g), match => match[1]))
  expect(guides.map(group => group.length)).toEqual([4, 4, 4, 4])
  expect(new Set(guides.flat()).size).toBe(16)
  const listed = JSON.parse(run("list").stdout).map(({id}) => id)
    .filter(id => id.startsWith("guides/") && id !== "guides/index")
  expect(listed.sort()).toEqual(guides.flat().map(name => `guides/${name}`).sort())
  expect(markdown).not.toContain("<!-- widget-capabilities -->")
})

it("groups the reference pages by topic in the offline index", () => {
  const sections = retrieve("reference/index").split(/^## /m).slice(1)
  expect(sections.map(section => [
    section.split("\n")[0],
    Array.from(section.matchAll(/\]\(([\w-]+)\.md\)/g), match => match[1]),
  ])).toEqual([
    ["Package and document structure", ["distribution", "keywords", "editing-configuration", "content-expressions"]],
    ["Editor integration", ["runtime", "options", "styling"]],
    ["Data and connections", ["connections", "data", "aggregated-view", "standalone"]],
    ["Tools and libraries", ["adapters", "build-test", "guidance"]],
  ])
})

it("includes the matching permission examples on the public reference pages", () => {
  for(const [id, example] of [["reference/lit", "@webwriter/lit/permissions"], ["reference/adapters", "@webwriter/widget/permissions"]]) {
    const markdown = retrieve(id)
    expect(markdown).toContain("### Permissions")
    expect(markdown).toContain(example)
    expect(markdown).toContain("permission: true")
    expect(markdown).not.toContain("<!-- include:.shared/")
  }
})

it("retrieves the Markdown for multiple IDs in order", () => {
  const ids = ["reference/distribution", "guides/migrations"]
  expect(retrieve(ids.join(","))).toBe(ids.map(id => {
    const markdown = readFileSync(new URL(`${id}.md`, docs), "utf8")
    return `--- docs/widgets/${id}.md ---\n\n${markdown.trimEnd()}\n`
  }).join("\n"))
})

it("returns an empty search and rejects paths outside the catalog", () => {
  const search = run("search", "quasar zxqv")
  expect(search.status).toBe(0)
  expect(JSON.parse(search.stdout)).toEqual([])

  const retrieve = run("retrieve", "../package.json")
  expect(retrieve.status).toBe(1)
  expect(retrieve.stderr).toContain("Unknown documentation ID")
  expect(retrieve.stdout).toBe("")
})

it("lists the documentation badges with retrievable guides", () => {
  const result = run("badges")
  expect(result.status).toBe(0)
  const catalog = JSON.parse(result.stdout)
  const mapping = JSON.parse(readFileSync(new URL("../domeditor/src/widget-keywords.json", import.meta.url), "utf8"))
  const guideIds = new Set(JSON.parse(run("list").stdout).map(({id}) => id))

  expect(catalog.map(({keyword}) => keyword)).toEqual(Object.keys(mapping.badges))
  for(const [id, keywords] of Object.entries<string[]>(mapping.guides)) {
    const guide = `guides/${id}`
    expect(guideIds.has(guide), guide).toBe(true)
    expect(catalog.filter(entry => entry.guides.includes(guide)).map(({keyword}) => keyword).sort())
      .toEqual([...keywords].sort())
  }
})

it("resolves manifest badges without losing format, language, or version values", () => {
  const directory = mkdtempSync(join(tmpdir(), "widget manifest "))
  try {
    const manifest = join(directory, "package.json")
    writeFileSync(manifest, JSON.stringify({keywords: [
      "widget-online-use", "widget-convertible-to-image/svg+xml", "widget-lang-en-US",
      "widget-migrates-from-1.2.0-RC.1", "widget-lang-fr-CA", "widget-lang-en-US",
      "widget-online", "custom-keyword", "widget-convertible-from-.puml",
    ]}))
    const result = run("badges", manifest)
    expect(result.status).toBe(0)
    expect(result.stderr).toBe("")
    expect(JSON.parse(result.stdout).map(({keyword, guides}) => [keyword, guides])).toEqual([
      ["widget-online-use", ["guides/libraries"]],
      ["widget-convertible-to-image/svg+xml", ["guides/conversions"]],
      ["widget-lang-en-US", ["guides/localization"]],
      ["widget-migrates-from-1.2.0-RC.1", ["guides/migrations"]],
      ["widget-lang-fr-CA", ["guides/localization"]],
      ["widget-online", ["guides/libraries"]],
      ["widget-convertible-from-.puml", ["guides/conversions"]],
    ])
  }
  finally {
    rmSync(directory, {recursive: true})
  }
})

it("infers manifest badges from exports and declarations without importing the widget", () => {
  const directory = mkdtempSync(join(tmpdir(), "widget metadata "))
  try {
    const manifest = join(directory, "package.json")
    writeFileSync(manifest, JSON.stringify({
      keywords: ["webwriter-widget", "widget-responsive"],
      exports: {
        "./tests/demo.*": {browser: "./test.*"}, "./widgets/ww-poll.js": "./poll.js",
        "./editing-config.json": {default: "./config.json"}, "./custom-elements.json": "./elements.json",
      },
      editingConfig: {"./widgets/ww-poll": {sharedData: true}},
    }))
    writeFileSync(join(directory, "config.json"), JSON.stringify({"./widgets/ww-poll.js": {sharedData: false, content: "p+"}}))
    writeFileSync(join(directory, "elements.json"), JSON.stringify({modules: [{declarations: [
      {tagName: "ww-poll", members: [{kind: "field", name: "options"}], signals: [{name: "votes"}]},
    ]}]}))
    const result = run("badges", manifest)
    expect(result.status).toBe(0)
    const badges = JSON.parse(result.stdout)
    expect(badges.find(({keyword}) => keyword === "widget-configurable").guides).toEqual(["guides/editing"])
    expect(badges.map(({keyword}) => keyword).sort()).toEqual([
      "webwriter-widget", "widget-configurable", "widget-has-content", "widget-reactive",
      "widget-responsive", "widget-shareable", "widget-testable",
    ])
  }
  finally {
    rmSync(directory, {recursive: true})
  }
})

it("reports unknown and malformed keywords and invalid ISCED codes, and keeps the valid badges", () => {
  const directory = mkdtempSync(join(tmpdir(), "widget manifest "))
  try {
    const manifest = join(directory, "package.json")
    writeFileSync(manifest, JSON.stringify({keywords: [
      "widget-reactive", "widget-reactiv", "widget-lang-", "widget-lang-en-US", "widget-convertible-to-", "widget-convertible-to-.jff",
      "widget-convertible-to-image/", "widget-migrates-from-1.2", "isced2011-6", "isced2011-654", "isced2011-x",
      "iscedf2013-0613", "iscedf2013-0699", "iscedf2013-6", "ISCEDF2013-06", "quiz",
    ]}))
    const result = run("badges", manifest)
    expect(result.status).toBe(1)
    expect(JSON.parse(result.stdout).map(({keyword, label}) => [keyword, label])).toEqual([
      ["widget-reactive", "Reactive"],
      ["widget-lang-en-US", "Content languages"],
      ["widget-convertible-to-.jff", "Converts to"],
      ["isced2011-6", "Bachelor's or equivalent level"],
      ["isced2011-654", "Bachelor's or equivalent level"],
      ["iscedf2013-0613", "Software and applications development and analysis"],
      ["ISCEDF2013-06", "Information and Communication Technologies"],
    ])
    const problems = result.stderr.trim().split("\n")
    expect(problems.map(line => line.match(/^"([^"]+)"/)?.[1])).toEqual([
      "widget-reactiv", "widget-lang-", "widget-convertible-to-", "widget-convertible-to-image/", "widget-migrates-from-1.2",
      "isced2011-x", "iscedf2013-0699", "iscedf2013-6",
    ])
    expect(problems[1]).toContain("BCP 47")
    expect(problems[6]).toContain("code list")
  }
  finally {
    rmSync(directory, {recursive: true})
  }
})

it("lists every ISCED code of the keyword data in the keyword reference", () => {
  const {isced} = JSON.parse(readFileSync(new URL("../domeditor/src/widget-keywords.json", import.meta.url), "utf8"))
  const page = readFileSync(new URL("reference/keywords.md", docs), "utf8")
  for(const [code, name] of [...Object.entries<string>(isced.levels), ...Object.entries<string>(isced.fields)]) {
    expect(page, code).toMatch(new RegExp(`\\| \`${code}\` \\| [*]*${name.replace(/[()]/g, "\\$&")}[*]* \\|`))
  }
})
