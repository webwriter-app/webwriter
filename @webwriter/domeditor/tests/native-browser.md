# Native browser regression checks

Run the loopback fixture with the installed Google Chrome binary:

```sh
npm run test:native-browser
```

The command serves `tests/native-browser.html` on `127.0.0.1` and runs it in headless Chrome. It covers native selection preservation, custom-element editing boundaries, `elementFromPoint` layout hit testing, and iframe load/removal lifecycle. Canvas checks exercise conversion with authored transforms, negative coordinates, zoom-aware movement, edge panning and release, text splitting, serialization, and return to normal flow. It exits nonzero if a check fails. Set `CHROME_BIN` to use another installed Chromium based browser.

For focused board media resizing checks, run `node scripts/native-browser.mjs --filter='Board media'`.
For manual timeline checks with the published widget, open `/tests/timeline-editing.html` on the loopback development server. Check the date caret and highlight, forward/backward details selection, intentional selection across the title, and YouTube playback after capturing the frame. This fixture loads Timeline 2.1.1 and YouTube from the network.
Open `/tests/breadcrumb-snapshot.html` to check nested widget chevrons and outline selections after an HTML snapshot preserves adjacent and empty text-node boundaries.
For visual inspection, open `/tests/board-media.html` on the loopback development server.
It retains the editing board and script-free export after checking native media, captions, direct DOM resizing and overflow.

Formula checks verify native inline MathML rendering, preserved operand identity, empty argument dimensions, pointer placement followed by typing, editing-only backgrounds, and shadow appendix cleanup. They also exercise distinct text insertion positions before, at the start, at the end, and after inline formulas in different text-block positions, plus gaps around block formulas.

Run `node scripts/native-browser.mjs --filter='leaving a gap restores the native text caret'` to verify that moving from a gap into text restores the native caret and hides the gap caret. The figure, SVG overflow, Canvas hand panning, and hotspot checks cover other rendering paths that use transient presentation state.

## Live widget aggregation checks

For focused live widget aggregation checks, run `node scripts/native-browser.mjs --widget-aggregation`.
This covers built-in and custom views, the optional aggregate renderers, thumbnail fallback, reference markers, learner filtering,
accepted remote data, appendix cleanup, and viewport bounds. For visual inspection,
open `/tests/widget-aggregation.html` on the loopback development server and resize
the browser to inspect the cards at narrow and wide container sizes.

## Performance checks

Run `node scripts/native-browser.mjs --performance` to measure hover float scans,
local and remote text reconciliation, frame replica updates, and unchanged
widget data. The runner uses a disposable Chrome profile and a loopback-only server.
Each operation has three warmups and twenty timed samples at several document sizes.
Reported medians and maxima are machine-specific development-build timings; they
do not include end-to-end typing latency or painting. Assertions verify skipped
style reads and parses, CSSOM float rediscovery, and the real bridge's text and
structural updates. A compatibility check verifies that legacy marker-only class
mutations do not publish document updates.
The catalog check renders 10, 100 and 300 packages (including overflow), compares
the former per-keyword formatter construction against the cached rendering path,
and reports constructor/lookup counts over twenty unrelated selection updates.
It also checks that the ribbon settles while idle and after responsive resizing,
and that the actual host/ribbon bindings settle after selection-state changes.
These idle checks use a synthetic catalog and an isolated host with network and
iframe startup withheld; they do not rule out loops driven by real editor events.

For broader document scaling measurements and native editing with the actual
Yjs document bridge, run:

```sh
node scripts/performance-profile.mjs --production --output=.cache/performance/measurements
node scripts/performance-profile.mjs --production --profile --output=.cache/performance/profiles
```

Omit `--production` to compare the development build. The production command
builds the profiling fixtures in an isolated directory without replacing `dist/`. The first command
records unprofiled medians, p95s and maxima for 100–10,000 top-level elements,
existing-DOM hydration, batches of changed containers, selection conversion,
host text/style/structural updates, serialization, undo/redo, idle behavior and native insertText,
including typing/selection in 100-row and 500-row tables with six columns.
The live fixture is 1200×800 CSS pixels and uses the real editor and frame
bridge with proofreading disabled and collaboration disconnected. The host
replica update handler is real but isolated from host UI rendering. The next-frame
checkpoint is rAF followed by a timer, not an INP or physical keyboard measurement.

Use `--only=live`, `--only=tables` or `--only=reconciliation` for a focused run.
The second command selects representative large cases and saves one Chrome CPU
profile (`.cpuprofile`), Performance timeline (`.trace.json`) and metric summary
per operation. Load these in Chrome DevTools Performance. Profiling runs for at
least 350 ms per stage; use the separate unprofiled results for latency claims.

For Document, Canvas, Slides and Board editing profiles, run `--only=layouts`
with the same production measurement and profile commands. The unprofiled run
uses 240 and 600 text blocks per layout; the profiled run uses 600. Each mode
measures native text insertion, a resize gesture, caret changes and its own
scrolling mechanism in a 1200×800 iframe. Canvas and Slides also measure
freeform movement. Gestures use the feature's mouse methods because synthetic
pointer events cannot capture a real pointer in headless Chrome. The next-frame
checkpoint is rAF followed by a timer; it is
not a physical input latency measurement.
Both commands use disposable Chrome profiles and loopback-only HTTP/debugging
servers. Output includes environment information and browser exceptions. These
synthetic fixtures exclude external widget startup, real network latency and
proofreading; the separate widget benchmarks cover widget data and persistence.

Use the same production fixture and browser for both versions when comparing
gesture latency. For Canvas rotation in a document with 60 figures, run
`node scripts/performance-profile.mjs --production --only=gestures --gesture='canvas rotate with figures'`.
Each movement step waits for an animation frame, so a missed frame can shift the
median by roughly one frame. Repeat a comparison before attributing that shift to
a code change.

## Cross-browser smoke matrix

Run the compact platform smoke checks in one engine with:

```sh
npm run test:native-browser:smoke -- --browser=chromium
npm run test:native-browser:smoke -- --browser=firefox
npm run test:native-browser:smoke -- --browser=webkit
```

The runner serves a dedicated fixture on `127.0.0.1`. It launches Chrome or
Firefox headlessly, or a small macOS WKWebView host backed by an ephemeral
website data store; no Safari profile is opened. `CHROME_BIN` and `FIREFOX_BIN`
can select other installed binaries; `WEBKIT_DEVELOPER_DIR` selects the Xcode
developer directory for the WKWebView host when more than one Swift toolchain
is installed. The smoke checks cover native Range and
Selection, selection preservation across unrelated DOM edits, designMode editing,
atomic widget editability, shadow appendix
exclusion, remote Yjs updates plus local undo, SVG and MathML namespaces,
document-template serialization, widget grouping and processing instructions,
typing after deleting the initial paragraph, and isolated package migrations
and tests. This validates these specific behaviors in
each engine; it does not claim broad layout, accessibility, or full editor
compatibility coverage. The detailed regression and math geometry suites remain
Chromium-only.

## Reader Edit and the editing view

Run the focused comparison from `@webwriter/domeditor`.

```sh
node scripts/native-browser.mjs --smoke --filter="reader Edit"
```

The fixture takes every built-in element from the insertion menu, applies the
same preset through both Edit panes, compares the resulting CSS and checks undo
and redo. It also opens a French offline reader at 320 pixels wide, checks that
the toolbox leaves room for the insertion palette and reopens the file to check
independently saved edits and protected regions. Use `--browser=firefox`
or `--browser=webkit` to repeat these checks in the other engines.

Chromium also replays native mouse and keyboard input in the editing view
and in readers with inherited Edit, element-local Edit and no Edit. The
comparison covers text entry, breaks, lists, table cells, disclosure summaries,
captions, citations, formula capture, changing and resetting width, keyboard focus and protection
against replacing a selection.

For manual checks, place the caret in editable text and use Alt+Shift+Up to
select its element. Open Edit with the pencil or Alt+F10. Tab moves through
the controls and Escape returns to the document. Check the following cases.

| Selection or permission | Expected reader behavior |
| --- | --- |
| Element selection or capture selection | Offer Edit when the selection has permitted options or styles. |
| Caret, text range, section, multiple elements or cell range | Hide the element toolbox. Text formatting and the formula, drawing and link keyboards keep their own selection rules. |
| Edit granted with the pencil | Offer shared presets and element options. A standalone `edit` grant without `style` allows content and option changes only. |
| Move, Delete or Add absent | Keep those operations unavailable. Insertion requires an approved item. |

Compare the same content in the editing view and the reader. Ignore IDs
generated by the editing view when comparing markup. Existing IDs and
permission instructions must survive. Backspace and Delete at a region
boundary must leave the caret on its original side.

| Built-in elements | Shared editing behavior | Reader constraints |
| --- | --- | --- |
| Paragraph and headings 1–6 | Typing, formatting, splitting and joining text, changing heading level | Enter inserts a line break when splitting would replace a permission owner. Keep its tag and identity. |
| Horizontal rule | Selection, presets, dimensions, undo and redo | Inherit the grant from a parent. A void element cannot hold its own instruction. |
| Quote and figure | Edit quote text, citation, body and caption. Apply a preset to the whole figure. | Preserve decoration on a protected child. |
| Ordered and unordered lists | Split, join and indent items. Set numbering, start and direction. | Change list type only when the replacement keeps all grants intact. |
| Table | Edit cells and captions, split cell text, add rows and columns | Keep protected cells out of style changes and block grid operations that would affect them. |
| Disclosure | Edit summary and content and choose the default open state | Readers may toggle a locked disclosure temporarily. |
| Picture, audio and video | Set permitted source and accessibility fields and apply styles | Preserve locked players' native behavior and authored settings. |
| Embedded website | Set alternative text and style the frame | Keep the embed URL and sandbox settings protected. |
| Drawing and formula | Edit the captured content with the shared keyboards and style the element | Constrain changes to the existing drawing or formula. Exiting a formula grants no permission to type outside it. |

## Formula visual audit

```sh
npm run test:math-visual
```

For the interactive gallery, run `npm run start:frontend -- --host 127.0.0.1`
and open `/tests/math-visual.html` on the local Vite server. Do not expose this
server to the network. Select a structure, optionally filter to failures, or
use **Edit this position** to place the real selection in the live formula at
the top of the page. **Download measurements** exports the geometry as JSON.

The audit covers 2,064 positions across all 14 toolbar structures and seven
additional native/nested structures (square root, combined sub/superscripts,
over, under, combined over/under, nested fraction/root, and nested scripts).
Each runs at 16px and 32px, LTR and RTL, inline and block:

- Every empty argument, including all four matrix cells.
- Every offset in populated identifier and number tokens.
- Row boundaries immediately before and after populated structures.
- Placeholder containment, pairwise overlap, and overlap with rendered tokens.
- Caret position and height against the native Range of an inserted `x`, with
  a 1 CSS px tolerance. Horizontal comparisons account for container movement;
  vertical comparisons use the unchanged trailing `z` as a baseline reference.
  All 352 empty argument cases instead require the caret to fit the current placeholder: typing
  changes their layout, so the future baseline is not the pre-insertion target.
  Their caret uses the inserted character's height, capped by the available slot
  height, and uses the measured insertion offset in either text direction. Operator
  spacing is excluded from the placeholder guide. Use “Empty placeholders only”
  in the gallery to inspect these cases separately from populated positions.

The left snapshot shows the current formula and the right shows the inserted
character. Red lines are measured caret rectangles; dashed boxes reproduce the
actual appendix placeholders. Snapshot UI and copied MathML stay in the shadow
appendix. The fixture is disposable; normal editor commands perform insertion.

This is a strict diagnostic test, **not a blessed screenshot baseline**. It
exits nonzero for geometry mismatches and when Chromium exposes no collapsed
Range rectangle and the editor paints no measurable caret. For those positions,
the gallery explicitly labels slot bounds as a diagnostic, not proof of the
native blinking caret's position. Use the live editing view to inspect them.
Native caret pixels, radical strokes, and fraction rules still need visual
inspection: element rectangles cannot prove pixel-level nonintersection with
those strokes. Results are browser/font-specific; `CHROME_BIN` selects another
installed Chromium browser. There is no claim of Firefox/WebKit coverage.

The initial audit exposes existing caret mismatches and unmeasurable native
positions. Keep these failures visible while improving the renderer; do not
increase tolerance or treat missing geometry as a pass. The regular native
browser suite remains a separate command.

`/tests/math-root-regression.html` reproduces an unfinished root between two
letters. Its controls move among the radicand, inner formula edge, nested row
edge, and surrounding prose. The native suite checks that focus does not move
the root, the radicand caret fits its current placeholder using the available
character height, and an appendix caret
suppresses native fallback carets in the surrounding paragraph. The fixture also includes an empty formula and a **Blink caret** toggle.
Blinking is enabled by default; disable it to inspect static alignment.

Empty-formula regressions verify containment in the current reserved space,
including nested empty rows. Animation checks exercise both blink phases in
the appendix and ensure presentation refreshes retain the same caret and
animation, so hovering cannot continuously restart the blink cycle.
