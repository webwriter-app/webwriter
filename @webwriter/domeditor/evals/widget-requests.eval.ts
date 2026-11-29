// @vitest-environment happy-dom
// Runs teachers' requests for widget packages through the editor's AI path and records each attempt.
// Started by `node evals/run.mjs`, which sets the EVAL_* variables below; see evals/README.md.
import {test} from "vitest"
import {mkdir, readFile, writeFile} from "node:fs/promises"
import {join} from "node:path"
import {createAIProvider, type AIEffort, type AIProviderPreset} from "../src/ai-provider"
import {loadFolderPackage} from "./lib/local-package"
import {runAttempt} from "./lib/attempt"

// `folder` names the widget package to install when it differs from the case, `document` the start document.
type EvalCase = {package: string, folder?: string, document?: string, requests: {id: string, split: "dev" | "holdout", request: string, expectations: string[], document?: string}[]}

const env = (name: string, fallback?: string) => process.env[name] ?? fallback

test("widget requests", async () => {
  // API keys stay in the process environment: they are never written to a record.
  try { process.loadEnvFile(".env") } catch { /* Keys can also come from the environment itself. */ }
  const runDir = env("EVAL_RUN_DIR")!, preset = env("EVAL_PROVIDER", "claude") as AIProviderPreset
  const model = env("EVAL_MODEL")!, effort = env("EVAL_EFFORT", "medium") as AIEffort
  const repeats = Number(env("EVAL_REPEATS", "1")), split = env("EVAL_SPLIT", "all")
  const widgets = env("EVAL_WIDGETS_DIR")!, cases = env("EVAL_CASES", "")!.split(",").filter(Boolean)
  const only = env("EVAL_REQUESTS", "")!.split(",").filter(Boolean)
  if(!runDir || !model || !widgets || !cases.length) throw new Error("Start evaluations with node evals/run.mjs")
  const apiKey = process.env[`EVAL_${preset.toUpperCase().replaceAll("-", "_")}_API_KEY`]
  const provider = createAIProvider(preset)
  // Happy DOM replaces fetch with a browser-like one that enforces CORS for its page; requests to
  // the provider use Node's own fetch, as the browser would after the provider's CORS preflight.
  const {fetch: nodeFetch} = await import("undici") as unknown as {fetch: typeof globalThis.fetch}
  for(const name of cases) {
    const evalCase = JSON.parse(await readFile(join("evals/cases", `${name}.json`), "utf8")) as EvalCase
    const root = join(widgets, evalCase.folder ?? name)
    const loaded = await loadFolderPackage(root)
    const manifestPath = typeof loaded.pkg.manifest?.customElements === "string" ? loaded.pkg.manifest.customElements : "custom-elements.json"
    const manifest = JSON.parse(await readFile(join(root, manifestPath), "utf8").catch(() => "{}"))
    const requests = evalCase.requests.filter(request => (split === "all" || request.split === split) && (!only.length || only.includes(request.id)))
    await mkdir(join(runDir, name), {recursive: true})
    for(const request of requests) for(let repeat = 1; repeat <= repeats; repeat++) {
      const record = await runAttempt({loaded, manifest, request: request.request, startDocument: request.document ?? evalCase.document, provider, apiKey, model, effort, fetch: nodeFetch})
      const file = join(runDir, name, `${request.id}-${repeat}`)
      await writeFile(`${file}.json`, JSON.stringify({package: name, request: request.id, split: request.split, repeat, preset, model, effort, ...record}, undefined, 2))
      await writeFile(`${file}.html`, record.html)
      console.log(`${name} ${request.id}#${repeat}: ${record.outcome}, ${record.checks.length} check issues, ${record.rounds.length} rounds, ${Math.round(record.ms / 1000)} s${record.error ? ` (${record.error.slice(0, 160)})` : ""}`)
    }
  }
})
