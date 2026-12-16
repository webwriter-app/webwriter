// @vitest-environment node
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from "node:fs"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {createLogger, createServer} from "vite"
import {afterEach, expect, it} from "vitest"
import {componentLicensesPlugin} from "./component-licenses.mjs"

let directory
afterEach(() => {if(directory) rmSync(directory, {recursive: true, force: true})})

function fixture() {
  directory = mkdtempSync(join(tmpdir(), "component-licenses-"))
  const app = join(directory, "app")
  mkdirSync(app)
  const manifest = join(app, "package.json")
  writeFileSync(manifest, JSON.stringify({dependencies: {"@test/runtime": "*"}, devDependencies: {tool: "*"}}))
  function pkg(name, data, files) {
    const root = join(directory, "node_modules", name)
    mkdirSync(root, {recursive: true})
    writeFileSync(join(root, "package.json"), JSON.stringify({name, version: "1.2.3", ...data}))
    for(const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text)
  }
  pkg("@test/runtime", {license: "MIT", exports: "./index.js", dependencies: {transitive: "*"}}, {
    "LICENSE.md": "Full runtime license <copyright>\nPermission granted.",
    "NOTICE.txt": "Runtime notice.",
  })
  pkg("tool", {licenses: [{type: "BSD-3-Clause"}]}, {COPYING: "Full tool license."})
  pkg("transitive", {license: "MIT"}, {LICENSE: "Transitive license."})
  const plugin = componentLicensesPlugin(manifest)
  const watched = []
  const warnings = []
  const context = {addWatchFile: path => watched.push(path), warn: message => warnings.push(message)}
  const load = () => plugin.load.call(context, plugin.resolveId("virtual:component-licenses"))
  return {manifest, plugin, load, watched, warnings}
}

it("bundles complete direct runtime and development license texts and notices from hoisted packages", () => {
  const {load, watched, plugin, manifest} = fixture()
  const result = load()
  const text = JSON.parse(result.slice("export default ".length))
  expect(text).toContain("@test/runtime 1.2.3 (MIT)")
  expect(text).toContain("Full runtime license <copyright>\nPermission granted.")
  expect(text).toContain("Runtime notice.")
  expect(text).toContain("tool 1.2.3 (BSD-3-Clause)")
  expect(text).toContain("Full tool license.")
  expect(text).not.toContain("transitive")
  expect(watched).toContain(manifest)
  expect(watched).toContain(join(directory, "node_modules/@test/runtime/LICENSE.md"))
  expect(plugin.resolveId("unrelated")).toBeUndefined()
  expect(plugin.load("unrelated")).toBeUndefined()
})

it("reads changed dependency manifests instead of retaining an outdated list", () => {
  const {manifest, load} = fixture()
  load()
  writeFileSync(manifest, JSON.stringify({dependencies: {tool: "*"}}))
  expect(load()).toContain("Full tool license.")
  expect(load()).not.toContain("@test/runtime")
})

it("serves the license module in Vite when a package ships only a notice", async () => {
  const {plugin, warnings} = fixture()
  rmSync(join(directory, "node_modules/@test/runtime/LICENSE.md"))
  const logger = createLogger("warn")
  logger.warn = message => warnings.push(message)
  const server = await createServer({
    configFile: false, root: join(directory, "app"), plugins: [plugin], customLogger: logger,
    server: {middlewareMode: true, ws: false}, optimizeDeps: {noDiscovery: true},
  })
  try {
    const {code} = await server.transformRequest("virtual:component-licenses")
    expect(warnings).toEqual([expect.stringContaining("Cannot find license text for @test/runtime")])
    expect(warnings[0]).toContain("licenses/@test/runtime.txt")
    expect(code).toContain("@test/runtime 1.2.3 (MIT)")
    expect(code).toContain("Runtime notice.")
    expect(code).toContain("Full tool license.")
  }
  finally { await server.close() }
})

it("includes a checked-in upstream license when a package omits its text", () => {
  const {load, watched, warnings} = fixture()
  rmSync(join(directory, "node_modules/tool/COPYING"))
  const path = join(directory, "app/licenses/tool.txt")
  expect(load()).toContain("tool 1.2.3 (BSD-3-Clause)")
  expect(warnings).toEqual([expect.stringContaining("licenses/tool.txt")])
  warnings.length = 0
  mkdirSync(join(directory, "app/licenses"))
  writeFileSync(path, "Upstream tool license.")
  expect(load()).toContain("Upstream tool license.")
  expect(watched).toContain(path)
  expect(warnings).toEqual([])
})
