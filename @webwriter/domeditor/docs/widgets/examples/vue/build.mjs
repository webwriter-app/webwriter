import {existsSync} from "node:fs"
import {fileURLToPath} from "node:url"
import {readFile} from "node:fs/promises"
import {build} from "esbuild-wasm"
import * as compiler from "@vue/compiler-sfc"
import {compileVue} from "./compile.mjs"

const directory = fileURLToPath(new URL(".", import.meta.url))
const target = process.argv[2]
const names = target ? [target] : ["hello", "quiz"]
const entryPoints = Object.fromEntries(names.flatMap(name => {
  const source = name === "hello" ? "hello.js" : `ww-${name}.js`
  return existsSync(new URL(source, import.meta.url)) ? [[`ww-${name}`, source]] : []
}))

await build({
  absWorkingDir: directory,
  entryPoints,
  outdir: "dist",
  bundle: true,
  splitting: target === "ghost-disco",
  platform: "browser",
  format: "esm",
  target: "es2022",
  define: {"process.env.NODE_ENV": '"production"', __VUE_OPTIONS_API__: "true",
    __VUE_PROD_DEVTOOLS__: "false", __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false"},
  plugins: [{
    name: "vue-sfc",
    setup(build) {
      build.onLoad({filter: /\.vue$/}, async ({path}) => ({
        contents: compileVue(compiler, await readFile(path, "utf8"), path),
        loader: "js",
      }))
    },
  }],
})
