# AI evaluations

These scripts run teachers' requests through the editor's real AI path: the same system prompt, tools, tool handler and queue-time checks. The editor core runs in-process on a test document, and widget packages are loaded from local folders. Each attempt is recorded, checked automatically, and then graded by a model judge against expectations.

## Running

API keys come from `.env`, which is not committed: `EVAL_CLAUDE_API_KEY` and `EVAL_OPENAI_API_KEY`. Records never contain them.

```sh
node evals/run.mjs --provider claude --model claude-haiku-5-5 --effort medium --repeats 3 --split dev --packages edits,quiz --run-dir evals/runs/my-run
node evals/judge.mjs evals/runs/my-run --suffix -v2
node evals/compare.mjs evals/runs/before evals/runs/after --judge gpt-6-luna-v2 --split dev
node evals/dashboard.mjs
```

`dashboard.mjs` writes `evals/runs/dashboard.html`, a self-contained results page built from the judged runs it lists at its top (comparison, iterations, baseline per category). `--judge` names the verdicts of the earlier sections, `--current-judge` (default `gpt-6-luna-v3`) those of the iterations across all categories. A run that is missing or not judged yet shows as pending.

- `run.mjs` starts one vitest process per case file. `--packages` names case files, and `--requests` takes request ids.
- Larger models need `--allow-expensive`.
- Runs use the review in the check round, as the editor does: before a change is queued, the model checks it once against the request and a short list (`aiReviewChecklist` in `src/ai-client.ts`, the `review` list of `@webwriter/guidance/ai-guidance.json`). `--review false` turns it off; the editor's findings about removed content and edits outside a selection still come back in a check round. Records note `review: true`, and `run.json` says which way a run went. Runs made before the check round was added (2026-11-29) had none.
- `widgets` defaults to `../../../widgets/submodules`; `EVAL_WIDGETS_DIR` changes it.
- Run records go to `evals/runs/`, which is not committed.

## Categories

| Case files | What they test |
| --- | --- |
| One per widget package (`chart.json`, `quiz.json`, …) | Configuring that package's widgets from a teacher's request. |
| `builtin.json` | Built-in elements and WebWriter's link kinds: popups, citations, cross-references, layout, theme. |
| `edits.json` | Edits of existing lessons; everything the request does not concern must stay as it was. |
| `selection.json` | Requests about selected text, including an explanation that must change nothing. |
| `accessibility.json` | Fixing accessibility problems, and new content that should be accessible from the start. |
| `stock-prompts.json` | The chat's prompts for the whole document, plus the suggested next prompt. |
| `multi-turn.json` | Follow-ups, a rejected proposal and its clarification, a change of mind. |
| `german.json` | German requests and documents. |
| `robustness.json` | Instructions planted in documents and attachments, requests the editor cannot fulfil, explain-only turns. |
| `lessons.json` | Whole lessons where the assistant finds and installs fitting packages from the catalog. |
| `attachments.json` | CSV, PDF, image and text files sent with a request. |
| `layouts.json` | Slides, board and canvas documents. |
| `complex.json` | Long requests with many requirements, parts that must agree, edits across a whole document. |
| `media.json` | Images, audio and video: searched media with credits, attached images, interactive video, honest substitutes. |

## Splits

Every request is `dev` or `holdout`.

- Improve the editor, prompts and packages using `dev` results only.
- `holdout` requests are for the final comparison. Do not read their attempts to decide what to change.

## Noise

Model answers and the judge both vary. Two runs of the same editor on the dev split (94 requests, 3 repeats each) differed by 6.4 points for Haiku and 4.3 for Luna, with up to 22 requests better and 10 worse by chance.
- Compare a change against a baseline of two runs (6 repeats).
- Treat a change as real only when it beats that baseline by more than about 5 points (Haiku) or 4 points (Luna), or when it fixes a named failure that the runs show directly.
- Verdicts of different judges or suffixes are not comparable.

## Judges

Two judges grade the same prompt, which `judge.mjs` builds from the request, expectations, checks, documents and the media the attempt used.

- **Sonnet workers (`sonnet`), the reference judge.** Claude Code workers grade instead of an API model:
  1. `node evals/judge.mjs evals/runs/<run> --export sonnet` writes each attempt's prompt and a queue file.
  2. Run the workflow `evals/sonnet-judge.workflow.js` with `{"queues": [{"path": "<absolute queue file>", "count": <lines>}], "batch": 10}`. Each Sonnet worker grades ten attempts and writes their `.verdict-sonnet.json` files.
  3. `node evals/judge.mjs evals/runs/<run> --collect sonnet` writes `verdicts-sonnet.json`, and lists attempts still missing.

  On 173 attempts that Opus judges had graded, it agreed on 97 % (167/173): 3 stricter and 3 more lenient.
- **gpt-6-luna (`--suffix -v3`), via the API.** It is quicker to start for a single run, and agreed with Opus on 91 % (157/173), mostly by being stricter.

## Case files

A case file in `evals/cases/` holds a category of requests. Its name is the case name.

| Field | Meaning |
| --- | --- |
| `package` | The case name. |
| `folder` / `folders` | Widget package folders installed in the document (default: the case name). |
| `catalog` | Package folders the assistant may install with `install_widget_packages`. |
| `document`, `body`, `head` | Body HTML to start from, body attributes such as `{"class": "ww-slides"}`, and HTML added to the head. |
| `locale` | The document's language (default `en`). |
| `preserve`, `preserveComments`, `addresses`, `forbid`, `accessibility` | Automatic checks; see below. |
| `requests` | The requests. |

A request has:
- `id` (of the form `r1`, `r2`, …: the judge and the summaries pick up only such ids), `split` and `expectations`, plus either:
  - `request`: the teacher's message; or
  - `stockPrompt`: the label of one of the chat's stock prompts.
- Optionally, any field of the case table, which overrides the case's value. List-valued checks (`preserve`, `forbid`) are added to the case's list.

Further request fields:

| Field | Meaning |
| --- | --- |
| `turns` | Earlier turns: `[{"request": "…", "decision": "accept" \| "reject", "attachments": ["…"]}]`. The teacher accepts each turn's proposal unless `decision` is `"reject"`. Only the last request is graded. |
| `selection` | Text selected before the request: `{"selector": "#intro", "text": "a phrase in it"}` (without `text`, the element's whole content). |
| `attachments` | Files in `evals/cases/files/` sent with the request. Images and PDFs go as data URLs; text, CSV, Markdown and JSON go as text. |
| `expect` | `"no-change"` for a turn that must leave the document as it is, such as an explanation. The judge then grades the chat answer. |

## Automatic checks

- **Widget markup** (always on): checked against each installed package's manifest: elements, attributes, values, data-block schemas, signals.
- **`preserve`:** selectors whose elements must come out exactly as they went in. Use it for widgets, unfamiliar elements and sections the request does not concern. The selectors are matched in the document before the graded turn, so after earlier turns. Prefer ids to positional selectors such as `#a + p`: an inserted element changes what they match.
- **`preserveComments`:** every comment of the document must still be there.
- **`addresses`:**
  - `true`: every `src`, `href` or `url()` must come from the start document, an attachment (also addresses inside attached text or HTML) or a `search_media` result of the same attempt.
  - `"media"`: checks only image, audio, video and embed addresses, so links to pages stay free.
  - A list: like `true`, plus these addresses.
- **`forbid`:** selectors that must not match more elements afterwards, such as `form`, `script` or `[onclick]`.
- **`accessibility`:** images need alt text, headings must not skip levels and there is one `h1`, tables need header cells, link text must say where it leads, and inline text colors need a contrast of at least 4.5:1.
- **`expect: "no-change"`:** the document must be unchanged.
- **Earlier turns** (always on): a `setup` issue when one of them queued no change, because the graded turn then started from a different document.

Records keep the body's attributes. `startHtml` and `html` are wrapped in `<body …>` when the body has a class or styles. `selectionRead` shows what `read_current_selection` returned to the assistant.

`evals/recheck.mts` recomputes widget markup checks from the saved HTML using the packages recorded for each attempt, including packages added during the attempt. It keeps the original setup, document, and accessibility findings. It reports skipped attempts when the package list was never recorded or a recorded package version is unavailable.

## Writing expectations

- Write each expectation as a requirement of the request or of the widget, not as one engineer's solution. The judge accepts any valid way to meet it.
- Say what is open: ids, wording, colors, order where it does not matter.
- The judge reads a list of facts as required. Write "for example" lists as examples ("any correct explanation of this kind"), not as a checklist.
- The judge sees the assistant's change summary only when an expectation mentions "summary" or "chat", and the suggested next prompt only when one mentions "next prompt". It never sees the content of images or PDFs, so state what they show in the expectations.
- Facts must be checkable: give the correct values in the expectation.
- Keep content original: no copied textbook passages and no names or data of real pupils.
- After a first run, read the failures. An expectation that fails good attempts is wrong: rewrite it. Do not loosen an expectation because models miss a real requirement.
