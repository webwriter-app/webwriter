import {spawnSync} from "node:child_process"
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync} from "node:fs"
import {createRequire} from "node:module"
import {tmpdir} from "node:os"
import {dirname, join, relative, resolve} from "node:path"

// Copy only declarations reachable from the package exports, removing stale files.
export function writePackageDeclarations(root, {rootDir = ".", compilerFlags = [], files = readdirSync(root)} = {}) {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  const require = createRequire(join(root, "package.json"))
  const tsc = join(dirname(require.resolve("typescript/package.json")), "bin/tsc")
  const scratch = mkdtempSync(join(tmpdir(), "webwriter-declarations-"))
  const emitted = join(scratch, relative(resolve(root, rootDir), root))
  try {
    const {status} = spawnSync(process.execPath, [tsc, "-p", "tsconfig.json", "--declaration", "--emitDeclarationOnly",
      ...compilerFlags, "--rootDir", rootDir, "--outDir", scratch], {cwd: root, stdio: "inherit"})
    if(status !== 0) {
      rmSync(scratch, {recursive: true, force: true})
      process.exit(status ?? 1)
    }

    const wanted = new Set()
    const visit = file => {
      if(wanted.has(file)) return
      wanted.add(file)
      // Comments are documentation: a doc comment may show an import.
      const text = readFileSync(join(emitted, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
      for(const [, specifier] of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.[^"']*)["']/g)) {
        const target = join(dirname(file), specifier).replace(/\.js$/, "")
        visit(existsSync(join(emitted, `${target}.d.ts`)) ? `${target}.d.ts` : `${target}/index.d.ts`)
      }
    }
    for(const target of Object.values(manifest.exports)) {
      if(typeof target === "string" && target.endsWith(".css")) continue
      visit(target.types.replace(/^\.\//, ""))
    }
    for(const file of files) if(file.endsWith(".d.ts") && !wanted.has(file)) rmSync(join(root, file))
    for(const file of wanted) {
      mkdirSync(dirname(join(root, file)), {recursive: true})
      copyFileSync(join(emitted, file), join(root, file))
    }
    return wanted.size
  }
  finally {rmSync(scratch, {recursive: true, force: true})}
}
