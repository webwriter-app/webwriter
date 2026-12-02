import {build} from "esbuild"
import {readFileSync} from "node:fs"
import {dirname, join} from "node:path"
import {fileURLToPath} from "node:url"
import {writePackageDeclarations} from "../../build/declarations.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const bindings = Object.entries(manifest.exports)
  .filter(([subpath, target]) => subpath !== "." && typeof target === "object")
  .map(([, target]) => target.source.replace(/^\.\//, ""))

const shared = {absWorkingDir: root, target: "es2022", format: "esm", logLevel: "warning"}
await build({...shared, entryPoints: ["index.ts"], bundle: true, outfile: "index.js"})
await build({...shared, entryPoints: bindings, outdir: ".", outbase: "."})
console.log(`built index.js and ${bindings.length} modules`)
console.log(`wrote ${writePackageDeclarations(root)} declaration files`)
