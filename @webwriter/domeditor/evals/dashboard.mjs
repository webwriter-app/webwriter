#!/usr/bin/env node
// Writes a self-contained results page from judged evaluation runs.
//   node evals/dashboard.mjs [--judge gpt-6-luna-v2] [--current-judge gpt-6-luna-v3] [--final-judge sonnet] [--out evals/runs/dashboard.html]
// The runs it reads are listed below; a run that is missing or not judged yet shows as pending.
import {readdir, readFile, writeFile} from "node:fs/promises"
import {join} from "node:path"

const option = name => { const index = process.argv.indexOf(`--${name}`); return index > 0 ? process.argv[index + 1] : undefined }
const judge = option("judge") ?? "gpt-6-luna-v2"
// The iterations across all categories are graded by the recalibrated judge.
const currentJudge = option("current-judge") ?? "gpt-6-luna-v3"
const out = option("out") ?? "evals/runs/dashboard.html"

const categories = {
  accessibility: "Accessibility", attachments: "Attachments", edits: "Edits of lessons", german: "German", layouts: "Slides, board, canvas",
  lessons: "Whole lessons", "multi-turn": "Multi-turn", robustness: "Robustness", selection: "Selection", "stock-prompts": "Stock prompts",
}
const models = [
  {id: "haiku", label: "Haiku 5.5", family: "Anthropic"}, {id: "sonnet", label: "Sonnet 5.5", family: "Anthropic"}, {id: "opus", label: "Opus 5.5", family: "Anthropic"},
  {id: "luna", label: "Luna 6", family: "OpenAI"}, {id: "terra", label: "Terra 6.1", family: "OpenAI"}, {id: "sol", label: "Sol 6.2", family: "OpenAI"},
]
const stages = [
  {id: "baseline", label: "Baseline", runs: "categories-baseline"},
  {id: "media", label: "Media search", runs: "categories-it1-media"},
  {id: "fixes", label: "Editor fixes", runs: "categories-it2-fixes"},
]

/** Judged verdicts of a run, and how many attempts it recorded. */
async function run(name, judgeName = judge) {
  const dir = join("evals/runs", name)
  let attempts = 0, verdicts = []
  try {
    for(const entry of await readdir(dir, {withFileTypes: true})) if(entry.isDirectory()) {
      attempts += (await readdir(join(dir, entry.name))).filter(file => /^r\d+-\d+\.json$/.test(file)).length
    }
    verdicts = JSON.parse(await readFile(join(dir, `verdicts-${judgeName}.json`), "utf8")).verdicts
  }
  catch { /* A run not made or not judged yet counts as pending. */ }
  return {attempts, verdicts}
}
const score = list => ({correct: list.filter(item => item.correct).length, total: list.length})
const group = verdict => verdict.package === "builtin" ? "builtin" : categories[verdict.package] ? "categories" : "widgets"

const data = {generated: new Date().toISOString(), judge, currentJudge, categories: [], stages: [], comparison: [], earlier: [], improvement: [], holdoutChange: [], final: [], finalGroups: []}

// The final benchmark: every case file, both splits, graded by Sonnet workers (judge.mjs --export/--collect).
const finalJudge = option("final-judge") ?? "sonnet"
const finalGroups = [
  ["widgets", "Widget requests"], ["builtin", "Built-in"], ["categories", "Ten categories"], ["complex", "Complex requests"], ["media", "Media"],
]
const finalGroup = verdict => ["complex", "media"].includes(verdict.package) ? verdict.package : group(verdict)
data.finalGroups = finalGroups.map(([id, label]) => ({id, label}))
// A run stopped part-way is compared on the case files every model finished: all requests at all repeats.
const caseRequests = Object.fromEntries(await Promise.all((await readdir("evals/cases")).filter(file => file.endsWith(".json"))
  .map(async file => [file.slice(0, -5), (JSON.parse(await readFile(join("evals/cases", file), "utf8")).requests ?? []).length])))
const finishedFiles = async name => {
  const repeats = await readFile(join("evals/runs", name, "run.json"), "utf8").then(text => JSON.parse(text).repeats, () => 0)
  const done = new Set()
  for(const [file, count] of Object.entries(caseRequests)) {
    const attempts = await readdir(join("evals/runs", name, file)).then(files => files.filter(item => /^r\d+-\d+\.json$/.test(item)).length, () => 0)
    if(repeats && count && attempts >= count * repeats) done.add(file)
  }
  return Object.assign(done, {repeats})
}
const finished = await Promise.all(models.map(model => finishedFiles(`final-${model.id}`)))
const shared = new Set([...finished[0]].filter(file => finished.every(set => set.has(file))))
data.finalShared = {files: [...shared].sort(), requests: [...shared].reduce((sum, file) => sum + caseRequests[file], 0), total: Object.keys(caseRequests).length}
for(const [index, model] of models.entries()) {
  const {attempts, verdicts: allVerdicts} = await run(`final-${model.id}`, finalJudge)
  const verdicts = allVerdicts.filter(item => shared.has(item.package))
  const byCategory = {}
  for(const verdict of verdicts) {
    const name = categories[verdict.package] ?? (verdict.package === "complex" ? "Complex requests" : verdict.package === "media" ? "Media" : verdict.package === "builtin" ? "Built-in" : "Widget requests")
    ;(byCategory[name] ??= []).push(verdict)
  }
  const sharedAttempts = [...shared].reduce((sum, file) => sum + caseRequests[file] * finished[index].repeats, 0)
  data.final.push({model: model.label, family: model.family, attempts: attempts ? sharedAttempts : 0, ran: attempts, finishedFiles: finished[index].size, everything: score(allVerdicts),
    ...score(verdicts), holdout: score(verdicts.filter(item => item.split === "holdout")),
    groups: Object.fromEntries(finalGroups.map(([id]) => [id, score(verdicts.filter(item => finalGroup(item) === id))])),
    categories: Object.fromEntries(Object.entries(byCategory).map(([name, list]) => [name, score(list)]))})
}

// All categories: dev requests at the two-copy baseline and after each iteration, and the holdout requests
// before the first iteration (the model comparison) and after the last.
const improvementStages = [
  {label: "Baseline", runs: ["base2-a", "base2-b"]},
  {label: "Iteration 1", runs: ["iter1"]},
  {label: "Iteration 2", runs: ["iter2"]},
]
for(const model of models.filter(item => ["haiku", "luna"].includes(item.id))) {
  for(const stage of improvementStages) {
    const verdicts = (await Promise.all(stage.runs.map(name => run(`${name}-${model.id}`, currentJudge)))).flatMap(result => result.verdicts)
    data.improvement.push({stage: stage.label, model: model.label, ...score(verdicts.filter(item => item.split === "dev"))})
  }
  const before = await run(`compare-holdout-${model.id}`, currentJudge), after = await run(`holdout-iter2-${model.id}`, currentJudge)
  data.holdoutChange.push({benchmark: "Holdout requests", model: model.label, before: score(before.verdicts), after: score(after.verdicts),
    beforeLabel: "Before iteration 1", afterLabel: "After iteration 2"})
}

// The new categories: each stage per model, by category and split.
for(const stage of stages) for(const model of models.filter(item => ["haiku", "luna"].includes(item.id))) {
  const {verdicts} = await run(`${stage.runs}-${model.id}`)
  for(const [id, label] of Object.entries(categories)) for(const split of ["dev", "holdout"]) {
    const list = verdicts.filter(item => item.package === id && item.split === split)
    if(list.length) data.categories.push({stage: stage.id, model: model.label, category: label, split, ...score(list)})
  }
  const dev = verdicts.filter(item => categories[item.package] && item.split === "dev")
  data.stages.push({stage: stage.label, model: model.label, ...score(dev)})
}

// The comparison on the holdout requests of the whole benchmark.
for(const model of models) {
  const {attempts, verdicts} = await run(`compare-holdout-${model.id}`)
  data.comparison.push({model: model.label, family: model.family, attempts, ...score(verdicts),
    groups: Object.fromEntries(["widgets", "builtin", "categories"].map(name => [name, score(verdicts.filter(item => group(item) === name))]))})
}

// Earlier results: holdout widget requests of the first and the final editor, and the authoring guide off and on.
for(const [model, label] of [["haiku", "Haiku 5.5"], ["luna", "Luna 6"]]) {
  const before = (await run(`baseline-${model}-medium`)).verdicts.filter(item => item.split === "holdout" && group(item) === "widgets")
  const after = (await run(`final-holdout-${model}`)).verdicts.filter(item => group(item) === "widgets")
  data.earlier.push({benchmark: "Widget requests (holdout)", model: label, before: score(before), after: score(after), beforeLabel: "First editor", afterLabel: "Final editor"})
  const off = (await run(`ab-builtin-noguide-${model}`)).verdicts, on = (await run(`ab-builtin-guide-${model}`)).verdicts
  data.earlier.push({benchmark: "Built-in elements (all requests)", model: label, before: score(off), after: score(on), beforeLabel: "Guide off", afterLabel: "Guide on"})
}

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>WebWriter AI Benchmark</title>
<style>
/* A lab report: summary first, then each comparison under a heading that says what it shows. */
:root {
  --bg: #f6f7f4; --panel: #ffffff; --fg: #1d2420; --muted: #5c6862; --line: #d9ded9;
  --anthropic: #b4542f; --openai: #2c6e8f; --before: #a9b3ad; --good: #2f7d4a; --bad: #b23b3b;
  --font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --mono: ui-monospace, "SF Mono", Menlo, monospace;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) { --bg: #141815; --panel: #1c211e; --fg: #e5ebe6; --muted: #9aa6a0; --line: #303833;
    --anthropic: #e08a63; --openai: #6fb0d0; --before: #5d6762; --good: #6cc48a; --bad: #ec7f7f; color-scheme: dark; }
}
:root[data-theme="dark"] { --bg: #141815; --panel: #1c211e; --fg: #e5ebe6; --muted: #9aa6a0; --line: #303833;
  --anthropic: #e08a63; --openai: #6fb0d0; --before: #5d6762; --good: #6cc48a; --bad: #ec7f7f; color-scheme: dark; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.5 var(--font); }
main { max-width: 1080px; margin: 0 auto; padding-block: 32px 64px; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); display: grid; gap: 40px; }
h1 { font-size: 30px; line-height: 1.2; margin: 0; text-wrap: balance; }
h2 { font-size: 19px; margin: 0; text-wrap: balance; }
p { margin: 0; }
.lede { font-size: 17px; max-width: 68ch; margin-top: 10px; }
.meta { color: var(--muted); font-size: 13px; margin-top: 6px; }
section { display: grid; gap: 14px; }
.note { color: var(--muted); font-size: 13px; max-width: 74ch; }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 20px; min-width: 0; }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 16px; align-items: start; }
.legend { display: flex; flex-wrap: wrap; gap: 16px; font-size: 13px; color: var(--muted); }
.swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
.bars { display: grid; gap: 10px; }
.bar-row { display: grid; grid-template-columns: 7.5rem minmax(0, 1fr) 11rem; align-items: center; gap: 12px; }
.earlier .bar-row { grid-template-columns: 11rem minmax(0, 1fr) 7rem; }
.bar-label { font-weight: 600; }
.bar-track { height: 18px; background: color-mix(in srgb, var(--line) 55%, transparent); border-radius: 3px; position: relative; overflow: hidden; }
.bar-fill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; }
.bar-fill.partial { background: transparent !important; border: 2px dashed currentColor; }
.bar-value { font-variant-numeric: tabular-nums; font-size: 13px; }
.bar-value b { font-size: 15px; }
.pill { display: inline-block; font-size: 11px; padding: 1px 7px; border-radius: 99px; border: 1px solid var(--line); color: var(--muted); margin-left: 6px; white-space: nowrap; }
.family { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin-top: 6px; }
.table-wrap { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
th, td { text-align: right; padding: 7px 10px; border-bottom: 1px solid var(--line); white-space: nowrap; }
th:first-child, td:first-child { text-align: left; }
th { color: var(--muted); font-size: 12px; font-weight: 600; }
td.na { color: var(--muted); }
.delta-up { color: var(--good); } .delta-down { color: var(--bad); }
svg { display: block; width: 100%; height: auto; overflow: visible; }
svg text { fill: var(--muted); font: 12px var(--font); }
svg .grid { stroke: var(--line); }
.dumbbells { display: grid; gap: 12px; }
.db-row { display: grid; grid-template-columns: 9.5rem minmax(0, 1fr); gap: 12px; align-items: center; }
.db-tracks { display: grid; gap: 4px; }
.db-track { display: grid; grid-template-columns: minmax(0, 1fr) 8.5rem; gap: 8px; align-items: center; }
.db-axis { position: relative; height: 14px; }
.db-axis::before { content: ""; position: absolute; left: 0; right: 0; top: 6px; border-top: 1px dashed var(--line); }
.db-line { position: absolute; top: 6px; height: 2px; }
.db-dot { position: absolute; top: 2px; width: 10px; height: 10px; border-radius: 50%; transform: translateX(-5px); }
.db-dot.before { background: var(--panel); border: 2px solid var(--before); }
.db-value { font-size: 12px; font-variant-numeric: tabular-nums; color: var(--muted); white-space: nowrap; }
details summary { cursor: pointer; color: var(--muted); }
details ul { color: var(--muted); font-size: 13px; max-width: 78ch; padding-left: 20px; }
:focus-visible { outline: 2px solid var(--openai); outline-offset: 2px; }
@media (max-width: 560px) {
  .bar-row, .earlier .bar-row { grid-template-columns: 5.5rem minmax(0, 1fr); }
  .bar-value { grid-column: 2; }
  .db-row { grid-template-columns: 1fr; }
}
</style>
</head>
<body>
<main>
  <header>
    <h1>WebWriter AI Benchmark</h1>
    <p class="lede" id="lede"></p>
    <p class="meta" id="meta"></p>
  </header>

  <section id="final">
    <h2>Final benchmark</h2>
    <p class="note" id="final-note"></p>
    <div class="legend"><span><i class="swatch" style="background: var(--anthropic)"></i>Anthropic</span><span><i class="swatch" style="background: var(--openai)"></i>OpenAI</span></div>
    <div class="card"><div class="bars" id="final-bars"></div></div>
    <div class="card table-wrap"><table id="final-groups"><thead></thead><tbody></tbody></table></div>
    <div class="card table-wrap"><table id="final-categories"><thead></thead><tbody></tbody></table></div>
  </section>

  <section id="models">
    <h2>Afternoon comparison (holdout, gpt-6-luna judge)</h2>
    <p class="note">72 holdout requests: 29 widget requests, 3 built-in and 40 from the new categories. Haiku and Luna ran each request three times, the larger models once. A dashed bar is not fully judged yet: its number covers only the judged attempts.</p>
    <div class="legend"><span><i class="swatch" style="background: var(--anthropic)"></i>Anthropic</span><span><i class="swatch" style="background: var(--openai)"></i>OpenAI</span></div>
    <div class="card"><div class="bars" id="model-bars"></div></div>
    <div class="card table-wrap"><table id="group-table"><thead><tr><th>Model</th><th>Widget requests</th><th>Built-in</th><th>New categories</th><th>All</th><th>Judged</th></tr></thead><tbody></tbody></table></div>
  </section>

  <section id="improvement">
    <h2>Improving all categories</h2>
    <p class="note">The dev requests of every case file (94 requests, three repeats each; the baseline is two copies of six repeats in all), and the 72 holdout requests before and after. Iteration 1: PDF attachments read as text, whole-document rewrites only on request, a rule for the document's language. Iteration 2: the document's language in every document read, short or generic headings kept when adding to a page, headings updated with the content they name, and clearer quiz and word puzzle references. Both runs after iteration 2 predate its last change: a request to make the whole page may now rename a generic title, which the holdout run showed was missing (attachments r8). Graded by judge v3; a run moves by about ±5 points (Haiku) and ±4 points (Luna) on its own.</p>
    <div class="grid2">
      <div class="card"><svg id="improvement-chart" role="img" aria-label="Dev pass rate per model at the baseline and after each iteration"></svg></div>
      <div class="earlier" id="holdout-change"></div>
    </div>
  </section>

  <section id="iterations">
    <h2>Iterations on the new categories</h2>
    <p class="note">Share of correct attempts on the 60 dev requests of the ten new categories, three repeats each. Iteration 1 added the media search, iteration 2 the editor fixes: clearer error messages, selection handling, document themes, and briefs for layouts and accessibility. With three repeats a run moves by about ±7 points on its own.</p>
    <div class="grid2">
      <div class="card"><svg id="stage-chart" role="img" aria-label="Dev pass rate per model at baseline, after the media search and after the editor fixes"></svg></div>
      <div class="card">
        <div class="legend" style="margin-bottom: 12px"><span><i class="swatch" style="background: var(--before)"></i>Baseline</span><span><i class="swatch" style="background: var(--anthropic)"></i>Haiku after the fixes</span><span><i class="swatch" style="background: var(--openai)"></i>Luna after the fixes</span></div>
        <div class="dumbbells" id="category-change"></div>
      </div>
    </div>
  </section>

  <section id="baseline">
    <h2>Baseline by category</h2>
    <p class="note">The editor before the iterations, all 100 requests of the new categories, three repeats each.</p>
    <div class="card table-wrap"><table id="baseline-table"><thead><tr><th>Category</th><th>Haiku dev</th><th>Haiku holdout</th><th>Luna dev</th><th>Luna holdout</th></tr></thead><tbody></tbody></table></div>
  </section>

  <section id="earlier">
    <h2>Widget requests and the authoring guide</h2>
    <p class="note">From the overnight run before the new categories: holdout widget requests for the first and the final editor, and the built-in elements case with the authoring guide left out and included.</p>
    <div class="grid2 earlier" id="earlier-cards"></div>
  </section>

  <details>
    <summary>How these numbers are made</summary>
    <ul>
      <li>Each request runs through WebWriter's real AI path (system prompt, tools, queue-time checks) on an in-process editor with the widget packages loaded from their folders.</li>
      <li>A gpt-6-luna judge grades each attempt against expectations written at requirement level. It agreed with Opus judges that read the widget sources on 105 of 116 attempts (91 %), and it errs on the strict side.</li>
      <li>Every request is dev or holdout. Changes were chosen from dev results only; holdout requests serve the final comparison.</li>
      <li>Automatic checks (widget markup, preserved content, addresses, accessibility) feed the judge but do not decide on their own.</li>
      <li>A model that is not fully judged shows the share of its judged attempts; the rest wait for the judge.</li>
    </ul>
  </details>
</main>
<script>
const data = ${JSON.stringify(data).replaceAll("<", "\\u003c")};
const pct = ({correct, total}) => total ? Math.round(100 * correct / total) : null;
const fmt = value => value === null ? "–" : value + " %";
const familyColor = family => family === "Anthropic" ? "var(--anthropic)" : "var(--openai)";
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };

// Final benchmark: bars, groups and categories per model.
document.getElementById("final-note").textContent = "The run was stopped part-way to stay within the API budget, so models are compared on the "
  + data.finalShared.files.length + " of " + data.finalShared.total + " case files that every model finished (" + data.finalShared.requests + " requests, dev and holdout): "
  + data.finalShared.files.join(", ") + ". Haiku and Luna ran each request three times, the larger models twice, with the editor's check round and review on. Graded by Sonnet workers, which agreed with Opus judges on 97 % of 173 calibration attempts."
const finalBars = document.getElementById("final-bars")
for(const family of ["Anthropic", "OpenAI"]) {
  finalBars.append(el("div", {className: "family", textContent: family}))
  for(const row of data.final.filter(item => item.family === family)) {
    const rate = pct(row), partial = row.total < row.attempts
    const fill = el("div", {className: "bar-fill" + (partial ? " partial" : ""), hidden: !row.total})
    fill.style.width = (rate ?? 0) + "%"; fill.style.background = familyColor(family); fill.style.color = familyColor(family)
    const value = el("span", {className: "bar-value"}, el("b", {textContent: fmt(rate)}))
    value.append(el("span", {className: "pill", textContent: !row.attempts ? "not run" : row.correct + "/" + row.total + " · holdout " + fmt(pct(row.holdout))}))
    finalBars.append(el("div", {className: "bar-row"}, el("span", {className: "bar-label", textContent: row.model}), el("div", {className: "bar-track"}, fill), value))
  }
}
const cell = score => {
  const value = pct(score)
  const td = el("td", {className: value === null ? "na" : "", textContent: fmt(value), title: score.total ? score.correct + " of " + score.total : "no attempts"})
  // Shade from red (50 % and below) to green (100 %).
  if(value !== null) td.style.background = "color-mix(in oklab, " + (value >= 75 ? "var(--good)" : "var(--bad)") + " " + Math.round(Math.min(40, Math.abs(value - 75) * 1.6)) + "%, transparent)"
  return td
}
const shownGroups = data.finalGroups.filter(item => data.final.some(row => row.groups[item.id].total))
document.querySelector("#final-groups thead").append(el("tr", {}, el("th", {textContent: "Model"}), ...shownGroups.map(item => el("th", {textContent: item.label})), el("th", {textContent: "Shared files"}), el("th", {textContent: "Holdout"}), el("th", {textContent: "Everything it ran"})))
for(const row of data.final) document.querySelector("#final-groups tbody").append(el("tr", {}, el("td", {textContent: row.model}), ...shownGroups.map(item => cell(row.groups[item.id])), cell(row), cell(row.holdout),
  el("td", {textContent: fmt(pct(row.everything)) + " of " + row.ran + " (" + row.finishedFiles + " files)", title: "All graded attempts of this model, including case files the others did not reach"})))
const categoryNames = [...new Set(data.final.flatMap(row => Object.keys(row.categories)))].sort((a, b) => a.localeCompare(b))
document.querySelector("#final-categories thead").append(el("tr", {}, el("th", {textContent: "Category"}), ...data.final.map(row => el("th", {textContent: row.model}))))
for(const name of categoryNames) document.querySelector("#final-categories tbody").append(el("tr", {}, el("td", {textContent: name}), ...data.final.map(row => cell(row.categories[name] ?? {correct: 0, total: 0}))))

// Summary sentence: the best fully judged model, and what still waits.
const judged = data.comparison.filter(row => row.total && row.total === row.attempts);
const leader = judged.slice().sort((a, b) => pct(b) - pct(a))[0];
const pending = data.comparison.filter(row => row.attempts && row.total < row.attempts).map(row => row.model);
const missing = data.comparison.filter(row => !row.attempts).map(row => row.model);
const finalDone = data.final.filter(row => row.total && row.total === row.attempts)
const finalLeader = finalDone.slice().sort((a, b) => pct(b) - pct(a))[0]
if(finalLeader) document.getElementById("lede").textContent = "On the " + data.finalShared.requests + " requests every model finished, " + finalLeader.model + " scores highest at " + pct(finalLeader) + " % correct"
  + (finalDone.length < data.final.length ? ", with " + (data.final.length - finalDone.length) + " models not fully graded yet." : ".")
else document.getElementById("lede").textContent = (leader ? "On the 72 holdout requests, " + leader.model + " scores highest" + (pending.length || missing.length ? " so far" : "") + " at " + pct(leader) + " % correct." : "No model is fully judged yet.")
  + (pending.length ? " Not fully judged yet: " + pending.join(", ") + "." : "") + (missing.length ? " Not run yet: " + missing.join(", ") + "." : "");
document.getElementById("meta").textContent = "Final benchmark judged by Sonnet workers; earlier sections by " + data.judge + " and " + data.currentJudge + " · generated " + new Date(data.generated).toLocaleString("en-GB", {dateStyle: "medium", timeStyle: "short"});

// Model bars, grouped by family.
const bars = document.getElementById("model-bars");
for(const family of ["Anthropic", "OpenAI"]) {
  bars.append(el("div", {className: "family", textContent: family}));
  for(const row of data.comparison.filter(item => item.family === family)) {
    const rate = pct(row), partial = row.total < row.attempts;
    const fill = el("div", {className: "bar-fill" + (partial ? " partial" : ""), hidden: !row.total});
    fill.style.width = (rate ?? 0) + "%"; fill.style.background = familyColor(family); fill.style.color = familyColor(family);
    const value = el("span", {className: "bar-value"}, el("b", {textContent: fmt(rate)}));
    if(partial) value.append(el("span", {className: "pill", textContent: row.total + " of " + row.attempts + " judged"}));
    else if(row.total) value.append(el("span", {className: "pill", textContent: row.correct + "/" + row.total}));
    bars.append(el("div", {className: "bar-row"}, el("span", {className: "bar-label", textContent: row.model}), el("div", {className: "bar-track"}, fill), value));
  }
}

// Group table.
const groupBody = document.querySelector("#group-table tbody");
for(const row of data.comparison) {
  const cells = [row.groups.widgets, row.groups.builtin, row.groups.categories, row].map(score => {
    const value = pct(score);
    return el("td", {className: value === null ? "na" : "", textContent: fmt(value), title: score.correct + " of " + score.total});
  });
  groupBody.append(el("tr", {}, el("td", {textContent: row.model}), ...cells, el("td", {textContent: row.total + " / " + row.attempts})));
}

// Stage chart: dev pass rate per model across the iterations, point to point.
function drawStages(svgId, rows) {
  const svg = document.getElementById(svgId);
  const width = svg.parentElement.clientWidth - 40, height = 260, margin = {top: 18, right: 92, bottom: 34, left: 40};
  svg.setAttribute("viewBox", "0 0 " + width + " " + height);
  svg.replaceChildren();
  const ns = "http://www.w3.org/2000/svg";
  const add = (tag, attrs, text) => { const node = document.createElementNS(ns, tag); for(const [key, value] of Object.entries(attrs)) node.setAttribute(key, value); if(text !== undefined) node.textContent = text; svg.append(node); return node; };
  const stageNames = [...new Set(rows.map(row => row.stage))];
  const rates = rows.map(pct).filter(value => value !== null);
  if(!rates.length) { add("text", {x: 0, y: 20}, "No judged runs yet"); return; }
  const low = Math.max(0, Math.floor((Math.min(...rates) - 5) / 10) * 10), high = Math.min(100, Math.ceil((Math.max(...rates) + 5) / 10) * 10);
  const x = index => margin.left + index * (width - margin.left - margin.right) / Math.max(1, stageNames.length - 1);
  const y = value => margin.top + (high - value) / (high - low) * (height - margin.top - margin.bottom);
  for(let tick = low; tick <= high; tick += 10) { add("line", {class: "grid", x1: margin.left, x2: width - margin.right, y1: y(tick), y2: y(tick)}); add("text", {x: margin.left - 8, y: y(tick) + 4, "text-anchor": "end"}, tick + " %"); }
  stageNames.forEach((name, index) => add("text", {x: x(index), y: height - 10, "text-anchor": index === 0 ? "start" : index === stageNames.length - 1 ? "end" : "middle"}, name));
  const series = [["Haiku 5.5", "var(--anthropic)"], ["Luna 6", "var(--openai)"]].map(([model, color]) => ({model, color,
    points: stageNames.map((name, index) => ({index, rate: pct(rows.find(row => row.stage === name && row.model === model) ?? {total: 0})})).filter(point => point.rate !== null)}));
  for(const {color, points} of series) {
    add("polyline", {points: points.map(point => x(point.index) + "," + y(point.rate)).join(" "), fill: "none", stroke: color, "stroke-width": 2.5});
    for(const point of points) add("circle", {cx: x(point.index), cy: y(point.rate), r: 4.5, fill: color});
  }
  // Values: the higher model's above its point, the lower one's below, one label where both are equal.
  stageNames.forEach((name, index) => {
    const here = series.map(item => ({...item, point: item.points.find(point => point.index === index)})).filter(item => item.point);
    here.forEach(item => {
      const others = here.filter(other => other !== item);
      if(others.some(other => other.point.rate === item.point.rate) && here.indexOf(item) > 0) return;
      const below = others.some(other => other.point.rate > item.point.rate);
      add("text", {x: x(index), y: y(item.point.rate) + (below ? 20 : -10), "text-anchor": "middle", style: "fill: var(--fg); font-weight: 600"}, item.point.rate + "");
    });
  });
  // Model names at the line ends, pushed apart when they would touch.
  const ends = series.filter(item => item.points.length).map(item => ({...item, y: y(item.points[item.points.length - 1].rate), x: x(item.points[item.points.length - 1].index)})).sort((a, b) => a.y - b.y);
  for(let index = 1; index < ends.length; index++) if(ends[index].y - ends[index - 1].y < 16) {
    const shift = (16 - (ends[index].y - ends[index - 1].y)) / 2;
    ends[index - 1].y -= shift; ends[index].y += shift;
  }
  for(const end of ends) add("text", {x: end.x + 12, y: end.y + 4, style: "fill: " + end.color + "; font-weight: 600"}, end.model);
}
const drawCharts = () => { drawStages("improvement-chart", data.improvement); drawStages("stage-chart", data.stages); };
drawCharts();
addEventListener("resize", drawCharts);

// Category change: baseline to the final iteration, per category and model.
const change = document.getElementById("category-change");
const lastStage = data.stages.length ? "fixes" : "baseline";
const devRate = (stage, model, category) => {
  const row = data.categories.find(item => item.stage === stage && item.model === model && item.category === category && item.split === "dev");
  return row ? pct(row) : null;
};
const scale = value => Math.max(0, Math.min(100, (value - 30) / 70 * 100)) + "%";
for(const category of [...new Set(data.categories.map(row => row.category))]) {
  const tracks = el("div", {className: "db-tracks"});
  for(const [model, color] of [["Haiku 5.5", "var(--anthropic)"], ["Luna 6", "var(--openai)"]]) {
    const before = devRate("baseline", model, category), after = devRate(lastStage, model, category);
    const axis = el("div", {className: "db-axis", title: model + ": " + fmt(before) + " → " + fmt(after)});
    if(before !== null && after !== null) {
      const line = el("div", {className: "db-line"});
      line.style.left = scale(Math.min(before, after)); line.style.width = "calc(" + scale(Math.max(before, after)) + " - " + scale(Math.min(before, after)) + ")"; line.style.background = color;
      const start = el("div", {className: "db-dot before"}); start.style.left = scale(before);
      const end = el("div", {className: "db-dot"}); end.style.left = scale(after); end.style.background = color;
      axis.append(line, start, end);
    }
    const delta = before !== null && after !== null ? after - before : null;
    const value = el("span", {className: "db-value"}, model.split(" ")[0] + " " + fmt(before) + " → ", el("b", {textContent: fmt(after), className: delta > 0 ? "delta-up" : delta < 0 ? "delta-down" : ""}));
    tracks.append(el("div", {className: "db-track"}, axis, value));
  }
  change.append(el("div", {className: "db-row"}, el("span", {textContent: category}), tracks));
}
change.append(el("p", {className: "note", textContent: "Scale from 30 % to 100 %, dev requests only."}));

// Baseline table.
const baselineBody = document.querySelector("#baseline-table tbody");
const baselineRate = (model, category, split) => {
  const row = data.categories.find(item => item.stage === "baseline" && item.model === model && item.category === category && item.split === split);
  return row ? pct(row) : null;
};
for(const category of [...new Set(data.categories.map(row => row.category))]) {
  baselineBody.append(el("tr", {}, el("td", {textContent: category}),
    ...[["Haiku 5.5", "dev"], ["Haiku 5.5", "holdout"], ["Luna 6", "dev"], ["Luna 6", "holdout"]].map(([model, split]) => el("td", {textContent: fmt(baselineRate(model, category, split))}))));
}

// Before and after per benchmark: the holdout change and the earlier results.
function beforeAfter(container, rows) {
for(const benchmark of [...new Set(rows.map(row => row.benchmark))]) {
  const card = el("div", {className: "card"}, el("h3", {textContent: benchmark, style: "margin: 0 0 12px; font-size: 15px"}));
  const list = el("div", {className: "bars"});
  for(const row of rows.filter(item => item.benchmark === benchmark)) {
    const color = row.model.startsWith("Haiku") ? "var(--anthropic)" : "var(--openai)";
    for(const [label, score, fill] of [[row.beforeLabel, row.before, "var(--before)"], [row.afterLabel, row.after, color]]) {
      const bar = el("div", {className: "bar-fill"}); bar.style.width = (pct(score) ?? 0) + "%"; bar.style.background = fill;
      list.append(el("div", {className: "bar-row"}, el("span", {className: "bar-label", textContent: row.model + " · " + label, style: "font-weight: 400; font-size: 13px"}),
        el("div", {className: "bar-track"}, bar), el("span", {className: "bar-value"}, el("b", {textContent: fmt(pct(score))}), el("span", {className: "pill", textContent: score.total ? score.correct + "/" + score.total : "pending"}))));
    }
  }
  card.append(list);
  container.append(card);
}
}
beforeAfter(document.getElementById("holdout-change"), data.holdoutChange);
beforeAfter(document.getElementById("earlier-cards"), data.earlier);
</script>
</body>
</html>
`
await writeFile(out, page)
console.log(`Wrote ${out}: ${data.comparison.filter(row => row.total).length} of ${models.length} models judged, ${data.categories.length} category rows.`)
