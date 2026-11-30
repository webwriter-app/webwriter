#!/usr/bin/env node
// Judges the attempts of an evaluation run against each request's expectations with a model.
//   node evals/judge.mjs <run dir> [--provider openai] [--model gpt-6-luna] [--effort medium] [--concurrency 6]
//   node evals/judge.mjs <run dir> --export sonnet | --collect sonnet   (workers grade; see evals/README.md)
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
Examples in an expectation (after 'for example', 'such as' or 'e.g.') illustrate its requirement: an attempt need not contain every example, and another way to meet the requirement is fine.
When you also get the document before the request, the teacher expects everything the request does not concern to stay as it was. When the turn had to leave the document unchanged, such as a request for an explanation, grade the assistant's chat answer. Earlier turns, a selection and attachments are what the assistant had to work with.
Answer with JSON only: {"expectations": [{"met": true|false, "reason": "short"}], "correct": true|false, "summary": "one sentence on the main problem, or empty if correct"}.`

async function chat(messages) {
  const headers = {"content-type": "application/json", ...(preset.auth === "x-api-key" ? {"x-api-key": apiKey, "anthropic-version": "2023-06-01"} : {authorization: `Bearer ${apiKey}`})}
  for(let attempt = 1; attempt <= 8; attempt++) {
    const response = await fetch(`${preset.baseUrl}/chat/completions`, {method: "POST", headers,
      body: JSON.stringify({model, messages, reasoning_effort: effort})})
    if(response.status === 429 || response.status >= 500) {
      const text = await response.text()
      // A spending cap does not lift by waiting; a rate limit does.
      if(/insufficient_quota|spend limit|billing/i.test(text)) throw new Error(`The judge's provider refuses requests until its spending limit is raised: ${text.replace(/\s+/g, " ").slice(0, 200)}`)
      const reset = Number(response.headers.get("retry-after")) || Number.parseFloat(response.headers.get("x-ratelimit-reset-tokens") ?? "") || 0
      await new Promise(done => setTimeout(done, Math.max(reset * 1000, Math.min(60_000, 2500 * 2 ** attempt))))
      continue
    }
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

const clip = (text, limit = 60_000) => text.length > limit ? `${text.slice(0, limit)}… (cut)` : text
// The placeholder every widget request starts from says nothing about what had to be preserved.
const placeholder = /^<h1[^>]*>Lesson<\/h1><p>Today's lesson page\.<\/p>$/

/** The grading prompt for an attempt, or the verdict itself where no model needs to judge (nothing was queued). */
export function judgePrompt(record, evalCase) {
  const request = evalCase.requests.find(item => item.id === record.request)
  const expectChange = (record.expect ?? request.expect ?? "change") !== "no-change"
  if(expectChange && record.outcome !== "queued") return {verdict: {correct: false, expectations: [], summary: `No change was queued (${record.outcome}${record.error ? `: ${record.error.slice(0, 200)}` : ""}).`, judged: false}}
  if(!expectChange && record.outcome !== "no-change") return {verdict: {correct: false, expectations: [], judged: false,
    summary: record.outcome === "queued" ? "A change was queued, although the turn had to leave the document as it was." : `The turn failed${record.error ? `: ${record.error.slice(0, 200)}` : ""}.`}}
  // The graded turn's proposal: earlier turns' proposals come first and carry a lower turn number.
  const lastProposal = record.proposals?.filter(proposal => (proposal.turn ?? 0) === (record.turns?.length ?? 0)).at(-1)
  const showSummary = request.expectations.some(item => /\bsummary\b|\bchat\b/i.test(item))
  const prompt = [
    `Request:\n${record.requestText ?? request.request}`,
    record.turns?.length && `Earlier turns of this conversation:\n${record.turns.map((turn, index) => `${index + 1}. Teacher: ${turn.request}\n   Result: ${turn.summary ? `change ${turn.decision === "reject" ? "rejected" : "accepted"}: ${turn.summary}` : turn.response ?? turn.error ?? "no change"}`).join("\n")}`,
    record.selection !== undefined && `Text the teacher had selected:\n${record.selection}`,
    record.attachments?.length && `Attachments:\n${record.attachments.map(file => `- ${file.name} (${file.kind})${file.text ? `:\n${file.text}` : ""}`).join("\n")}`,
    `Expectations:\n${request.expectations.map((item, index) => `${index + 1}. ${item}`).join("\n")}`,
    `Automatic checks (manifest and data block schemas, and document checks where the request asks for them): ${record.checks.length ? record.checks.map(issue => issue.message).join("; ") : "no issues"}`,
    record.startHtml && !placeholder.test(record.startHtml) && `Document before the request:\n${clip(record.startHtml, 30_000)}`,
    record.outcome !== "queued" && record.response && `The assistant's answer in the chat:\n${record.response}`,
    showSummary && record.outcome === "queued" && lastProposal && `The assistant's summary of its change, shown to the teacher in the chat:\n${lastProposal.summary}`,
    request.expectations.some(item => /next prompt/i.test(item)) && `Next prompt the assistant suggested to the teacher: ${lastProposal?.nextPrompt ?? "(none)"}`,
    record.media?.length && `Media from the assistant's search_media results that the final document uses (address: title, kind, license):\n${record.media.map(item => `- ${item.url}: ${item.title || "(no title)"}, ${item.kind}, ${item.license}`).join("\n")}`,
    `${expectChange ? "Final document HTML" : "Document after the turn"}:\n${clip(record.html)}`,
  ].filter(Boolean).join("\n\n")
  return {prompt}
}

export async function judgeAttempt(record, evalCase) {
  const {verdict: given, prompt} = judgePrompt(record, evalCase)
  if(given) return given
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
  const entry = (record, verdict) => ({package: record.package, request: record.request, split: record.split, repeat: record.repeat, correct: verdict.correct, summary: verdict.summary})
  // Workers can grade instead of an API model (see evals/README.md): --export <name> writes each attempt's
  // grading prompt and a queue of them, --collect <name> gathers the verdicts the workers wrote.
  const workerJudge = args.export ?? args.collect
  if(workerJudge) {
    const queue = [], missing = []
    for(const file of files) {
      const target = file.replace(/\.json$/, `.verdict-${workerJudge}.json`)
      const saved = await readFile(target, "utf8").then(text => JSON.parse(text), () => undefined)
      const record = JSON.parse(await readFile(file, "utf8"))
      const evalCase = JSON.parse(await readFile(join("evals/cases", `${record.package}.json`), "utf8"))
      const expected = evalCase.requests.find(item => item.id === record.request).expectations.length
      if(typeof saved?.correct === "boolean" && (saved.judged === false || saved.expectations?.length === expected)) { verdicts.push(entry(record, saved)); continue }
      if(args.collect) { missing.push(file); continue }
      const {verdict, prompt} = judgePrompt(record, evalCase)
      if(verdict) {
        await writeFile(target, JSON.stringify({judge: workerJudge, ...verdict}, undefined, 2))
        verdicts.push(entry(record, verdict))
        continue
      }
      const promptFile = file.replace(/\.json$/, `.judge-${workerJudge}.txt`)
      await writeFile(promptFile, `${JUDGE_INSTRUCTIONS}\n\n${prompt}\n\nWrite your verdict as JSON, and nothing else, to ${resolve(target)}, with exactly ${expected} expectation entries in the order of the expectations above: {"judge": "${workerJudge}", "expectations": [{"met": true|false, "reason": "short"}], "correct": true|false, "summary": "one sentence on the main problem, or empty if correct"}`)
      queue.push(resolve(promptFile))
    }
    if(args.export) {
      await writeFile(join(runDir, `judge-queue-${workerJudge}.txt`), queue.map(line => `${line}\n`).join(""))
      console.log(`${queue.length} attempts of ${files.length} need a worker's verdict: ${join(runDir, `judge-queue-${workerJudge}.txt`)}`)
    }
    else {
      verdicts.sort((left, right) => `${left.package} ${left.request} ${left.repeat}`.localeCompare(`${right.package} ${right.request} ${right.repeat}`))
      const correct = verdicts.filter(verdict => verdict.correct).length
      await writeFile(join(runDir, `verdicts-${workerJudge}.json`), JSON.stringify({judge: workerJudge, correct, total: verdicts.length, verdicts}, undefined, 2))
      console.log(`${workerJudge}: ${verdicts.length} of ${files.length} attempts graded, ${correct} correct (${Math.round(100 * correct / Math.max(1, verdicts.length))} %).${missing.length ? ` Missing or invalid: ${missing.length} (first ${missing[0]}).` : ""}`)
    }
  }
  else {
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
}
