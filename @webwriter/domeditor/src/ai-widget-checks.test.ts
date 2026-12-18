// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import {aiWidgetMarkupProblems} from "./ai-widget-checks"
import type {AIWidgetElementReference} from "./ai-widget-reference"

const automaton: AIWidgetElementReference = {tag: "ww-automaton", description: "", attributes: [
  {name: "mode", type: '"edit" | "simulate"', description: ""},
  {name: "allowedmodes", type: '("edit" | "simulate")[]', description: ""},
  {name: "testwords", type: "string[]", description: ""},
  {name: "speed", type: "number", description: ""},
  {name: "no-help", type: "boolean", description: ""},
  {name: "data-from", type: "#id[signal]", description: ""},
], signals: [{name: "accepted", shape: "boolean", description: ""}],
dataBlocks: [{description: "", schema: {type: "object", required: ["states"], properties: {states: {type: "array", items: {type: "object", required: ["id"], properties: {id: {type: "integer"}}}}}}}]}
const elements = new Map([[automaton.tag, automaton]])
const fragment = (html: string) => {
  const template = document.createElement("template")
  template.innerHTML = html
  return template.content
}
const problems = (html: string) => aiWidgetMarkupProblems([fragment(html)], elements, new Set(["ww-automaton", "ww-old"]))

describe("aiWidgetMarkupProblems", () => {
  it("accepts markup that follows the reference, lists in either encoding included", async () => {
    expect(await problems(`<ww-automaton id="a" mode="simulate" allowedmodes="edit simulate" testwords='["ab"]' speed="2" no-help data-from="#a[accepted]" class="x" aria-label="A">
      <script type="application/json" slot="data">{"states": [{"id": 0}], "extra": true}</script></ww-automaton>`)).toEqual([])
    expect(await problems(`<ww-automaton allowedmodes='["simulate"]'></ww-automaton><p unknown="x">Other markup is not checked.</p>`)).toEqual([])
  })

  it("reports what to change in attributes, values, elements and signal references", async () => {
    expect(await problems(`<ww-automaton id="a" mode="run" allowedmodes="simulate play" testwords="ab, ba" speed="fast" no-help="false" colour="red" data-from="#a[result]"></ww-automaton><ww-old></ww-old><ww-automaton data-from="a.accepted"></ww-automaton>`)).toEqual([
      '<ww-automaton mode="run">: the value must be one of "edit" | "simulate".',
      '<ww-automaton allowedmodes="simulate play">: the items must be among "edit", "simulate".',
      "<ww-automaton testwords>: the value must be JSON of type string[].",
      '<ww-automaton speed="fast">: the value must be a number.',
      '<ww-automaton> has no attribute "colour": remove it or use one the reference lists.',
      '<ww-automaton data-from="#a[result]">: <ww-automaton id="a"> publishes no signal "result"; it publishes accepted.',
      "<ww-old> is not a current element of its package: use the elements its reference lists.",
      '<ww-automaton data-from="a.accepted">: write a signal reference as #id[signal].',
    ])
  })

  it("checks data blocks against the package's schema and reports the deepest failures", async () => {
    expect(await problems(`<ww-automaton><script type="application/json" slot="data">{"states": [{"id": "zero"}]}</script></ww-automaton>`))
      .toEqual([expect.stringMatching(/^<ww-automaton> data block \/states\/0\/id: .*integer.* \(see the block's schema in the reference\)\.$/)])
    expect(await problems(`<ww-automaton><script type="application/json" slot="data">{states: []}</script></ww-automaton>`))
      .toEqual([expect.stringMatching(/^<ww-automaton> data block: the text must be JSON/)])
    expect(await problems(`<ww-automaton><script type="application/json" slot="data">{"states": [{"id": 0} {"id": 1}]}</script></ww-automaton>`))
      .toEqual([expect.stringMatching(/here: …\{"states": \[\{"id": 0\} ⟨HERE⟩\{"id": 1\}\]\}…\.$/)])
  })

  it("fails closed when the JSON schema validator cannot load", async () => {
    vi.doMock("@cfworker/json-schema", () => { throw new Error("offline") })
    try {
      const unavailable: AIWidgetElementReference = {
        tag: "ww-unavailable-schema", description: "", attributes: [],
        dataBlocks: [{description: "", schema: {type: "object"}}],
      }
      const html = fragment('<ww-unavailable-schema><script type="application/json" slot="data">{}</script></ww-unavailable-schema>')
      await expect(aiWidgetMarkupProblems([html], new Map([[unavailable.tag, unavailable]]), new Set([unavailable.tag])))
        .rejects.toThrow("The widget data schema could not be checked")
    }
    finally { vi.doUnmock("@cfworker/json-schema") }
  })

  it("fails closed when a JSON data block declares a schema that is not inline", async () => {
    const referenced: AIWidgetElementReference = {
      tag: "ww-referenced-schema", description: "", attributes: [],
      dataBlocks: [{description: "", schema: "https://example.org/schema.json"}],
    }
    const html = fragment('<ww-referenced-schema><script type="application/json" slot="data">{}</script></ww-referenced-schema>')
    await expect(aiWidgetMarkupProblems([html], new Map([[referenced.tag, referenced]]), new Set([referenced.tag])))
      .rejects.toThrow("the declared data schema is not an inline JSON Schema and cannot be checked")
  })

  it("requires JSON in the scoped slot and skips solution blocks when finding responses", async () => {
    expect(await problems('<ww-automaton><script type="application/xml" slot="data"><state/></script></ww-automaton>'))
      .toEqual(['<ww-automaton> needs an inline application/json script for slot="data".'])
    expect(await problems('<ww-automaton referee-players="2"><script type="application/json" slot="solution">{"key":1}</script></ww-automaton>'))
      .toEqual([])
  })

  it("checks an explicitly declared local XML document", async () => {
    const score: AIWidgetElementReference = {tag: "ww-score", description: "", attributes: [], dataBlocks: [{description: "", selector: "script[slot=score]", schema: "https://example.org/musicxml.xsd"}]}
    const check = (xml: string) => aiWidgetMarkupProblems([fragment(`<ww-score><script type="application/xml" slot="score">${xml}</script></ww-score>`)], new Map([[score.tag, score]]), new Set([score.tag]))
    expect(await check("<score-partwise><part-list/></score-partwise>")).toEqual([])
    expect(await check("<score-partwise><part-list></score-partwise>")).toEqual([expect.stringMatching(/^<ww-score> script\[slot=score\]: the XML is not well-formed/)])
  })
})
