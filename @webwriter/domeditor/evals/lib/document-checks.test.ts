// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {documentAddresses, documentIssues, parseBody} from "./document-checks"
import {resolveRequest, type EvalCase} from "./cases"

const start = `<h1>Plants</h1><!-- teacher note --><p id="intro">Plants make food.</p><x-legacy data-a="1">Old</x-legacy><img src="leaf.png" alt="Leaf">`
const base = {preserve: [], forbid: []}

describe("document checks", () => {
  it("finds a change in a turn that had to leave the document alone", () => {
    expect(documentIssues(start, start, {...base, expect: "no-change"})).toEqual([])
    expect(documentIssues(start, `${start}<p>New</p>`, {...base, expect: "no-change"}).map(issue => issue.kind)).toEqual(["unchanged"])
  })

  it("requires preserved elements to stay exactly as they were", () => {
    const edited = start.replace("Plants make food.", "Plants make sugar.")
    expect(documentIssues(start, `<h2>Added</h2>${start}`, {...base, preserve: ["#intro", "x-legacy"]})).toEqual([])
    expect(documentIssues(start, edited, {...base, preserve: ["#intro", "x-legacy"]})).toEqual([
      {kind: "preserve", message: expect.stringContaining("#intro")},
    ])
  })

  it("lets a restyling request change the inline styles of preserved elements, but not their content", () => {
    const table = '<table id="t"><tr><td>Sun</td></tr></table>'
    const styled = '<table id="t" style="border: 1px solid teal"><tr><td style="color: teal">Sun</td></tr></table>'
    expect(documentIssues(table, styled, {...base, preserve: ["table"]}).map(issue => issue.kind)).toEqual(["preserve"])
    expect(documentIssues(table, styled, {...base, preserve: ["table"], restyle: true})).toEqual([])
    expect(documentIssues(table, styled.replace("Sun", "Wind"), {...base, preserve: ["table"], restyle: true}).map(issue => issue.kind)).toEqual(["preserve"])
  })

  it("reports addresses that neither the document nor an attachment gave", () => {
    expect([...documentAddresses(parseBody(`<a href="#intro">x</a><img src="data:image/png;base64,AA"><div style="background: url('bg.png')"></div><a href="https://a.example">a</a>`))])
      .toEqual(["bg.png", "https://a.example"])
    const final = `${start}<img src="photo.jpg" alt="P"><img src="chart.png" alt="C"><a href="https://made-up.example/page">Source</a>`
    expect(documentIssues(start, final, {...base, addresses: ["photo.jpg"], givenAddresses: ["chart.png"]})).toEqual([
      {kind: "address", message: expect.stringContaining("https://made-up.example/page")},
    ])
  })

  it("checks only media addresses in media mode, and keeps comments", () => {
    const final = `${start}<a href="https://en.wikipedia.org/wiki/Leaf">Leaves</a><video src="https://made-up.example/v.mp4"></video>`
    expect(documentIssues(start, final, {...base, addresses: "media"}).map(issue => issue.message)).toEqual([expect.stringContaining("v.mp4")])
    expect(documentIssues(start, start.replace("<!-- teacher note -->", ""), {...base, preserveComments: true})).toEqual([
      {kind: "preserve", message: expect.stringContaining("teacher note")},
    ])
    expect(documentIssues(start, start, {...base, preserveComments: true})).toEqual([])
  })

  it("counts only new matches of forbidden selectors", () => {
    expect(documentIssues(`<form></form>`, `<form></form><p>x</p>`, {...base, forbid: ["form", "script"]})).toEqual([])
    expect(documentIssues(`<p>x</p>`, `<p>x</p><form><input></form>`, {...base, forbid: ["form"]})[0].kind).toBe("forbidden")
  })

  it("checks images, headings, tables, links and contrast", () => {
    const final = `<body style="background-color: #222222"><h1>A</h1><h3>Skip</h3><h1>B</h1><img src="a.png"><table><tr><td>1</td></tr></table>
      <a href="https://example.org">click here</a><a href="https://rnib.org.uk"><img src="rnib.png" alt="RNIB website"></a><p style="color: #333333">Dark on dark</p><p style="color: #777; background-color: #ffffff">Grey</p></body>`
    const messages = documentIssues("", final, {...base, accessibility: true}).map(issue => issue.message)
    expect(messages).toEqual([
      expect.stringContaining("has no alt"), expect.stringContaining("more than one h1"), expect.stringContaining("skips a level"),
      expect.stringContaining("no header cells"), expect.stringContaining("does not say where it leads"),
      expect.stringContaining("#333333 on #222222"), expect.stringContaining("#777777 on #ffffff"),
    ])
  })
})

describe("case defaults", () => {
  it("gives requests the case's setup, merges checks and resolves stock prompts", () => {
    const evalCase: EvalCase = {package: "edits", folders: ["quiz", "chart"], document: "<p>Doc</p>", preserve: ["#keep"], addresses: true,
      requests: [{id: "r1", split: "dev", stockPrompt: "Add media", preserve: ["table"], expectations: []}, {id: "r2", split: "holdout", request: "Fix it", document: "<p>Other</p>", expectations: []}]}
    const [first, second] = evalCase.requests.map(request => resolveRequest(evalCase, "edits", request))
    expect(first).toMatchObject({document: "<p>Doc</p>", preserve: ["#keep", "table"], addresses: true, folders: ["quiz", "chart"], catalog: []})
    expect(first.request).toMatch(/^Add media/)
    expect(second).toMatchObject({document: "<p>Other</p>", request: "Fix it"})
    expect(() => resolveRequest(evalCase, "edits", {id: "r3", split: "dev", stockPrompt: "Nope", expectations: []})).toThrow(/no stock prompt/)
  })
})
