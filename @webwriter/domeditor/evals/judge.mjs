#!/usr/bin/env node
// Judges the attempts of an evaluation run against each request's expectations with a model.
//   node evals/judge.mjs <run dir> [--provider openai] [--model gpt-6-luna] [--effort medium] [--concurrency 6]
// Writes <attempt>.verdict-<model>.json next to each attempt and verdicts-<model>.json into the run folder.
import {readdir, readFile, writeFile} from "node:fs/promises"
import {join, resolve} from "node:path"
import {AI_PROVIDER_PRESETS} from "./lib/presets.mjs"

const [runArg, ...rest] = process.argv.slice(2)
const args = Object.fromEntries(rest.reduce((pairs, arg, index, all) => {
  if(arg.startsWith("--")) pairs.push([arg.slice(2), all[index + 1]?.startsWith("--") || all[index + 1] === undefined ? "true" : all[index + 1]])
  return pairs
}, []))
const runDir = resolve(runArg)
const presetName = args.provider ?? "openai", model = args.model ?? "gpt-6-luna", effort = args.effort ?? "medium"
const concurrency = Number(args.concurrency ?? 6)
if(/sonnet|terra|opus|sol/i.test(model) && args["allow-expensive"] !== "true") throw new Error(`${model} is reserved for comparative benchmarks`)
try { process.loadEnvFile(".env") } catch {}
const preset = AI_PROVIDER_PRESETS[presetName]
const apiKey = process.env[`EVAL_${presetName.toUpperCase().replaceAll("-", "_")}_API_KEY`]

export const JUDGE_INSTRUCTIONS = `You grade whether an authoring assistant fulfilled a teacher's request in WebWriter, an HTML editor for learning material with interactive widgets.
You get the request, a list of expectations written by an engineer who read the widget's source code, the assistant's final document HTML, and automatic check results.
The expectations say what the request requires and what the widget needs for the markup to work. They may describe one way of doing it: accept any other valid way that meets the same requirement. Do not fail an attempt for choices the request leaves open, such as ids, colors, spacing, positions that stay readable, wording of labels, or extra harmless attributes. HTML boolean attributes are on when present, also written as name="".
For each expectation, decide whether the document meets it in substance. Then decide whether the whole attempt is correct: the teacher gets what they asked for, the widget markup would work as intended, and the content is factually right. An unmet requirement of the request, markup the widget cannot use, or a factual error makes the attempt incorrect.
Answer with JSON only: {"expectations": [{"met": true|false, "reason": "short"}], "correct": true|false, "summary": "one sentence on the main problem, or empty if correct"}.`

async function chat(messages) {
  const headers = {"content-type": "application/json", ...(preset.auth === "x-api-key" ? {"x-api-key": apiKey, "anthropic-version": "2023-06-01"} : {authorization: `Bearer ${apiKey}`})}
  for(let attempt = 1; attempt <= 4; attempt++) {
    const response = await fetch(`${preset.baseUrl}/chat/completions`, {method: "POST", headers,
      body: JSON.stringify({model, messages, reasoning_effort: effort})})
    if(response.status === 429 || response.status >= 500) { await new Promise(done => setTimeout(done, attempt * 5000)); continue }
    const value = await response.json()
    if(!response.ok) throw new Error(`${response.status} ${JSON.stringify(value).slice(0, 300)}`)
    return {text: value.choices?.[0]?.message?.content ?? "", usage: value.usage}
  }
  throw new Error("The judge model kept failing")
}

const parseVerdict = text => {
  const json = /\{[\s\S]*\}/.exec(text)?.[0]
  return json ? JSON.parse(json) : undefined
}

export async function judgeAttempt(record, evalCase) {
  const request = evalCase.requests.find(item => item.id === record.request)
  if(record.outcome !== "queued") return {correct: false, expectations: [], summary: `No change was queued (${record.outcome}${record.error ? `: ${record.error.slice(0, 200)}` : ""}).`, judged: false}
  const html = record.html.length > 60_000 ? `${record.html.slice(0, 60_000)}… (cut)` : record.html
  const prompt = `Request:\n${request.request}\n\nExpectations:\n${request.expectations.map((item, index) => `${index + 1}. ${item}`).join("\n")}\n\nAutomatic checks (manifest and data block schemas): ${record.checks.length ? record.checks.map(issue => issue.message).join("; ") : "no issues"}\n\nFinal document HTML:\n${html}`
  const {text, usage} = await chat([{role: "system", content: JUDGE_INSTRUCTIONS}, {role: "user", content: prompt}])
  const verdict = parseVerdict(text)
  if(!verdict || typeof verdict.correct !== "boolean") throw new Error(`Unreadable verdict: ${text.slice(0, 200)}`)
  return {...verdict, judged: true, usage}
}

if(import.meta.url === `file://${process.argv[1]}`) {
  const files = []
  for(const name of await readdir(runDir, {withFileTypes: true})) if(name.isDirectory()) {
    for(const file of await readdir(join(runDir, name.name))) if(/^r\d+-\d+\.json$/.test(file)) files.push(join(runDir, name.name, file))
  }
  const verdicts = []
  const queue = [...files]
  await Promise.all(Array.from({length: Math.min(concurrency, queue.length)}, async () => {
    while(queue.length) {
      const file = queue.shift()
      const target = file.replace(/\.json$/, `.verdict-${model}${args.suffix ?? ""}.json`)
      // Attempts this judge has graded keep their verdict; --again grades them anew.
      if(args.again !== "true" && await readFile(target, "utf8").then(() => true, () => false)) {
        const verdict = JSON.parse(await readFile(target, "utf8"))
        const record = JSON.parse(await readFile(file, "utf8"))
        verdicts.push({package: record.package, request: record.request, split: record.split, repeat: record.repeat, correct: verdict.correct, summary: verdict.summary})
        continue
      }
      const record = JSON.parse(await readFile(file, "utf8"))
      const evalCase = JSON.parse(await readFile(join("evals/cases", `${record.package}.json`), "utf8"))
      try {
        const verdict = await judgeAttempt(record, evalCase)
        await writeFile(target, JSON.stringify({judge: model, effort, ...verdict}, undefined, 2))
        verdicts.push({package: record.package, request: record.request, split: record.split, repeat: record.repeat, correct: verdict.correct, summary: verdict.summary})
      }
      catch(error) { console.log(`${file}: ${error.message}`) }
    }
  }))
  verdicts.sort((left, right) => `${left.package} ${left.request} ${left.repeat}`.localeCompare(`${right.package} ${right.request} ${right.repeat}`))
  const correct = verdicts.filter(verdict => verdict.correct).length
  await writeFile(join(runDir, `verdicts-${model}${args.suffix ?? ""}.json`), JSON.stringify({judge: model, effort, correct, total: verdicts.length, verdicts}, undefined, 2))
  console.log(`${model} judged ${verdicts.length} attempts: ${correct} correct (${Math.round(100 * correct / Math.max(1, verdicts.length))} %).`)
}
