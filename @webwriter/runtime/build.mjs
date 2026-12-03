import {createHash} from "node:crypto"
import {mkdir, readFile, writeFile} from "node:fs/promises"
import {resolve} from "node:path"
import {fileURLToPath, pathToFileURL} from "node:url"
import {build} from "esbuild"
import {canvasSnapshotSource} from "../domeditor/scripts/canvas-snapshot-plugin.mjs"
import {readDocumentThemeStyles} from "../domeditor/scripts/document-themes-plugin.mjs"
import {buildDistributionReaderSources} from "../domeditor/scripts/distribution-reader-plugin.mjs"

const projectRoot = fileURLToPath(new URL(".", import.meta.url))
const manifest = new URL("package.json", import.meta.url)
const entries = {
  print: 'import {createLayoutPrint} from "../domeditor/src/document-layout-print.js"; createLayoutPrint(document)',
  canvas: 'import "./canvas.js"',
  "distribution-reader": 'import "./distribution-reader.js"',
  "figure-layout": 'import {createFigureLayout} from "../domeditor/src/figure-layout.js"; createFigureLayout(document)',
  "attribution-reader": 'import "./attribution-reader.js"',
  "image-map-popovers": 'import "../domeditor/src/image-map-reader-runtime.ts"',
  "widget-effects": 'import {mountWidgetEffects} from "../domeditor/src/widget-effects.js"; mountWidgetEffects(document.body)',
  "scoped-registry": 'import "../domeditor/src/scoped-custom-element-registry.js"',
  document: 'import {mountDocument} from "./document.js"; mountDocument(null)',
  "document-references": `
    import {mountDocument} from "./document.js"
    import {formatReferences} from "../domeditor/src/reference-format.ts"
    mountDocument(formatReferences)
  `,
}

// Citation.js supports Node too. Use the browser's fetch in the reader bundle.
const nativeFetch = {
  name: "native-fetch",
  setup(builder) {
    builder.onResolve({filter: /^node-fetch$/}, () => ({path: "native-fetch", namespace: "browser"}))
    builder.onLoad({filter: /.*/, namespace: "browser"}, () => ({
      contents: "export default globalThis.fetch; export const Headers = globalThis.Headers;",
    }))
  },
}

const asset = source => ({source, integrity: `sha384-${createHash("sha384").update(source).digest("base64")}`})

async function buildStylesheets(watch) {
  // Extract the same portable layout CSS the editor inserts into the live DOM.
  const layout = await build({
    stdin: {
      contents: 'export {portableLayoutCSS, slideFragmentStyles} from "../domeditor/src/document-layout.ts"',
      resolveDir: projectRoot,
    },
    absWorkingDir: projectRoot, bundle: true, write: false, metafile: true, platform: "node", format: "esm",
  })
  for(const input of Object.keys(layout.metafile.inputs)) if(input !== "<stdin>") watch(resolve(projectRoot, input))
  const {portableLayoutCSS, slideFragmentStyles} =
    await import("data:text/javascript;base64," + Buffer.from(layout.outputFiles[0].text).toString("base64"))
  const markers = new URL("../domeditor/src/document-list-markers.css", import.meta.url)
  watch(fileURLToPath(markers))
  const stylesheets = {...portableLayoutCSS, "slide-fragments": slideFragmentStyles, "list-markers": await readFile(markers, "utf8")}
  return Object.fromEntries(Object.entries(stylesheets).map(([name, source]) => [name, asset(source)]))
}

export async function buildRuntime(watch = () => {}) {
  watch(fileURLToPath(manifest))
  watch(fileURLToPath(import.meta.url))
  const {name, version} = JSON.parse(await readFile(manifest, "utf8"))
  const [results, snapshotLoader, {sources}, {core, insert}, stylesheets] = await Promise.all([
    Promise.all(Object.entries(entries).map(async ([name, contents]) => {
      const result = await build({
        stdin: {contents, resolveDir: projectRoot},
        absWorkingDir: projectRoot, bundle: true, write: false, metafile: true,
        platform: "browser", format: "iife", minify: true, charset: "utf8",
        legalComments: "inline", loader: {".svg": "text"}, plugins: [nativeFetch],
      })
      for(const input of Object.keys(result.metafile.inputs)) {
        if(input !== "<stdin>" && input !== "browser:native-fetch") watch(resolve(projectRoot, input))
      }
      return [name, asset(result.outputFiles[0].text)]
    })),
    canvasSnapshotSource(watch),
    readDocumentThemeStyles(watch),
    buildDistributionReaderSources(watch),
    buildStylesheets(watch),
  ])
  const snapshot = asset(`{\n${snapshotLoader}\ndocument.body.shadowRoot?.dispatchEvent(new CustomEvent("webwriter-canvas-snapshot",{detail:loadCanvasSnapdom()}));\n}\n`)
  const themes = Object.fromEntries(Object.entries(sources).map(([name, {source}]) => [name, asset(source)]))
  const assets = Object.fromEntries(results)
  assets["distribution-reader"] = asset(core + assets["distribution-reader"].source)
  assets["distribution-insert"] = asset(`{\n${insert}\ndocument.body.shadowRoot?.dispatchEvent(new CustomEvent("webwriter-distribution-insert",{detail:distributionAction.install}));\n}\n`)
  assets["canvas-snapshot"] = snapshot
  return {name, version, snapshotLoader, distributionInsertSource: insert, themes, stylesheets, assets}
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const {assets, themes, stylesheets} = await buildRuntime()
  const dist = new URL("dist/", import.meta.url)
  const themeDirectory = new URL("document-themes/", dist)
  await mkdir(themeDirectory, {recursive: true})
  await Promise.all([
    ...Object.entries(assets).map(([name, {source}]) => writeFile(new URL(name + ".js", dist), source)),
    ...Object.entries(stylesheets).map(([name, {source}]) => writeFile(new URL(name + ".css", dist), source)),
    ...Object.entries(themes).map(([name, {source}]) => writeFile(new URL(name + ".css", themeDirectory), source)),
  ])
}
