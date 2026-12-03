// @vitest-environment happy-dom
import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises"
import {tmpdir} from "node:os"
import {join} from "node:path"
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {checkWidgetPackages, recheckWidgetPackages, type CheckIssue} from "./checks"
import {parseBody} from "./document-checks"
import {evaluationPackageLoader} from "./local-package"

let widgets: string
beforeEach(async () => { widgets = await mkdtemp(join(tmpdir(), "webwriter-eval-packages-")) })
afterEach(async () => { await rm(widgets, {recursive: true, force: true}) })

async function widgetPackage(folder: string, slug: string, manifestPath: string) {
  const root = join(widgets, folder), name = `@eval/${slug}`, tagName = `ww-${slug}`
  await mkdir(join(root, "docs"), {recursive: true})
  await writeFile(join(root, "package.json"), JSON.stringify({
    name, version: "1.0.0", exports: {
      [`./widgets/${tagName}.js`]: "./widget.js",
      "./custom-elements.json": manifestPath,
    },
  }))
  await writeFile(join(root, manifestPath), JSON.stringify({schemaVersion: "1.0.0", modules: [{
    kind: "javascript-module", path: "widget.js", declarations: [{kind: "class", name: "Widget", tagName, attributes: []}],
    exports: [{kind: "custom-element-definition", name: tagName, declaration: {name: "Widget", module: "widget.js"}}],
  }]}))
}

describe("saved evaluation widget checks", () => {
  it("rechecks the recorded packages and retains setup and document findings", async () => {
    await widgetPackage("installed/alpha", "alpha", "./docs/elements.json")
    await widgetPackage("catalog-added", "beta", "./custom-elements.json")
    const loadPackage = evaluationPackageLoader(widgets)
    const packages = await Promise.all([loadPackage("installed/alpha"), loadPackage("catalog-added")])
    const html = '<body lang="de"><ww-alpha unknown="1"></ww-alpha><ww-beta invalid="2"></ww-beta></body>'
    const setup = {kind: "setup", message: "An earlier turn did not apply."} as const
    const document = {kind: "accessibility", message: "An image is missing alternative text."} as const
    const checks: CheckIssue[] = [setup, {kind: "value", message: "Outdated widget finding."}, document]
    const load = vi.fn(loadPackage)
    const rechecked = await recheckWidgetPackages({html, checks, locale: "de", checkedPackages: packages.map(pkg => pkg.source)}, load)
    const fresh = await checkWidgetPackages(parseBody(html), packages)

    expect(load.mock.calls).toEqual([["installed/alpha", "de"], ["catalog-added", "de"]])
    expect(fresh).toEqual([
      {kind: "attribute", message: expect.stringContaining('<ww-alpha> has no attribute "unknown"')},
      {kind: "attribute", message: expect.stringContaining('<ww-beta> has no attribute "invalid"')},
    ])
    expect(rechecked).toEqual([setup, ...fresh, document])
  })

  it("distinguishes older records from a recorded empty package list", async () => {
    const checks = [{kind: "address" as const, message: "An unknown URL was added."}]
    const record = {html: "<p>Document</p>", checks}
    const load = vi.fn(evaluationPackageLoader(widgets))
    expect(await recheckWidgetPackages(record, load)).toBeNull()
    expect(await recheckWidgetPackages({...record, checkedPackages: []}, load)).toEqual(checks)
    expect(load).not.toHaveBeenCalled()
  })

  it("rejects a checkout whose package version differs from the saved attempt", async () => {
    await widgetPackage("existing", "existing", "./custom-elements.json")
    const record = {html: "<ww-existing></ww-existing>", checks: [],
      checkedPackages: [{folder: "existing", name: "@eval/existing", version: "2.0.0"}]}
    await expect(recheckWidgetPackages(record, evaluationPackageLoader(widgets))).rejects.toThrow("Expected @eval/existing@2.0.0")
  })
})
