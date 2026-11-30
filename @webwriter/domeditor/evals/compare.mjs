#!/usr/bin/env node
// Pass rates of evaluation runs by a judge, a paired comparison of two runs, and agreement of two judges.
//   node evals/compare.mjs <run dir> [<other run dir>] [--judge gpt-6-luna] [--split dev] [--agree opus]
// A run may be several runs of the same editor joined with "+", such as a baseline run twice: their repeats count together.
import {readdir, readFile} from "node:fs/promises"
import {join, basename} from "node:path"

const positional = process.argv.slice(2).filter((arg, index, all) => !arg.startsWith("--") && !all[index - 1]?.startsWith("--"))
const option = name => { const index = process.argv.indexOf(`--${name}`); return index > 0 ? process.argv[index + 1] : undefined }
const judge = option("judge") ?? "gpt-6-luna", split = option("split"), agree = option("agree")

/** Each attempt of a run (or of runs joined with "+") with its verdicts, keyed package/request/repeat. */
async function attempts(runDirs) {
  const result = new Map()
  for(const [part, runDir] of runDirs.split("+").entries()) for(const [key, attempt] of await runAttempts(runDir)) result.set(`${part}/${key}`, attempt)
  return result
}

async function runAttempts(runDir) {
  const result = new Map()
  for(const entry of await readdir(runDir, {withFileTypes: true})) if(entry.isDirectory()) {
    for(const file of await readdir(join(runDir, entry.name))) {
      const match = /^(r\d+)-(\d+)\.json$/.exec(file)
      if(!match) continue
      const record = JSON.parse(await readFile(join(runDir, entry.name, file), "utf8"))
      if(split && record.split !== split) continue
      const verdicts = {}
      for(const other of await readdir(join(runDir, entry.name))) {
        const verdict = new RegExp(`^${match[1]}-${match[2]}\\.verdict-(.+)\\.json$`).exec(other)
        if(verdict) verdicts[verdict[1]] = JSON.parse(await readFile(join(runDir, entry.name, other), "utf8"))
      }
      result.set(`${entry.name}/${match[1]}/${match[2]}`, {package: entry.name, request: match[1], repeat: Number(match[2]), split: record.split,
        outcome: record.outcome, checks: record.checks.length, rounds: record.rounds.length, ms: record.ms,
        tokens: record.rounds.reduce((sum, round) => sum + (round.usage?.total_tokens ?? 0), 0), verdicts})
    }
  }
  return result
}

const rate = list => list.length ? `${Math.round(100 * list.filter(Boolean).length / list.length)} % (${list.filter(Boolean).length}/${list.length})` : "-"
function describe(runDir, all) {
  const list = [...all.values()]
  const judged = list.filter(attempt => attempt.verdicts[judge])
  console.log(`${basename(runDir)}: ${list.length} attempts; queued ${rate(list.map(attempt => attempt.outcome === "queued"))}; checks clean ${rate(list.map(attempt => attempt.outcome === "queued" && !attempt.checks))}; ${judge} correct ${rate(judged.map(attempt => attempt.verdicts[judge].correct))}; mean ${(list.reduce((sum, attempt) => sum + attempt.rounds, 0) / Math.max(1, list.length)).toFixed(1)} rounds, ${Math.round(list.reduce((sum, attempt) => sum + attempt.ms, 0) / Math.max(1, list.length) / 1000)} s, ${Math.round(list.reduce((sum, attempt) => sum + attempt.tokens, 0) / Math.max(1, list.length))} tokens`)
  return judged
}

const first = await attempts(positional[0])
describe(positional[0], first)
if(agree) {
  const both = [...first.values()].filter(attempt => attempt.verdicts[judge] && attempt.verdicts[agree])
  const same = both.filter(attempt => attempt.verdicts[judge].correct === attempt.verdicts[agree].correct)
  console.log(`Agreement of ${judge} with ${agree}: ${rate(same.map(() => true).concat(both.filter(attempt => !same.includes(attempt)).map(() => false)))}`)
  for(const attempt of both.filter(attempt => !same.includes(attempt))) console.log(`  ${attempt.package}/${attempt.request}#${attempt.repeat}: ${judge} ${attempt.verdicts[judge].correct}, ${agree} ${attempt.verdicts[agree].correct}`)
}
if(positional[1]) {
  const second = await attempts(positional[1])
  describe(positional[1], second)
  // Paired by request: the share of correct repeats in each run, then which run did better.
  const requests = new Map()
  for(const [run, all] of [[0, first], [1, second]]) for(const attempt of all.values()) {
    if(!attempt.verdicts[judge]) continue
    const key = `${attempt.package}/${attempt.request}`
    const entry = requests.get(key) ?? [[], []]
    entry[run].push(attempt.verdicts[judge].correct)
    requests.set(key, entry)
  }
  let better = 0, worse = 0, same = 0, delta = 0, paired = 0
  for(const [, [left, right]] of requests) {
    if(!left.length || !right.length) continue
    const difference = right.filter(Boolean).length / right.length - left.filter(Boolean).length / left.length
    paired++
    delta += difference
    if(difference > 0) better++
    else if(difference < 0) worse++
    else same++
  }
  console.log(`Paired over ${paired} requests: second run better on ${better}, worse on ${worse}, equal on ${same}; mean change ${(100 * delta / Math.max(1, paired)).toFixed(1)} points.`)
}
