// Recomputes widget markup checks for saved attempts with recorded package provenance.
//   tsx evals/recheck.mts <run dir> [widgets dir]
import {readdir, readFile, writeFile} from "node:fs/promises"
import {join, resolve} from "node:path"
import {Window} from "happy-dom"
import {recheckWidgetPackages} from "./lib/checks"
import {evaluationPackageLoader} from "./lib/local-package"

const window = new Window()
Object.assign(globalThis, {window, document: window.document, NodeFilter: window.NodeFilter, CSS: window.CSS, DOMParser: window.DOMParser})
const runDir = resolve(process.argv[2]), widgets = resolve(process.argv[3] ?? "../../../widgets/submodules")
const loadPackage = evaluationPackageLoader(widgets)
let changed = 0, total = 0, legacy = 0, unavailable = 0
for(const entry of await readdir(runDir, {withFileTypes: true})) {
  if(!entry.isDirectory()) continue
  for(const file of (await readdir(join(runDir, entry.name))).filter(file => /^r\d+-\d+\.json$/.test(file))) {
    const path = join(runDir, entry.name, file)
    const record = JSON.parse(await readFile(path, "utf8"))
    let checks
    try { checks = await recheckWidgetPackages(record, loadPackage) }
    catch(error) {
      unavailable++
      console.error(`Skipped ${entry.name}/${file}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    if(checks === null) { legacy++; continue }
    total++
    if(JSON.stringify(checks) !== JSON.stringify(record.checks)) changed++
    await writeFile(path, JSON.stringify({...record, checks, checksRule: "src/ai-widget-checks.ts"}, undefined, 2))
  }
}
console.log(`Rechecked ${total} attempts; ${changed} changed.`)
if(legacy) console.log(`Skipped ${legacy} older attempts without recorded package provenance.`)
if(unavailable) console.log(`Skipped ${unavailable} attempts whose widget checks could not be recomputed.`)
