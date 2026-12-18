# @webwriter/build

> [!NPM]
>
> [View `@webwriter/build` on npm](https://www.npmjs.com/package/@webwriter/build)

`@webwriter/build` compiles widget and test exports. It reads the path in `source` and writes the result to the path in `default`. Export plain browser JavaScript directly if it needs no build.

| Command / flag | Effect |
|---|---|
| `npx @webwriter/build` | Build exports. |
| `npx @webwriter/build dev` | Watch source files and build again when they change. |
| `npx @webwriter/build preview <tag-name>` | Serve a standalone preview for a `./widgets/<tag-name>.*` export. |
| `npx @webwriter/build localize` | Generate and apply configured widget, snippet, and metadata translations. |
| `npx @webwriter/build document` | Generate widget documentation and custom element metadata. |
| `--shared-dependencies` | Use shared dependency imports and chunks for builds and `dev` in WebWriter 2. |
| `--yes`, `-y` | Confirm interactive proposals, including saving proposed prebuilt dependencies. |
| `--prebuild-threshold=<modules>` | With `--shared-dependencies`, reconsider whether to bundle dependencies above this module count. The default is 200. |
| `--help`, `-h` | Show CLI help. |

The localization command uses the [supported widget locales](../guides/localization.md#supported-widget-locales) when it creates `lit-localize.json`. It reads the source and targets from that file on later runs. Run without `DEEPL_API_KEY` to prepare exchange files and apply manual translations. Review regional variants and fill in translations for any targets your machine translation provider cannot translate.

By default, the build puts dependencies in each widget for compatibility with WebWriter 1. With `--shared-dependencies`, shared dependencies stay as bare imports. The build bundles the prebuilt dependencies.

The build uses an unconfirmed prebuild choice for the current build only. This also applies to a build without a terminal. Standalone previews include all dependencies in the bundle.

## Document

`npx @webwriter/build document` reads the sources of the widget exports and writes `custom-elements.json` and a `README.md`. It also sets `customElements` and the `./custom-elements.json` export in `package.json`. The command runs the manifest analyzer that `@webwriter/build` installs, so it needs no network connection. The analyzer reads only the folder that holds each widget `source` (for example `src/`), without `dist/`, `localization/`, generated catalogs, tests, and declaration files. The manifest lists only the modules of the widget sources.

`custom-elements.json` is the machine-readable reference. The README is for people and AI models alike. It has three parts, each between HTML comment markers:

| Part | Markers | Content |
|---|---|---|
| Metadata | `<!-- webwriter:metadata:start -->`, `<!-- webwriter:metadata:end -->` | Title, license, version, install command, and description. Generated. |
| Manual | `<!-- webwriter:manual:start -->`, `<!-- webwriter:manual:end -->` | Your own text. The command keeps it unchanged. |
| Reference | `<!-- webwriter:reference:start -->`, `<!-- webwriter:reference:end -->` | Generated from the manifest, the snippets, and the editing config. |

The command rewrites the metadata and the reference each time. In the manual part, write what the widgets are for, when to use which, value formats, and limitations. If the manual part starts with its own `#` title, the metadata leaves out the generated title. A README without markers is adopted: a hand-written README becomes the manual part, and a README that an earlier version generated in full is replaced. Incomplete or misordered markers stop the command, so no text is lost. The command no longer writes `API.md`; you can delete one that it generated earlier.

The reference shows how to load a widget once, then one section per widget:
- its description;
- a table of its attributes;
- its data blocks with their schemas;
- short lists of its signals, properties, slots, events, CSS parts, CSS custom properties, methods, and editing config.

Other details:
- Attributes that three or more widgets share identically are described once, under **Shared attributes**.
- Deprecated attributes are only named, as legacy attributes.
- Deprecated widgets, and widgets whose description starts with "Legacy" or "Deprecated", only appear in a short list.
- Nothing is cut to a length. Keeping descriptions, notes and snippets short is your part.

**Examples** shows markup from the snippets:
- First, the most informative example of each widget variant: tag plus `mode`, `type`, `variant`, `layout`, or `grid`. A worked example with an answer key wins over an empty template.
- Then, the most informative example of each snippet not shown yet.

An example is a widget of the package with its children. Headings, paragraphs, and other packages' widgets around it in a snippet are left out. Examples keep the source language. Only data URLs are shortened, to their media type and encoding, such as `data:image/png;base64,…`. The editor's `read_widget_reference` builds its examples the same way, from the same code.

### What the code declares

The command documents what the widget code declares, so you do not repeat it in JSDoc. It reads declarations that are literal: an object written in place, or a constant of the same or an imported module. A text that is a function is read as the source text of its `msg("…")` call.

- **Settings:** each setting of `Settings(LitElementWw, {...})` from `@webwriter/lit`, or of `static settings`, becomes an attribute and a property. The attribute name, type, choices, limits, and default come from the declaration. A boolean that defaults to on is documented under its `no-…` attribute. A JSDoc comment on the setting's entry describes it; without one, its `description` or `label` does. A setting that a function computes cannot be read; write it as an object.
- The manifest takes each entry of the instance’s `signals` map, including its `shape`, label and description. The analyzer reads the metadata without evaluating the live `signal`. A subclass inherits the map unless it declares its own. The analyzer ignores `@signal` tags.
- Each entry of the instance’s `effects` map becomes an attribute of type `#id[signal]` with the shapes it accepts.

Attribute names are documented in lowercase, as HTML reads them. The command warns about `@attr` tags that a setting already documents, `@signal` tags, settings it cannot read, and slots, CSS parts, and events whose description has several paragraphs. It also warns about a setting default that the widget would change, such as a number outside its limits or an uppercase color, and about one that is invalid, such as a choice that is not among the options; the documentation shows the default as declared, so correct the declaration. Text after a block tag such as `@slot` belongs to that tag, so write class prose before the tags.

### Data blocks

A widget that keeps its content in a data block, a `<script>` child such as `<script type="application/json" slot="data">`, declares its format with a `@data` tag in the class JSDoc:

```js
/**
 * A finite automaton.
 * @data {schemas/machine.schema.json} - The machine: states, transitions and the start state.
 * @data {./schemas/score.schema.json} script[type="application/json"][slot="data"] - The score with a MusicXML string in `musicXML`.
 */
```

- In braces, the schema: a JSON Schema file in the package, as a path from the package folder, or the URL of a standard schema, such as an XML schema.
- Optionally, a CSS selector that finds the block among the widget's children. Without one, the tag describes the widget's data block, as WebWriter picks it: the `<script>` child with `slot="data"`, or else the first data `<script>`.
- After the dash, a short description.

Write JSON Schemas in draft 2020-12, with `$schema`, `$id`, a `title`, and a `description` on each property. Give `$id` the schema's CDN address, such as `https://cdn.jsdelivr.net/npm/<package>@<major>/schemas/<file>`, and export the folder in `package.json` (`"./schemas/*": "./schemas/*"`). The command copies the schema into the manifest and the README, and the editor's reference gives it to the AI with the widget.

### Packages that AI can use

Before it inserts a package's widgets, WebWriter's AI assistant reads `custom-elements.json` and the package's snippets. A package without a manifest falls back to its generated README. To help the assistant use a package well:

- Give each widget class, attribute, slot, and event a JSDoc description: what it does and when to use it, not only its type.
- State value formats in attribute descriptions, for example "A JSON object that maps option IDs to `true`".
- Type attributes that take fixed values as a union, such as `"single" | "multiple"`, and describe each value.
- Mark legacy widgets and attributes with `@deprecated`, so that new content does not use them.
- Declare each data block's format with `@data` and a schema, and published signals and their metadata together in `signals`.
- Include snippets with real content, such as a worked example with an answer key, alongside empty templates. The examples come from them, whole, so keep them small.

A widget's entry in the manifest also lists the public API it inherits from base classes in the package: fields and methods, attributes, events, slots, CSS parts, custom properties, and states. Private members, lifecycle callbacks such as `render()`, and inherited protected and static members are left out. They are not part of a widget's API, and copying them into every subclass made manifests several times larger.

## Import text files

The build imports these file types as a string: `.txt`, `.csv`, `.tsv`, `.md`, `.html`, `.htm`, `.xml`, `.puml`, `.plantuml`, `.mmd`, `.mermaid`, `.gift`, `.vtt`, `.srt`, `.fasta`, `.fa`, `.jff`, `.dot` and `.gv`. This also works in test modules, for example for a fixture file. Import any other file as text with the `inline:` prefix.

```js
import diagram from "./fixtures/sequence.puml"
import legacy from "inline:./fixtures/legacy.dat"
```

The `@webwriter/build/client` types declare these imports for TypeScript.

The **Checks & Tests** tab at the bottom of the editor reports invalid configuration, export keys, tag names, and content expressions. It also reports widget tags without definitions and [Lit properties](https://lit.dev/docs/components/properties/) that fail to reflect changes to attributes.

## Test reporting

Export tests through `./tests/<name>.js` or `./tests/<name>.*`. WebWriter gives each test module 60 seconds to run.

For [Mocha](https://mochajs.org/running/browsers/), import `getMochaConfig` from `@webwriter/build/test`. Pass its result to `mocha.setup()`. Define the tests. Call `mocha.run()` as the last step of the module. Without that call no test starts and the module times out after 60 seconds. The helper supplies reporting hooks. Install Mocha separately if necessary.

```js
import "mocha/mocha.js"
import {getMochaConfig} from "@webwriter/build/test"

mocha.setup(getMochaConfig())
describe("ww-counter", () => {
  it("counts", async () => { /* … */ })
})
mocha.run()
```

The build writes test exports only in `npx @webwriter/build dev`. A one-time `npx @webwriter/build` (and so `prepublishOnly`) builds the widget exports and leaves `./tests/` out of `dist/`, because the tests are for development and WebWriter's testing mode. To run them in a script or in CI, start `dev` and stop it after the first build has finished. Wait until every test file exists and is newer than the start of the run, because the watcher reports before the last file is written.

`@webwriter/build/test` also exports `connectEffect(widget, attribute, declaration)`. It connects an effect of a widget to a source for the length of a test and returns `{lifetime, disconnect()}`. Pass a named entry such as `sensor.signals.temperature` or a test declaration such as `{signal: computed(() => 20), shape: "number"}`. It throws when the widget declares no such effect or when the effect's `accepts` excludes the `shape`. See [Make data reactive](../guides/reactivity.md#test-a-receiver).

For other runners, dispatch [`CustomEvent("test-update", {detail})`](https://developer.mozilla.org/en-US/docs/Web/API/CustomEvent) on the test frame's `window`.

| `detail.type` | Fields |
|---|---|
| `beforeAll` | No additional fields. |
| `beforeOne` | `id: string`, `path: string[]`. Optional `sync: boolean`. |
| `afterOne` | Same `id` and `path`, plus `passed: boolean`. Optional `duration: number` in milliseconds, `sync: boolean`, `timedOut: boolean`. |
| `afterAll` | No additional fields. |

Send one `beforeAll` and one `afterAll` per module. Send one `beforeOne` and one `afterOne` per test. See the [Ghost Disco test module](../examples/ghost-disco-tests.js) for a complete example.
