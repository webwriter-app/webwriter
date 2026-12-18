// Builds the package: every module gets its .js beside its .ts, and every
// module an export names gets its .d.ts, with the declarations those import.
//
// The core and standalone drawer each bundle their internal modules. Each module
// binding is written as it is, one ES module per source file, so that a
// widget loads only the bindings it imports. lit, @lit-labs/signals,
// @lit/localize and @webwriter/widget stay imports.
import {build} from "esbuild"
import {readFileSync, writeFileSync} from "node:fs"
import {dirname, join} from "node:path"
import {fileURLToPath} from "node:url"
import {writePackageDeclarations} from "../../build/declarations.mjs"
import {shoelaceTheme} from "./shoelace.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
writeFileSync(join(root, "shoelace.css"), shoelaceTheme())
// The bindings are the subpath exports that have a built file.
const bindings = Object.entries(manifest.exports)
  .filter(([subpath, target]) => subpath !== "." && subpath !== "./standalone" && typeof target === "object")
  .map(([, target]) => target.source.replace(/^\.\//, ""))

const shared = {absWorkingDir: root, target: "es2022", format: "esm", logLevel: "warning"}
await build({...shared, entryPoints: ["index.ts", "standalone.ts"], bundle: true, outdir: ".", external: ["lit", "@lit-labs/signals", "@webwriter/widget"]})
await build({...shared, entryPoints: bindings, outdir: ".", outbase: "."})
console.log(`built index.js, standalone.js and ${bindings.length} modules`)
console.log(`wrote ${writePackageDeclarations(root, {rootDir: ".."})} declaration files`)
