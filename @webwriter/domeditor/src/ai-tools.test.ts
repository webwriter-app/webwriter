import {expect, it} from "vitest"
import {validateAIChangeOperations} from "./ai-tools"

it("sends back operations whose html is only a placeholder", () => {
  for(const html of ["<p>placeholder</p>", "TODO", "<section><p>…</p></section>", "<p>Lorem ipsum dolor sit amet</p>"]) {
    expect(() => validateAIChangeOperations([{type: "insert_html", target: "t", position: "append", html}]), html).toThrow(/only a placeholder/)
  }
  for(const html of ["<p>A placeholder is a variable that holds a place.</p>", "<table><tr><td>TODO list</td></tr></table>"]) {
    expect(() => validateAIChangeOperations([{type: "insert_html", target: "t", position: "append", html}]), html).not.toThrow()
  }
})
