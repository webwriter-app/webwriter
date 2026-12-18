// @vitest-environment happy-dom
import {afterEach, beforeAll, describe, expect, it} from "vitest"
import {ambiguousGapChoices} from "./ai-assessment-checks"
import {DOMEditor} from "./domeditor"
import type {AIChangeOperation} from "./ai-tools"

const savedGap = `<webwriter-gap ignore-case="" points="2">
  <webwriter-quiz-hint slot="hint"><p>Think of a common mass unit and a unit that describes a three-dimensional amount of space.</p></webwriter-quiz-hint>
  <p slot="prompt">Fill in the units in this sentence.</p>
  <p>Mass may be measured in <webwriter-gap-item choices="[&quot;kilograms&quot;,&quot;pounds&quot;]">grams</webwriter-gap-item>, while volume may be measured in <webwriter-gap-item choices="[&quot;liters&quot;,&quot;square centimeters&quot;]">cubic centimeters</webwriter-gap-item>.</p>
  <webwriter-quiz-feedback slot="feedback"><p>Grams (g) are a mass unit, and cubic centimeters (cm³) are a volume unit.</p></webwriter-quiz-feedback>
</webwriter-gap>`

const testGap = (clue: string, attributes = "", prompt = "Choose the units.") => `<webwriter-gap ${attributes}><p slot="prompt">${prompt}</p><p>${clue}</p></webwriter-gap>`
const check = (html: string) => {
  const template = document.createElement("template")
  template.innerHTML = html
  return ambiguousGapChoices(template.content.firstElementChild!)
}

describe("ambiguous AI gap choices", () => {
  it("identifies both ambiguous dropdowns from the saved density exercise", () => {
    expect(check(savedGap)).toEqual([
      '"grams", "kilograms", "pounds" all measure mass. The dropdown accepts only "grams".',
      '"cubic centimeters", "liters" all measure volume. The dropdown accepts only "cubic centimeters".',
    ])
  })

  it("checks alternative unit names and synthesized dropdown choices", () => {
    expect(check(testGap(`A unit for distance is <webwriter-gap-item choices='["inches","mL"]'>km</webwriter-gap-item>.`, "",
      "Choose the required unit from the dropdown.")))
      .toEqual([expect.stringContaining('"km", "inches" all measure distance')])
    expect(check(testGap(`Volume can be expressed in <webwriter-gap-item>cm³</webwriter-gap-item>;
      volume can be expressed in <webwriter-gap-item>mL</webwriter-gap-item>.`, 'mode="dropdown"'))).toHaveLength(2)
  })

  it("accepts prompts and inline clues that constrain the answer", () => {
    const gap = `<webwriter-gap-item choices='["kg","oz"]'>g</webwriter-gap-item>`
    expect(check(testGap(`Mass is measured in ${gap}.`, "", "Use g for the mass in this recipe."))).toEqual([])
    expect(check(testGap(`In the units used in this lab, mass is measured in ${gap}.`))).toEqual([])
    expect(check(testGap(`Mass is measured in ${gap}.`, "", "Use the metric unit printed on the scale."))).toEqual([])
    expect(check(testGap(`Mass is measured in ${gap}.`).replace("</webwriter-gap>", "<p>Complete the sentence in grams or in the symbol g.</p></webwriter-gap>")))
      .toEqual([])
  })

  it("recognizes when a unit system narrows the available choices", () => {
    const prompt = "Choose a metric unit of mass."
    expect(check(testGap(`Mass is measured in <webwriter-gap-item choices='["kg","oz"]'>g</webwriter-gap-item>.`, "", prompt)))
      .toEqual([expect.stringContaining('"g", "kg" all measure mass')])
    expect(check(testGap(`Mass is measured in <webwriter-gap-item choices='["lb","oz"]'>g</webwriter-gap-item>.`, "", prompt))).toEqual([])
  })

  it("accepts choices that do not fit, typed blanks and open grading", () => {
    expect(check(testGap(`Mass is measured in <webwriter-gap-item choices='["liters","m²"]'>g</webwriter-gap-item>.`))).toEqual([])
    expect(check(testGap(`Mass is measured in <webwriter-gap-item choices='[]'>g</webwriter-gap-item>;
      mass is measured in <webwriter-gap-item choices='[]'>kg</webwriter-gap-item>.`, 'mode="dropdown"'))).toEqual([])
    expect(check(savedGap.replace("ignore-case", 'grading-method="self-assess" ignore-case'))).toEqual([])
  })
})

describe("assessment validation in the shared AI operation draft", () => {
  const availableWidgets = ["webwriter-gap", "webwriter-gap-item", "webwriter-quiz-hint", "webwriter-quiz-feedback"]
  let editor: DOMEditor | undefined
  beforeAll(() => availableWidgets.forEach(tag => {
    if(!customElements.get(tag)) customElements.define(tag, class extends HTMLElement {})
  }))
  afterEach(() => {
    editor?.destroy()
    document.body.replaceChildren()
  })

  it("returns the operation and actionable feedback before previewing the saved exercise", () => {
    document.body.innerHTML = "<p>Keep.</p>"
    editor = new DOMEditor()
    const state = editor.features.state.actions
    const {target} = state.readAIDocument({type: "readAIDocument", mode: "boundary"})
    const operations: AIChangeOperation[] = [{type: "insert_html", target, position: "append", html: savedGap}]
    expect(state.checkAIOperations({type: "checkAIOperations", operations, availableWidgets, diagnostics: true}))
      .toMatchObject({status: "invalid", diagnostics: [{code: "ambiguous_gap_choices", operationIndex: 0, element: "webwriter-gap",
        message: expect.stringMatching(/kilograms.*liters/), suggestion: expect.stringContaining("Specify the required unit")}]})
    expect(() => state.previewAIOperations({type: "previewAIOperations", editId: "bad-gap", summary: "Add a gap", operations, availableWidgets}))
      .toThrow("Specify the required unit")
    expect(editor.toHTML(true)).toBe("<p>Keep.</p>")
    const repaired = savedGap.replace('kilograms&quot;,&quot;pounds', 'liters&quot;,&quot;milliliters')
      .replace('liters&quot;,&quot;square centimeters', 'grams&quot;,&quot;square centimeters')
    expect(state.checkAIOperations({type: "checkAIOperations", availableWidgets, diagnostics: true,
      operations: [{type: "insert_html", target, position: "append", html: repaired}]})).toMatchObject({status: "checked"})
  })

  it("does not regrade or block reused legacy assessments during unrelated edits", () => {
    document.body.innerHTML = savedGap
    editor = new DOMEditor()
    const state = editor.features.state.actions
    const {target} = state.readAIDocument({type: "readAIDocument"})
    const operation = {type: "replace_document" as const, target, rewrite: true, html: `<h2>Density</h2>${editor.toHTML(true)}`}
    expect(state.checkAIOperations({type: "checkAIOperations", operations: [operation], availableWidgets, diagnostics: true})).toMatchObject({status: "checked"})
    const widget = state.inspectAIElements({type: "inspectAIElements", selector: "webwriter-gap"}).elements[0].target
    const configuration: AIChangeOperation[] = [{type: "set_attributes", target: widget, attributes: {title: "Practice"}}]
    expect(state.checkAIOperations({type: "checkAIOperations", operations: configuration, availableWidgets, diagnostics: true})).toMatchObject({status: "checked"})
  })

  it("checks an existing task when a configuration edit enables automatic grading", () => {
    document.body.innerHTML = savedGap.replace("ignore-case", 'grading-method="ungraded" ignore-case')
    editor = new DOMEditor()
    const state = editor.features.state.actions
    const target = state.inspectAIElements({type: "inspectAIElements", selector: "webwriter-gap"}).elements[0].target
    const operations: AIChangeOperation[] = [{type: "set_attributes", target, attributes: {"grading-method": "partial"}}]
    expect(state.checkAIOperations({type: "checkAIOperations", operations, availableWidgets, diagnostics: true}))
      .toMatchObject({status: "invalid", diagnostics: [{code: "ambiguous_gap_choices"}]})
  })
})
