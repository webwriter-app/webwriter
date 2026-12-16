import { describe, expect, it, vi } from "vitest"
import { buildDistributionReaderSources, distributionReaderPlugin } from "./distribution-reader-plugin.mjs"

const expectedSources = ["core", "insert"]

async function loadSources() {
  const watchFile = vi.fn()
  const sources = await buildDistributionReaderSources(watchFile)
  return {sources, watchFile}
}

describe("distribution reader bundles", () => {
  it("builds separate self-contained sources without host UI references", async () => {
    const { sources, watchFile } = await loadSources()
    expect(Object.keys(sources)).toEqual(expectedSources)
    for (const [name, source] of Object.entries(sources)) {
      expect(source.startsWith(name === "core" ? "var distributionReader=(()=>{" : "var distributionAction=(()=>{"), name).toBe(true)
      expect(source, name).not.toMatch(/^\s*import\s/m)
      expect(source, name).not.toMatch(/editor-entry|app-settings|domeditor-toolbox|domeditor-ribbon/i)
    }
    expect(watchFile).toHaveBeenCalledWith(expect.stringMatching(/src\/domeditor-core\.ts$/))
    expect(watchFile).toHaveBeenCalledWith(expect.stringMatching(/src\/editor\.css$/))
    expect(watchFile).toHaveBeenCalledWith(expect.stringMatching(/themes\/base\.css$/))
    expect(watchFile).toHaveBeenCalledWith(expect.stringMatching(/src\/features\/selection\.ts$/))
    expect(watchFile).toHaveBeenCalledWith(expect.stringMatching(/src\/features\/manipulation\.ts$/))
    for (const component of ["mark-controls", "element-toolbox", "element-style-editor", "ribbon-drawer", "ribbon-button", "ribbon-menu", "ribbon-combobox"]) {
      expect(watchFile).toHaveBeenCalledWith(expect.stringContaining("/src/components/" + component + ".ts"))
    }
    expect(watchFile).not.toHaveBeenCalledWith(expect.stringMatching(/src\/(?:domeditor|serialization|app-settings)\.ts$/))
    expect(watchFile).not.toHaveBeenCalledWith(expect.stringMatching(/src\/components\/(?:toolbox|editing-controls|distribution-controls)\.ts$/))
    expect(watchFile).not.toHaveBeenCalledWith(expect.stringMatching(/@webwriter\/lit\/index\.js$/))
    expect(watchFile).not.toHaveBeenCalledWith(expect.stringMatching(/\/es-module-lexer\//))
    expect(sources.core.length).toBeGreaterThan(10_000)
    expect(watchFile).toHaveBeenCalledWith(expect.stringMatching(/src\/distribution-reader\.ts$/))
    expect(watchFile).toHaveBeenCalledWith(expect.stringMatching(/src\/distribution-reader-actions\.ts$/))
  })

  it("omits the discarded text, size and movement dialogs from every permission module", async () => {
    const { sources } = await loadSources()
    for(const source of Object.values(sources)) expect(source).not.toMatch(/Apply size|Width \(px\)|Height \(px\)|Element CSS declarations|Edit text|Move earlier|Move later/)
  })

  it("bundles the WebWriter editing engine separately for opaque example previews", async () => {
    const plugin = distributionReaderPlugin()
    const watchFile = vi.fn()
    const id = plugin.resolveId("virtual:live-example-editing")
    const output = await plugin.load.call({addWatchFile: watchFile}, id)
    const source = JSON.parse(output.slice("export default ".length))
    expect(source).toMatch(/^var __liveExampleEditing=\(\(\)=>\{/)
    expect(source).toContain("live-example-editing")
    expect(source).not.toContain("WebWriter editing")
    expect(source).not.toMatch(/^\s*import\s/m)
    expect(watchFile).toHaveBeenCalledWith(expect.stringMatching(/src\/domeditor-core\.ts$/))
    expect(watchFile).toHaveBeenCalledWith(expect.stringMatching(/src\/live-example-editing\.ts$/))
  })
})
