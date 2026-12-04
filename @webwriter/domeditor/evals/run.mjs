#!/usr/bin/env node
// Runs the widget request evaluation: one vitest process per package, a few at a time, then a summary.
//   node evals/run.mjs --provider claude --model claude-haiku-5-5 [--effort medium] [--repeats 3]
//     [--split dev|holdout|all] [--packages quiz,chart] [--concurrency 3] [--label baseline] [--review false]
// Models whose names match --expensive-models need --allow-expensive.
import {spawn} from "node:child_process"
import {mkdir, readdir, readFile, writeFile} from "node:fs/promises"
import {join, resolve} from "node:path"

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, index, all) => {
  if(arg.startsWith("--")) pairs.push([arg.slice(2), all[index + 1]?.startsWith("--") || all[index + 1] === undefined ? "true" : all[index + 1]])
  return pairs
}, []))
const provider = args.provider ?? "claude"
const model = args.model
const effort = args.effort ?? "medium"
const repeats = Number(args.repeats ?? 1)
const split = args.split ?? "all"
const concurrency = Number(args.concurrency ?? 3)
// The model checks each change once against the request before it is queued, as in the editor; --review false turns it off.
const review = args.review !== "false"
const widgets = resolve(args.widgets ?? process.env.EVAL_WIDGETS_DIR ?? "../../../widgets/submodules")
if(!model) throw new Error("Choose a model with --model")
if(new RegExp(args["expensive-models"] ?? "sonnet|terra|opus|sol", "i").test(model) && args["allow-expensive"] !== "true") {
  throw new Error(`${model} is reserved for comparative benchmarks; add --allow-expensive to run it`)
}
const cases = (await readdir("evals/cases")).filter(file => file.endsWith(".json")).map(file => file.slice(0, -5))
const packages = args.packages ? args.packages.split(",") : cases
const stamp = new Date().toISOString().replaceAll(":", "-").slice(0, 19)
// --run-dir adds packages to an existing run; the summary then covers every package in it.
const runDir = resolve(args["run-dir"] ?? join("evals/runs", `${stamp}-${args.label ?? `${model}-${effort}`}`))
await mkdir(runDir, {recursive: true})
const runFile = join(runDir, "run.json")
const previous = JSON.parse(await readFile(runFile, "utf8").catch(() => "null"))
await writeFile(runFile, JSON.stringify({provider, model, effort, repeats, split, label: args.label, review, started: previous?.started ?? new Date().toISOString(),
  packages: [...new Set([...previous?.packages ?? [], ...packages])]}, undefined, 2))

const runPackage = name => new Promise(done => {
  const child = spawn("npx", ["vitest", "run", "--config", "evals/vitest.config.mjs", "--reporter=dot"], {
    env: {...process.env, EVAL_RUN_DIR: runDir, EVAL_CASES: name, EVAL_PROVIDER: provider, EVAL_MODEL: model, EVAL_EFFORT: effort,
      EVAL_REPEATS: String(repeats), EVAL_SPLIT: split, EVAL_WIDGETS_DIR: widgets, EVAL_REQUESTS: args.requests ?? "", EVAL_REVIEW: review ? "1" : ""},
    stdio: ["ignore", "pipe", "pipe"],
  })
  let log = ""
  child.stdout.on("data", chunk => { log += chunk })
  child.stderr.on("data", chunk => { log += chunk })
  child.on("close", code => {
    void writeFile(join(runDir, `${name}.log`), log)
    for(const line of log.split("\n").filter(line => line.startsWith(`${name} `))) console.log(line)
    if(code) console.log(`${name}: vitest exited with ${code}; see ${join(runDir, `${name}.log`)}`)
    done()
  })
})

const queue = [...packages]
await Promise.all(Array.from({length: Math.min(concurrency, queue.length)}, async () => {
  while(queue.length) await runPackage(queue.shift())
}))

// Summary: outcome and deterministic checks per attempt; the content verdict comes from the judge.
const attempts = []
const recorded = (await readdir(runDir, {withFileTypes: true})).filter(entry => entry.isDirectory()).map(entry => entry.name)
for(const name of recorded) for(const file of (await readdir(join(runDir, name)).catch(() => [])).filter(file => /^r\d+-\d+\.json$/.test(file))) {
  const record = JSON.parse(await readFile(join(runDir, name, file), "utf8"))
  // Chat completions count prompt and completion tokens, Claude's messages input (plus cache) and output tokens.
  const tokens = record.rounds.reduce((sum, round) => sum + (round.usage?.total_tokens ?? (round.usage?.prompt_tokens ?? 0) + (round.usage?.completion_tokens ?? 0)
    + (round.usage?.input_tokens ?? 0) + (round.usage?.cache_read_input_tokens ?? 0) + (round.usage?.cache_creation_input_tokens ?? 0) + (round.usage?.output_tokens ?? 0)), 0)
  attempts.push({package: name, request: record.request, split: record.split, repeat: record.repeat, outcome: record.outcome,
    checks: record.checks.length, rounds: record.rounds.length, tools: record.tools.length, seconds: Math.round(record.ms / 1000), tokens})
}
const queued = attempts.filter(attempt => attempt.outcome === "queued")
const summary = {runDir, provider, model, effort, repeats, split, attempts: attempts.length,
  queued: queued.length, clean: queued.filter(attempt => !attempt.checks).length,
  meanRounds: +(attempts.reduce((sum, attempt) => sum + attempt.rounds, 0) / Math.max(1, attempts.length)).toFixed(1),
  meanSeconds: Math.round(attempts.reduce((sum, attempt) => sum + attempt.seconds, 0) / Math.max(1, attempts.length)),
  tokens: attempts.reduce((sum, attempt) => sum + attempt.tokens, 0), attemptsList: attempts}
await writeFile(join(runDir, "summary.json"), JSON.stringify(summary, undefined, 2))
console.log(`${summary.attempts} attempts: ${summary.queued} queued a change, ${summary.clean} of those pass the checks; ${summary.meanRounds} rounds and ${summary.meanSeconds} s on average; ${summary.tokens} tokens. ${runDir}`)
// A package whose attempts are missing failed to run, which a summary of the others must not hide.
const missing = packages.filter(name => !attempts.some(attempt => attempt.package === name))
if(missing.length) {
  console.log(`No attempts for ${missing.join(", ")}: see their logs in ${runDir}`)
  process.exitCode = 1
}
