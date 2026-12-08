import {expect, it} from "vitest"
import {aiTools, validateAIChangeOperations} from "./ai-tools"

it("advertises a model-callable preflight with the queue operation shape", () => {
  const check = aiTools.find(tool => tool.function.name === "check_document_change")!.function
  const queue = aiTools.find(tool => tool.function.name === "queue_document_change")!.function
  expect(check.parameters.properties.operations).toEqual(queue.parameters.properties.operations)
  expect(check.parameters.required).toEqual(["summary", "operations"])
})

it("sends back operations whose html is only a placeholder", () => {
  for(const html of ["<p>placeholder</p>", "TODO", "<section><p>…</p></section>", "<p>Lorem ipsum dolor sit amet</p>"]) {
    expect(() => validateAIChangeOperations([{type: "insert_html", target: "t", position: "append", html}]), html).toThrow(/only a placeholder/)
  }
  for(const html of ["<p>A placeholder is a variable that holds a place.</p>", "<table><tr><td>TODO list</td></tr></table>"]) {
    expect(() => validateAIChangeOperations([{type: "insert_html", target: "t", position: "append", html}]), html).not.toThrow()
  }
})

it("accepts bounded slide contents and rejects mixed or malformed document sources", () => {
  const valid = {type: "replace_document", target: "body", layout: "slides", slides: ["<h2>One</h2>", "<p>Two</p>"]}
  expect(() => validateAIChangeOperations([valid])).not.toThrow()
  for(const operation of [
    {...valid, html: "<p>Mixed</p>"},
    {...valid, slides: []},
    {...valid, slides: [42]},
    {...valid, slides: Array(51).fill("<p>Slide</p>")},
    {...valid, layout: "canvas"},
    {type: "replace_document", target: "body"},
  ]) expect(() => validateAIChangeOperations([operation])).toThrow()
})
