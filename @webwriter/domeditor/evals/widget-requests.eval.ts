// @vitest-environment happy-dom
// Runs teachers' requests through the editor's AI path and records each attempt: requests for widget
// packages, built-in elements, edits of existing documents and the other categories in evals/cases.
// Started by `node evals/run.mjs`, which sets the EVAL_* variables below; see evals/README.md.
import {test} from "vitest"
import {mkdir, readFile, writeFile} from "node:fs/promises"
import {join} from "node:path"
import {createAIProvider, type AIEffort, type AIProviderPreset} from "../src/ai-provider"
import {loadFolderPackage, type LoadedPackage} from "./lib/local-package"
import {runAttempt} from "./lib/attempt"
import {loadAttachment, resolveRequest, type EvalCase} from "./lib/cases"

const env = (name: string, fallback?: string) => process.env[name] ?? fallback

test("widget requests", async () => {
  // API keys stay in the process environment: they are never written to a record.
  try { process.loadEnvFile(".env") } catch { /* Keys can also come from the environment itself. */ }
  const runDir = env("EVAL_RUN_DIR")!, preset = env("EVAL_PROVIDER", "claude") as AIProviderPreset
  const model = env("EVAL_MODEL")!, effort = env("EVAL_EFFORT", "medium") as AIEffort
  const repeats = Number(env("EVAL_REPEATS", "1")), split = env("EVAL_SPLIT", "all")
  const widgets = env("EVAL_WIDGETS_DIR")!, cases = env("EVAL_CASES", "")!.split(",").filter(Boolean)
  const only = env("EVAL_REQUESTS", "")!.split(",").filter(Boolean)
  const review = env("EVAL_REVIEW", "") === "1"
  if(!runDir || !model || !widgets || !cases.length) throw new Error("Start evaluations with node evals/run.mjs")
  const apiKey = process.env[`EVAL_${preset.toUpperCase().replaceAll("-", "_")}_API_KEY`]
  const provider = createAIProvider(preset)
  // Happy DOM replaces fetch with a browser-like one that enforces CORS for its page; requests to
  // the provider use Node's own fetch, as the browser would after the provider's CORS preflight.
  const {fetch: nodeFetch} = await import("undici") as unknown as {fetch: typeof globalThis.fetch}
  const packages = new Map<string, Promise<{loaded: LoadedPackage, manifest: unknown}>>()
  const loadPackage = (folder: string, locale = "en") => {
    const key = `${folder}\n${locale}`
    if(!packages.has(key)) packages.set(key, (async () => {
      const root = join(widgets, folder)
      const loaded = await loadFolderPackage(root, locale)
      const manifestPath = typeof loaded.pkg.manifest?.customElements === "string" ? loaded.pkg.manifest.customElements : "custom-elements.json"
      return {loaded, manifest: JSON.parse(await readFile(join(root, manifestPath), "utf8").catch(() => "{}"))}
    })())
    return packages.get(key)!
  }
  for(const name of cases) {
    const evalCase = JSON.parse(await readFile(join("evals/cases", `${name}.json`), "utf8")) as EvalCase
    const requests = evalCase.requests.filter(request => (split === "all" || request.split === split) && (!only.length || only.includes(request.id)))
    await mkdir(join(runDir, name), {recursive: true})
    for(const raw of requests) {
      const request = resolveRequest(evalCase, name, raw)
      const locale = request.locale ?? "en"
      const installed = await Promise.all(request.folders.map(folder => loadPackage(folder, locale)))
      const catalog = await Promise.all(request.catalog.map(folder => loadPackage(folder, locale)))
      const attachments = await Promise.all((request.attachments ?? []).map(loadAttachment))
      const turnAttachments = new Map(await Promise.all((request.turns ?? []).flatMap(turn => turn.attachments ?? []).map(async file => [file, await loadAttachment(file)] as const)))
      for(let repeat = 1; repeat <= repeats; repeat++) {
        const record = await runAttempt({
          packages: installed.map(item => item.loaded), catalog: catalog.map(item => item.loaded),
          manifests: new Map([...installed, ...catalog].map(item => [item.loaded.pkg.name, item.manifest])),
          request: request.request, turns: request.turns, attachments, turnAttachments,
          startDocument: request.document, body: request.body, head: request.head, selection: request.selection, locale,
          checks: {expect: request.expect, preserve: request.preserve, preserveComments: request.preserveComments, addresses: request.addresses,
            forbid: request.forbid, accessibility: request.accessibility},
          provider, apiKey, model, effort, review, fetch: nodeFetch,
        })
        const file = join(runDir, name, `${request.id}-${repeat}`)
        await writeFile(`${file}.json`, JSON.stringify({package: name, request: request.id, split: request.split, expect: request.expect ?? "change", repeat, preset, model, effort, ...review ? {review} : {}, ...record}, undefined, 2))
        await writeFile(`${file}.html`, record.html)
        console.log(`${name} ${request.id}#${repeat}: ${record.outcome}, ${record.checks.length} check issues, ${record.rounds.length} rounds, ${Math.round(record.ms / 1000)} s${record.error ? ` (${record.error.slice(0, 160)})` : ""}`)
      }
    }
  }
})
