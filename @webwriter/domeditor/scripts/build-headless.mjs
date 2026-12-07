import {mkdir, readFile} from "node:fs/promises"
import {createRequire} from "node:module"
import {dirname, resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {build} from "esbuild"
import {buildRuntime} from "../../runtime/build.mjs"
import {loadDocumentThemeSources} from "./document-themes-plugin.mjs"

const projectRoot = fileURLToPath(new URL("..", import.meta.url))
const outDir = resolve(projectRoot, "dist-headless")

const headlessVirtualPlugin = () => {
  let cachedRuntime
  return {
    name: "webwriter-headless-virtuals",
    setup(pluginBuild) {
      pluginBuild.onResolve({filter: /^virtual:layout-runtime-bundles$/}, () => ({
        path: "layout-runtime-bundles",
        namespace: "headless-virtual",
      }))
      pluginBuild.onResolve({filter: /^virtual:canvas-snapdom$/}, () => ({
        path: "canvas-snapdom",
        namespace: "headless-virtual",
      }))
      pluginBuild.onResolve({filter: /^virtual:document-theme-sources(?:-original)?$/}, args => ({
        path: args.path,
        namespace: "headless-virtual",
      }))
      pluginBuild.onResolve({filter: /\?(?:raw|url|worker(?:&url)?)$/}, args => {
        if(args.path.includes("?worker")) {
          return {path: args.path, namespace: "headless-worker-stub"}
        }
        const isUrl = args.path.endsWith("?url")
        const specifier = args.path.slice(0, -4)
        const req = createRequire(resolve(args.resolveDir, "_resolver.mjs"))
        const resolvedPath = specifier.startsWith(".")
          ? resolve(args.resolveDir, specifier)
          : req.resolve(specifier)
        return {path: resolvedPath, namespace: isUrl ? "headless-url" : "headless-raw"}
      })

      pluginBuild.onLoad({filter: /^layout-runtime-bundles$/, namespace: "headless-virtual"}, async () => {
        cachedRuntime ??= await buildRuntime()
        const {
          name,
          version,
          snapshotLoader,
          distributionInsertSource,
          themes,
          stylesheets,
          assets: {"canvas-snapshot": snapshot, "distribution-insert": insert, ...assets},
        } = cachedRuntime
        const themeIntegrity = Object.fromEntries(
          Object.entries(themes).map(([themeName, {integrity}]) => [themeName, integrity]),
        )
        return {
          loader: "js",
          contents: `export default ${JSON.stringify({
            name,
            version,
            snapshotLoader,
            snapshotIntegrity: snapshot.integrity,
            distributionInsertSource,
            distributionInsertIntegrity: insert.integrity,
            assets,
            themeIntegrity,
            stylesheets,
          })}`,
        }
      })

      pluginBuild.onLoad({filter: /^canvas-snapdom$/, namespace: "headless-virtual"}, () => ({
        loader: "js",
        contents: `export const snapdom = () => { throw new Error("canvas-snapdom is unavailable in headless mode") }`,
      }))

      pluginBuild.onLoad({filter: /^virtual:document-theme-sources(?:-original)?$/, namespace: "headless-virtual"}, async args => ({
        loader: "js",
        contents: await loadDocumentThemeSources(() => {}, !args.path.endsWith("-original")),
      }))

      pluginBuild.onLoad({filter: /.*/, namespace: "headless-raw"}, async args => {
        const text = await readFile(args.path, "utf8")
        return {
          loader: "js",
          contents: `export default ${JSON.stringify(text)}`,
        }
      })

      pluginBuild.onLoad({filter: /.*/, namespace: "headless-worker-stub"}, () => ({
        loader: "js",
        contents: `export default ""`,
      }))

      pluginBuild.onLoad({filter: /.*/, namespace: "headless-url"}, async args => {
        const content = await readFile(args.path)
        const mime = args.path.endsWith(".svg") ? "image/svg+xml" : "application/octet-stream"
        return {
          loader: "js",
          contents: `export default ${JSON.stringify(`data:${mime};base64,${content.toString("base64")}`)}`,
        }
      })
    },
  }
}

await mkdir(outDir, {recursive: true})

await build({
  absWorkingDir: projectRoot,
  entryPoints: {
    server: "src/headless/server.ts",
    "session-worker": "src/headless/session-worker.ts",
  },
  outdir: outDir,
  outExtension: {".js": ".mjs"},
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: [
    "happy-dom",
    "@jspm/generator",
    "@jspm/import-map",
    "@webwriter/build",
    "@webwriter/build/*",
    "@cfworker/json-schema",
    "@citation-js/*",
    "@codemirror/*",
    "@csstools/*",
    "axe-core",
    "esbuild",
    "esbuild-wasm",
    "fontkitten",
    "harper.js",
    "lib0",
    "lib0/*",
    "lit",
    "lit/*",
    "onnxruntime-web",
    "onnxruntime-web/*",
    "parse5",
    "pdfjs-dist",
    "semver",
    "simple-icons",
    "temml",
    "ws",
    "y-protocols",
    "y-protocols/*",
    "y-websocket",
    "yjs",
  ],
  splitting: true,
  sourcemap: true,
  define: {
    "import.meta.env.BASE_URL": JSON.stringify("/"),
    "import.meta.env.MODE": JSON.stringify("production"),
    "import.meta.env.VITE_EDUMIX_URL": "undefined",
    "import.meta.env.VITE_APP_ORIGIN": "undefined",
    "import.meta.env.VITE_EDITOR_ORIGIN": "undefined",
    "import.meta.env": "globalThis.__wwImportMetaEnv",
    "import.meta.glob": "globalThis.__wwEmptyGlob",
  },
  banner: {
    js: "globalThis.__wwEmptyGlob ??= () => ({}); globalThis.__wwImportMetaEnv ??= { BASE_URL: '/', MODE: 'production', DEV: false, PROD: true, SSR: true };",
  },
  plugins: [headlessVirtualPlugin()],
})
