import {build, transform} from "esbuild"
import { existsSync } from "node:fs"
import {readFile} from "node:fs/promises"
import { isAbsolute, normalize, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {documentThemeSourcesId, loadDocumentThemeSources} from "./document-themes-plugin.mjs"

const editingPreviewId = "virtual:live-example-editing"
const projectRoot = fileURLToPath(new URL("../", import.meta.url))

// Permit only the components shared with the standalone reader. Importing
// a drawer must never bring in the host ribbon, toolbox, or settings.
const readerComponents = new Set([
  "media-capture", "media-source.styles", "shape-keyboard", "math-keyboard", "link-keyboard",
  "element-toolbox", "element-style-editor", "document-dialog.styles",
  "mark-controls", "ribbon-drawer", "ribbon-button", "ribbon-combobox", "ribbon-input", "ribbon-menu",
  "font-combobox", "font-size-combobox", "style-combobox", "editor-combobox", "color-palette",
  "popup-position", "insertion-hover", "choice-group.styles", "dropdown-chevron.styles",
  "dropdown-content.styles", "editor-interaction.styles",
].map(name => name + ".ts"))

const blockedInputs = [
  /\/src\/app-settings(?:\.ts|\/|$)/,
  /\/src\/domeditor\.ts$/,
  /\/src\/editor-entry\.ts$/,
]

function absoluteInput(input, projectRoot) {
  if(input.startsWith("reader-raw:")) input = input.slice("reader-raw:".length)
  return normalize(isAbsolute(input) ? input : resolve(projectRoot, input)).replaceAll("\\", "/")
}

function assertAllowedInputs(result, projectRoot, label) {
  for (const input of Object.keys(result.metafile.inputs)) {
    const path = absoluteInput(input, projectRoot)
    const component = path.match(/\/src\/components\/(.+)$/)?.[1]
    if (component && !readerComponents.has(component) || blockedInputs.some(pattern => pattern.test(path))) {
      throw new Error(`Distribution ${label} bundle includes prohibited source: ${relative(projectRoot, path)}`)
    }
  }
  const externalImports = Object.values(result.metafile.outputs).flatMap((output) => output.imports)
    .filter((entry) => entry.external)
  if (externalImports.length) {
    throw new Error(`Distribution ${label} bundle has external imports: ${externalImports.map((entry) => entry.path).join(", ")}`)
  }
}

function watchInputs(addWatchFile, result, projectRoot) {
  for (const input of Object.keys(result.metafile.inputs)) {
    const path = absoluteInput(input, projectRoot)
    if (existsSync(path)) addWatchFile(path)
  }
}

const readerBuildOptions = addWatchFile => ({
  charset: "utf8",
  // Resolve extensionless imports as Vite does, .js before .ts. Packages such as
  // @webwriter/graphic ship both, and esbuild's own order would bundle the .ts
  // copy beside the .js one their package exports resolve to.
  resolveExtensions: [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json"],
  define: {
    "import.meta.env.MODE": '"reader"',
    "import.meta.env.BASE_URL": '"./"',
    "import.meta.glob": "undefined",
    "import.meta.url": "document.baseURI",
  },
  tsconfigRaw: {compilerOptions: {experimentalDecorators: true, useDefineForClassFields: false}},
  plugins: [{name: "reader-raw-assets", setup(build) {
    // The exported document supplies its own compact catalog at mount time.
    build.onResolve({filter: /(?:^|\/)site-translations(?:\.ts)?$/}, () => ({
      path: "site-translations", namespace: "reader-site-translations",
    }))
    build.onLoad({filter: /.*/, namespace: "reader-site-translations"}, () => ({
      contents: "export function translationsFor() {}", loader: "js",
    }))
    build.onResolve({filter: /^virtual:document-theme-sources$/}, () => ({
      path: documentThemeSourcesId, namespace: "reader-theme-sources",
    }))
    build.onLoad({filter: /.*/, namespace: "reader-theme-sources"}, async () => ({
      contents: await loadDocumentThemeSources(addWatchFile), loader: "js",
    }))
    build.onResolve({filter: /^yjs$/}, args => {
      if(args.pluginData?.readerYjs) return
      return build.resolve("yjs", {resolveDir: fileURLToPath(new URL("../", import.meta.url)), kind: "import-statement", pluginData: {readerYjs: true}})
    })
    build.onResolve({filter: /\?raw$/}, async args => {
      const resolved = await build.resolve(args.path.slice(0, -4), {resolveDir: args.resolveDir, kind: args.kind})
      return {path: resolved.path, namespace: "reader-raw"}
    })
    build.onLoad({filter: /.*/, namespace: "reader-raw"}, async args => {
      const contents = await readFile(args.path, "utf8")
      // The JS minifier cannot compact stylesheets embedded as strings.
      const source = args.path.endsWith(".css")
        ? (await transform(contents, {loader: "css", minifyWhitespace: true, charset: "utf8", sourcefile: args.path})).code
        : contents
      return {contents: source, loader: "text"}
    })
  }}],
})

async function bundleEntry(entry, projectRoot, globalName, addWatchFile) {
  const result = await build({
    ...readerBuildOptions(addWatchFile),
    absWorkingDir: projectRoot,
    entryPoints: [entry],
    bundle: true,
    write: false,
    metafile: true,
    platform: "browser",
    format: "iife",
    globalName,
    minify: true,
  })
  assertAllowedInputs(result, projectRoot, globalName)
  return result
}

async function bundleAction(name, exportName, actionEntry, projectRoot, addWatchFile) {
  const result = await build({
    ...readerBuildOptions(addWatchFile),
    absWorkingDir: projectRoot,
    stdin: {
      contents: `export { ${exportName} as install } from ${JSON.stringify(actionEntry)}`,
      resolveDir: projectRoot,
      sourcefile: `distribution-${name}-entry.js`,
      loader: "js",
    },
    bundle: true,
    write: false,
    metafile: true,
    platform: "browser",
    format: "iife",
    globalName: "distributionAction",
    minify: true,
  })
  assertAllowedInputs(result, projectRoot, `${name} action`)
  return result
}

/** Build the standalone permission reader and its optional insertion action. */
export async function buildDistributionReaderSources(addWatchFile) {
  const coreEntry = resolve(projectRoot, "src/distribution-reader.ts")
  const actionEntry = resolve(projectRoot, "src/distribution-reader-actions.ts")
  const [core, insert] = await Promise.all([
    bundleEntry(coreEntry, projectRoot, "distributionReader", addWatchFile),
    bundleAction("insert", "installInsert", actionEntry, projectRoot, addWatchFile),
  ])
  for(const result of [core, insert]) watchInputs(addWatchFile, result, projectRoot)
  return {core: core.outputFiles[0].text, insert: insert.outputFiles[0].text}
}

export function distributionReaderPlugin(controlCopy = []) {
  const previewEntry = resolve(projectRoot, "src/live-example-editing.ts")
  return {
    name: "distribution-reader-sources",
    resolveId(source) {
      if (source === editingPreviewId) return `\0${editingPreviewId}`
    },
    async load(source) {
      // Saving HTML is synchronous and the document can use a different
      // language from the editor. Include only the shared controls from
      // the lazy interface catalog in each portable language dictionary.
      if(source.endsWith(".json?reader-controls")) {
        const path = source.slice(0, -"?reader-controls".length)
        this.addWatchFile(path)
        const catalog = JSON.parse(await readFile(path, "utf8"))
        const controls = Object.fromEntries(controlCopy.filter(key => Object.hasOwn(catalog, key)).map(key => [key, catalog[key]]))
        return `export default ${JSON.stringify(controls)}`
      }
      if (source !== `\0${editingPreviewId}`) return
      const addWatchFile = file => this.addWatchFile(file)
      const result = await bundleEntry(previewEntry, projectRoot, "__liveExampleEditing", addWatchFile)
      watchInputs(addWatchFile, result, projectRoot)
      return `export default ${JSON.stringify(result.outputFiles[0].text)}`
    },
  }
}
