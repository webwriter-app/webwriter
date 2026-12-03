// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {applyRawStyleEntries, authoredStyleDeclarations} from "./inline-style-declarations"

describe("authored inline declarations", () => {
  it("reads decoded names, nested values, duplicate priority, and unusual prefixes", () => {
    const declarations = authoredStyleDeclarations(
      ' /* ; */ m\\61 rgin : 2px !/**/ ImPoRtAnT; margin: 4px;\r\n --Spec: [a; b]; --spec: url("a;b"); ? color: red',
    )
    expect([...declarations]).toEqual([
      ["margin", {value: "2px", priority: "important"}],
      ["--Spec", {value: "[a; b]", priority: ""}],
      ["--spec", {value: 'url("a;b")', priority: ""}],
      ["color", {value: "red", priority: ""}],
    ])
  })

  it("places a shorthand before its escaped longhand and preserves unrelated source", () => {
    const element = document.createElement("p")
    element.setAttribute("style", '/* untouched */ --Mixed: fn("a;b"); ? margin: 98px; margin-\\6c eft: 2px; COLOR: red; margin: 1px')
    applyRawStyleEntries(element, [{name: "margin", value: "3px", priority: "important"}])
    expect(element.getAttribute("style")).toBe(
      '/* untouched */ --Mixed: fn("a;b"); ? margin: 98px; margin: 3px !important; margin-\\6c eft: 2px; COLOR: red',
    )
  })
})
