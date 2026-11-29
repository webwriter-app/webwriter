// Recomputes the deterministic checks of every attempt in a run from its saved HTML, with the current rules.
//   tsx evals/recheck.mts <run dir> [widgets dir]
import {readdir, readFile, writeFile} from "node:fs/promises"
import {join, resolve} from "node:path"
import {Window} from "happy-dom"
import {checkMarkup} from "./lib/checks"
import {loadFolderPackage} from "./lib/local-package"

const window = new Window()
Object.assign(globalThis, {window, document: window.document, NodeFilter: window.NodeFilter, CSS: window.CSS, DOMParser: window.DOMParser})
const runDir = resolve(process.argv[2]), widgets = resolve(process.argv[3] ?? "../../../widgets/submodules")
let changed = 0, total = 0
for(const entry of await readdir(runDir, {withFileTypes: true})) {
  if(!entry.isDirectory()) continue
  const root = join(widgets, entry.name)
  const loaded = await loadFolderPackage(root)
  const manifestPath = typeof loaded.pkg.manifest?.customElements === "string" ? loaded.pkg.manifest.customElements : "custom-elements.json"
  const manifest = JSON.parse(await readFile(join(root, manifestPath), "utf8").catch(() => "{}"))
  for(const file of (await readdir(join(runDir, entry.name))).filter(file => /^r\d+-\d+\.json$/.test(file))) {
    const path = join(runDir, entry.name, file)
    const record = JSON.parse(await readFile(path, "utf8"))
    const body = window.document.createElement("body")
    body.innerHTML = record.html
    const checks = await checkMarkup(body as unknown as ParentNode, manifest, loaded.tags)
    total++
    if(JSON.stringify(checks) !== JSON.stringify(record.checks)) changed++
    await writeFile(path, JSON.stringify({...record, checks, checksRule: "src/ai-widget-checks.ts"}, undefined, 2))
  }
}
console.log(`Rechecked ${total} attempts; ${changed} changed.`)
