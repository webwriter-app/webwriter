// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {readmeAuthorNotes, shareAttributes, widgetReferenceExamples, widgetReferenceFromManifest, widgetReferenceFromReadme} from "./ai-widget-reference"

const readme = `# Tasks (\`@webwriter/tasks@3.1.3\`)

## Snippets
| Name | Import Path |

## \`WebwriterTrueFalse\` (\`<webwriter-true-false>\`)
Legacy true/false element kept for backwards compatibility with existing documents.

### Usage
\`\`\`html
<webwriter-true-false></webwriter-true-false>
\`\`\`

## Fields
| Name (Attribute Name) | Type | Description | Default | Reflects |
| :-: | :-: | :-: | :-: | :-: |
| \`value\` (\`value\`) | \`boolean\` | - | \`false\` | ✓ |

## \`WebwriterChoice\` (\`<webwriter-choice>\`)
An answer where learners pick one or more options.

Author at least two \`<webwriter-choice-item>\` children.

### Usage
\`\`\`html
<webwriter-choice></webwriter-choice>
\`\`\`

## Fields
| Name (Attribute Name) | Type | Description | Default | Reflects |
| :-------------------: | :--: | :---------: | :-----: | :------: |
| \`WebwriterChoice.options\` | \`object\` | - | \`{ huge: "static" }\` | ✗ |
| \`mode\` (\`mode\`) | \`"single" \\| "multiple"\` | How many options learners may select.<br><br>- \`single\`: Exactly one. | \`"multiple"\` | ✓ |
| \`solution\` (\`solution\`) | \`ChoiceSolution\` | The options counting as correct. It is obfuscated in the markup. | \`{}\` | ✓ |
| \`columns\` | - | - | - | ✗ |
| \`label\` (\`label\`) | \`string\` | - | \`""\` | ✓ |

## Methods
| \`reset\` (\`reset\`) | - | - |

## \`WebwriterChoiceItem\` (\`<webwriter-choice-item>\`)
A single option of a \`<webwriter-choice>\`.
`

describe("widgetReferenceFromReadme", () => {
  it("extracts elements, descriptions and attribute-backed fields, skipping legacy elements and static members", () => {
    const elements = widgetReferenceFromReadme(readme)
    expect(elements.map(element => element.tag)).toEqual(["webwriter-choice", "webwriter-choice-item"])
    const [choice, item] = elements
    expect(choice.description).toBe("An answer where learners pick one or more options. Author at least two `<webwriter-choice-item>` children.")
    expect(choice.attributes).toEqual([
      {name: "mode", type: "\"single\" | \"multiple\"", description: "How many options learners may select. - `single`: Exactly one.", default: "\"multiple\""},
      {name: "solution", type: "ChoiceSolution", description: "The options counting as correct. It is obfuscated in the markup.", default: "{}"},
      {name: "label", type: "string", description: "", default: "\"\""},
    ])
    // Rows from later sections (methods) are not attributes.
    expect(choice.attributes.some(attribute => attribute.name === "reset")).toBe(false)
    expect(item).toEqual({tag: "webwriter-choice-item", description: "A single option of a `<webwriter-choice>`.", attributes: []})
  })

  it("returns nothing for a README without generated element sections", () => {
    expect(widgetReferenceFromReadme("# My widget\n\nUse <my-widget> anywhere.")).toEqual([])
  })

  it("reads the compact format: tables after the description and attributes shared by several widgets", () => {
    const compact = [
      "## Usage", "Each widget is a custom element.", "",
      "## `WwA` (`<ww-a>`)", "Choose answers.", "",
      "| Name (Attribute Name) | Type | Description | Default |", "| :-- | :-- | :-- | :-- |",
      "| `mode` (`mode`) | `\"single\" \\| \"multiple\"` | How many answers learners may pick. | `\"single\"` |", "",
      "**Shared attributes:** `label` (see Shared attributes).", "", "**Events:**", "- `change`: Fires on change.", "",
      "## `WwB` (`<ww-b>`)", "Type an answer.", "", "**Shared attributes:** `label` (see Shared attributes).", "",
      "## `WwC` (`<ww-c>`)", "Order items.", "",
      "## Shared attributes", "Shared by `<ww-a>`, `<ww-b>`:", "",
      "| Name (Attribute Name) | Type | Description | Default |", "| :-- | :-- | :-- | :-- |",
      "| `label` | `string` | Shown above the task. | `\"\"` |", "",
      "## Legacy elements", "- `<ww-old>`: Legacy element.", "",
      "## Examples", "| `ignored` (`ignored`) | - | - | - |",
    ].join("\n")
    const label = {name: "label", type: "string", description: "Shown above the task.", default: "\"\""}
    expect(widgetReferenceFromReadme(compact)).toEqual([
      {tag: "ww-a", description: "Choose answers.", attributes: [{name: "mode", type: "\"single\" | \"multiple\"", description: "How many answers learners may pick.", default: "\"single\""}, label]},
      {tag: "ww-b", description: "Type an answer.", attributes: [label]},
      {tag: "ww-c", description: "Order items.", attributes: []},
    ])
  })
})

describe("widgetReferenceFromManifest", () => {
  const definition = (tag: string, name: string) => ({kind: "custom-element-definition", name: tag, declaration: {name, module: "src/a.ts"}})
  const manifest = {schemaVersion: "1.0.0", modules: [
    {kind: "javascript-module", path: "src/b.ts", declarations: [{kind: "class", name: "WwOption", description: "One option.",
      // Without an attribute list, attribute-backed fields stand in.
      members: [{kind: "field", name: "correct", attribute: "correct", type: {text: "boolean"}, description: "Counts as a right answer."}]}],
    exports: [definition("ww-option", "WwOption")]},
    {kind: "javascript-module", path: "src/a.ts", declarations: [
      {kind: "class", name: "WwChoice", description: "Learners pick\none or more options.",
        attributes: [
          {name: "mode", fieldName: "mode", type: {text: "\"single\" | \"multiple\""}, description: "How many options learners may pick.", default: "\"single\""},
          {name: "label", fieldName: "label"},
          {name: "columns", fieldName: "columns", deprecated: true, description: "Use CSS instead."},
          {name: "old-mode", fieldName: "oldMode"},
        ],
        members: [{kind: "field", name: "label", attribute: "label", type: {text: "string"}, description: "Shown above the options."},
          {kind: "field", name: "oldMode", attribute: "old-mode", deprecated: "Use mode."},
          {kind: "field", name: "options", static: true, description: "Registry."}],
        slots: [{name: "", description: "The options."}, {name: "prompt", description: "The question."}],
        signals: [{name: "score", shape: "number", description: "Share of points."}],
        dataBlocks: [{description: "The options as JSON.", schema: {type: "object"}}, {selector: "script[data-labels]", description: "", schema: "https://example.org/labels.json"}]},
      {kind: "class", name: "WwTrueFalse", description: "Legacy true/false element kept for older documents."},
      {kind: "class", name: "WwMigrated", description: "Reads the legacy `columns` attribute of older documents too."},
      {kind: "class", name: "WwInternal", description: "Not a package member."},
    ], exports: [definition("ww-choice", "WwChoice"), definition("ww-true-false", "WwTrueFalse"), definition("ww-internal", "WwInternal"), definition("ww-migrated", "WwMigrated"), {kind: "js", name: "WwChoice"}]},
  ]}

  it("describes current elements, attributes with defaults, slots, signals and data blocks in member order", () => {
    expect(widgetReferenceFromManifest(manifest, ["ww-choice", "ww-true-false", "ww-option"])).toEqual([
      {tag: "ww-choice", description: "Learners pick one or more options.", attributes: [
        {name: "mode", type: "\"single\" | \"multiple\"", description: "How many options learners may pick.", default: "\"single\""},
        {name: "label", type: "string", description: "Shown above the options."},
      ], slots: [{name: "", description: "The options."}, {name: "prompt", description: "The question."}],
      signals: [{name: "score", shape: "number", description: "Share of points."}],
      dataBlocks: [{description: "The options as JSON.", schema: {type: "object"}}, {selector: "script[data-labels]", description: "", schema: "https://example.org/labels.json"}]},
      {tag: "ww-option", description: "One option.", attributes: [{name: "correct", type: "boolean", description: "Counts as a right answer."}]},
    ])
    // Without member tags, every current element counts.
    // Mentioning a legacy form further on does not make an element legacy.
    expect(widgetReferenceFromManifest(manifest).map(element => element.tag)).toEqual(["ww-option", "ww-choice", "ww-internal", "ww-migrated"])
  })

  it("tolerates manifests that are missing or malformed", () => {
    for(const value of [undefined, null, "{}", [], {modules: "x"}, {modules: [null, {exports: [null, {kind: "custom-element-definition"}]}]}]) {
      expect(widgetReferenceFromManifest(value)).toEqual([])
    }
  })
})

describe("readmeAuthorNotes", () => {
  it("returns the manual part without comments, and nothing without markers", () => {
    const readme = "<!-- webwriter:metadata:start -->\n# Quiz\n<!-- webwriter:metadata:end -->\n\n<!-- webwriter:manual:start -->\n<!-- Write here. -->\nUse `<ww-choice>` for closed questions.\n<!-- webwriter:manual:end -->\n"
    expect(readmeAuthorNotes(readme)).toBe("Use `<ww-choice>` for closed questions.")
    expect(readmeAuthorNotes(readme.replace("Use `<ww-choice>` for closed questions.\n", ""))).toBe("")
    expect(readmeAuthorNotes("# Quiz\n\nHand-written.")).toBe("")
    // Keeping the notes short is the package author's part; they arrive whole.
    expect(readmeAuthorNotes(`<!-- webwriter:manual:start -->${"x".repeat(7000)}<!-- webwriter:manual:end -->`)).toBe("x".repeat(7000))
  })
})

describe("shareAttributes", () => {
  it("lists attributes that three or more elements share identically once", () => {
    const label = {name: "label", type: "string", description: "Shown above."}
    const points = (value: string) => ({name: "points", type: "number", description: "Points.", default: value})
    const {elements, sharedAttributes} = shareAttributes(["ww-a", "ww-b", "ww-c"].map((tag, index) => ({tag, description: "", attributes: [label, points(index ? "1" : "2"), {name: tag, type: "", description: ""}]})))
    expect(sharedAttributes).toEqual([label])
    expect(elements.map(element => [element.attributes.map(attribute => attribute.name), element.sharedAttributes])).toEqual([
      [["points", "ww-a"], ["label"]], [["points", "ww-b"], ["label"]], [["points", "ww-c"], ["label"]],
    ])
    expect(shareAttributes(elements.slice(0, 2).map(element => ({...element, sharedAttributes: undefined}))).sharedAttributes).toEqual([])
  })
})

describe("widgetReferenceExamples", () => {
  it("keeps the most informative example per variant and orders variants by first appearance", () => {
    const examples = widgetReferenceExamples([
      {label: "Choice", html: `<webwriter-choice mode="single"><p slot="prompt"></p><webwriter-choice-item><p></p></webwriter-choice-item></webwriter-choice>`},
      {label: "Gap", html: `<webwriter-gap><p slot="prompt"></p><p></p></webwriter-gap>`},
      {label: "Quiz", html: `<webwriter-choice mode="single" solution='{"a":true}'><p slot="prompt">Pick one</p><webwriter-choice-item id="a"><p>A</p></webwriter-choice-item><webwriter-choice-item id="b"><p>B</p></webwriter-choice-item></webwriter-choice>
        <webwriter-choice mode="multiple" solution='{"a":true}'><p slot="prompt">Pick some</p><webwriter-choice-item id="a"><p>A</p></webwriter-choice-item></webwriter-choice>`},
    ], document, ["webwriter-choice", "webwriter-gap"])
    expect(examples.map(example => example.snippet)).toEqual(["Quiz", "Gap", "Quiz"])
    expect(examples[0].html).toContain(`solution="{&quot;a&quot;:true}"`)
    expect(examples[2].html).toContain(`mode="multiple"`)
  })

  it("shows the package's widgets whole, with data URLs shortened also inside data blocks", () => {
    const image = `data:image/png;base64,${"A".repeat(5000)}`
    const slides = Array.from({length: 80}, (_, index) => `<section><p>${"Slide text ".repeat(20)} ${index}</p></section>`).join("")
    const [figure, pages, video] = widgetReferenceExamples([
      {label: "Image", html: `<h2>Context</h2><webwriter-image><img src="${image}" alt="Diagram"></webwriter-image>`},
      {label: "Slides", html: `<webwriter-pages>${slides}</webwriter-pages>`},
      {label: "Video", html: `<section><webwriter-video><script type="application/json" slot="data">{"video":"${image}","title":"Moon"}</script></webwriter-video></section>`},
    ], document, ["webwriter-image", "webwriter-pages", "webwriter-video"])
    expect(figure.html).toBe(`<webwriter-image><img src="data:image/png;base64,…" alt="Diagram"></webwriter-image>`)
    expect(pages.html).toBe(`<webwriter-pages>${slides}</webwriter-pages>`)
    expect(video.html).toBe(`<webwriter-video><script type="application/json" slot="data">{"video":"data:image/png;base64,…","title":"Moon"}</script></webwriter-video>`)
  })

  it("adds examples from further snippets of the same widget and keeps script state intact", () => {
    const state = (shape: string) => `<script type="application/json" slot="data">${JSON.stringify({shape, points: Array.from({length: 30}, (_, index) => ({x: index, y: index * 2}))})}</script>`
    const examples = widgetReferenceExamples([
      {label: "Empty", html: `<x-geometry></x-geometry>`},
      {label: "Polygon", html: `<x-geometry>${state("polygon")}</x-geometry>`},
      {label: "Right triangle", html: `<x-geometry>${state("right-triangle")}</x-geometry>`},
    ], document, ["x-geometry"])
    expect(examples.map(example => example.snippet)).toEqual(["Polygon", "Right triangle"])
    for(const example of examples) {
      const template = document.createElement("template")
      template.innerHTML = example.html
      expect(() => JSON.parse(template.content.querySelector("script")!.textContent!)).not.toThrow()
    }
  })
})
