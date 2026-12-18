import test from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {build} from "esbuild"
import {shoelaceTheme} from "./scripts/shoelace.mjs"

test("the published stylesheet contains both Shoelace palettes and leaves color-scheme to the document", () => {
  const css = readFileSync(new URL("./shoelace.css", import.meta.url), "utf8")
  assert.equal(css, shoelaceTheme())
  assert.doesNotMatch(css, /\bcolor-scheme\s*:/)
  assert.match(css, /--sl-color-neutral-0: hsl\(/)
  assert.match(css, /--sl-color-neutral-0: light-dark\(hsl\(.+?\), hsl\(/)
  assert.match(css, /--sl-shadow-small: 0 1px 2px light-dark\(/)
  assert.match(css, /\.sl-scroll-lock/)
})

test("a widget can bundle the stylesheet alone", async () => {
  const {outputFiles} = await build({
    stdin: {contents: 'import "@webwriter/lit/shoelace.css"', resolveDir: import.meta.dirname},
    bundle: true, format: "esm", outdir: "dist", write: false
  })
  const css = outputFiles.find(file => file.path.endsWith(".css"))
  assert.match(css.text, /--sl-color-sky-600: light-dark\(/)
  assert.equal(outputFiles.find(file => file.path.endsWith(".js")).text.trim(), "")
})
