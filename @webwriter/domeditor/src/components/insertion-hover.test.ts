// @vitest-environment happy-dom
import {expect, it} from "vitest"
import {InsertionHover} from "./insertion-hover"

it("keeps insertion hover active until focus and pointer have left", () => {
  const control = document.createElement("div")
  const states: object[] = []
  control.addEventListener("insertion-hover-change", event => states.push((event as CustomEvent).detail))
  const hover = new InsertionHover(control)
  hover.update(control, "focus", true, true, "p")
  hover.update(control, "pointer", true, true, "p")
  hover.update(control, "pointer", false, true, "p")
  hover.update(control, "focus", false, true, "p")
  expect(states).toEqual([{hovered: true, tag: "p"}, {hovered: false}])
})

it("clears the previous menu row before activating the next row", () => {
  const menu = document.createElement("div")
  const first = document.createElement("button"), second = document.createElement("button")
  const states: object[] = []
  menu.addEventListener("insertion-hover-change", event => states.push((event as CustomEvent).detail))
  const hover = new InsertionHover(menu)
  hover.update(first, "focus", true, true, "p")
  hover.update(second, "pointer", true, true, "h1")
  hover.update(first, "focus", false, true, "p")
  hover.clear()
  expect(states).toEqual([{hovered: true, tag: "p"}, {hovered: false}, {hovered: true, tag: "h1"}, {hovered: false}])
})
