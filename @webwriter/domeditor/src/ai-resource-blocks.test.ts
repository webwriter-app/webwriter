// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import {renderResourceBlocks, resourceReviewEvidence} from "./ai-resource-blocks"
import {HeadlessAssistantTurn} from "./headless/assistant-session"

describe("delegated native resource composition", () => {
  it("renders learner data as text and creates native digital response widgets", () => {
    const batch = renderResourceBlocks([{kind: "title", text: "River survey"}, {kind: "paragraph", text: "Compare A < B."},
      {kind: "diagram", text: "Survey points", shapes: [{kind: "rect", x: 10, y: 30, width: 110, height: 60, label: "Left bank"},
        {kind: "arrow", x: 120, y: 60, x2: 300, y2: 120}, {kind: "label", x: 300, y: 150, label: "Right < bank"}]},
      {kind: "table", headers: ["Site", "Width"], rows: [["A", "12"], ["B", "18"]]}, {kind: "response", text: "How do A & B differ?"},
      {kind: "figure", url: "https://example.org/river.jpg", alt: "The survey site", caption: "River reach"}])
    const body = document.createElement("main")
    body.innerHTML = batch.html
    expect(batch.widgets).toBe(true)
    expect(body.querySelector("p")?.textContent).toBe("Compare A < B.")
    expect(body.querySelector("svg")?.namespaceURI).toBe("http://www.w3.org/2000/svg")
    expect(resourceReviewEvidence(body)).toMatchObject({drawings: [{title: "Survey points", geometry: {rect: 1, polygon: 1, line: 1},
      labels: ["Left bank", "Right < bank"]}], widgets: [{element: "webwriter-text", prompt: "How do A & B differ?"}]})
    expect(body.querySelectorAll("th")).toHaveLength(2)
    expect(body.querySelector("webwriter-text [slot=prompt]")?.textContent).toBe("How do A & B differ?")
    expect(body.querySelector("img")?.alt).toBe("The survey site")
    expect(() => renderResourceBlocks([{kind: "table", headers: ["X", "Y"], rows: [["only X"]]}])).toThrow("one cell per header")
    expect(() => renderResourceBlocks([{kind: "figure", url: "javascript:alert(1)", alt: "X"}])).toThrow("HTTP image source")
    expect(() => renderResourceBlocks([{kind: "diagram", text: "Labels in a code block"}])).toThrow("geometry")
    expect(() => renderResourceBlocks([{kind: "diagram", text: "Only labels", shapes: [{kind: "label", x: 12, y: 50, label: "A"}]}])).toThrow("drawn shape")
  })

  it.each([
    ["create", "document", "<p></p>", true],
    ["create", "document", "<p>Existing work.</p>", false],
    ["create", "canvas", "<p></p>", false],
    ["create", "board", "<p></p>", false],
    ["create", "slides", "<p></p>", false],
    ["adapt", "document", "<p></p>", false],
  ] as const)("routes %s in %s with %s to the correct editor tools", async (mode, layout, html, compose) => {
    const handler = vi.fn(async () => ({html, target: "current", layout, truncated: false}))
    const turn = new HeadlessAssistantTurn(JSON.stringify({mode, layout, brief: "Help learners interpret a survey."}),
      "scripted", {search: false, references: []}, handler, {remaining_tokens: 80_000, reserve_tokens: 8000})
    try {
      const progress = await turn.firstEvent()
      if(!("id" in progress)) throw new Error("Missing progress event")
      const next = await turn.continue({id: progress.id})
      if(next.kind !== "model") throw new Error("Missing model request")
      const tools = (next.request.tools ?? []) as {function: {name: string}}[]
      expect(tools.map(t => t.function.name)).toEqual(compose ? ["compose_resource", "load_editor_tools"] : [])
    } finally { turn.cancel() }
  })

  it("supports named colors and 3-digit hex in schematic diagram shapes with safe fallback", () => {
    const batch = renderResourceBlocks([{
      kind: "diagram",
      text: "Nile regions",
      shapes: [
        {kind: "rect", x: 10, y: 10, width: 100, height: 60, color: "lightgreen", label: "Oase"},
        {kind: "ellipse", x: 150, y: 20, width: 80, height: 50, color: "#0a0", label: "Niltal"},
        {kind: "line", x: 250, y: 10, x2: 250, y2: 300, color: "blue", label: "Nil"},
        {kind: "rect", x: 300, y: 40, width: 90, height: 60, color: "brown", label: "Stadt"},
        {kind: "rect", x: 420, y: 40, width: 80, height: 60, color: "javascript:bad", label: "Fallback"},
      ],
    }])
    expect(batch.html).toContain('fill="#86efac"')
    expect(batch.html).toContain('fill="#00aa00"')
    expect(batch.html).toContain('stroke="#3b82f6"')
    expect(batch.html).toContain('fill="#92400e"')
    expect(batch.html).toContain('fill="#d6e8ed"')
  })
})
