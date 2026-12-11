/** A new learning resource can be authored in one native editor edit. All free text is escaped. */
export const composeResourceTool = {type: "function", function: {name: "compose_resource",
  description: "Write the requested learning resource in one ordered batch of substantive learner-facing blocks. Use a response block wherever an open student input is required. Each diagram is a labeled multiline text sketch. Use image figures only with a real source URL.",
  parameters: {type: "object", properties: {summary: {type: "string"}, blocks: {type: "array", minItems: 1, maxItems: 48, items: {
    type: "object", properties: {
      kind: {type: "string", enum: ["title", "heading", "paragraph", "list", "table", "diagram", "figure", "response"]},
      text: {type: "string", description: "Heading, paragraph, multiline labeled diagram, or the student-facing response prompt."},
      caption: {type: "string"}, headers: {type: "array", items: {type: "string"}},
      rows: {type: "array", items: {type: "array", items: {type: "string"}}}, items: {type: "array", items: {type: "string"}},
      url: {type: "string", description: "Existing source image URL for a figure."}, alt: {type: "string"},
    }, required: ["kind"], additionalProperties: false}}}, required: ["summary", "blocks"], additionalProperties: false}}}

export const resourceText = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
export const responseWidget = (prompt: string) => `<webwriter-text grading-method="ungraded" rows="4"><p slot="prompt">${resourceText(prompt)}</p></webwriter-text>`

export function renderResourceBlocks(value: unknown): {html: string, widgets: boolean} {
  if(!Array.isArray(value) || !value.length || value.length > 48) throw new Error("Provide between one and 48 resource blocks.")
  let widgets = false
  const html = value.map((block, index) => {
    const fail = (message: string): never => { throw new Error(`Block ${index + 1}: ${message}`) }
    if(!block || typeof block !== "object" || Array.isArray(block)) return fail("Expected a resource block.")
    const text = (value: unknown, length = 8000): string =>
      typeof value === "string" && value.trim() && value.length <= length ? value : fail("Expected bounded learner-facing text.")
    const caption = block.caption === undefined ? "" : resourceText(text(block.caption, 1000))
    switch(block.kind) {
      case "title": return `<h1>${resourceText(text(block.text))}</h1>`
      case "heading": return `<h2>${resourceText(text(block.text))}</h2>`
      case "paragraph": return `<p>${resourceText(text(block.text))}</p>`
      case "response": widgets = true; return responseWidget(text(block.text, 2000))
      case "diagram": {
        const lines = resourceText(text(block.text)).replace(/\r\n?/g, "\n").replace(/\t/g, "    ").replace(/ /g, "&#160;").replace(/\n/g, "<br>")
        return `<p><code>${lines}</code></p>${caption ? `<p>${caption}</p>` : ""}`
      }
      case "figure": {
        const url = new URL(text(block.url, 2000))
        if(!["https:", "http:"].includes(url.protocol)) return fail("Supply an HTTP image source.")
        return `<figure><img src="${resourceText(url.href)}" alt="${resourceText(text(block.alt, 500))}">${caption ? `<figcaption>${caption}</figcaption>` : ""}</figure>`
      }
      case "list":
        if(!Array.isArray(block.items) || !block.items.length || block.items.length > 50) return fail("Supply list items.")
        return `<ul>${block.items.map((item: unknown) => `<li>${resourceText(text(item, 1500))}</li>`).join("")}</ul>`
      case "table": {
        const {headers, rows} = block
        if(!Array.isArray(headers) || !headers.length || headers.length > 12 || !Array.isArray(rows) || !rows.length || rows.length > 50) return fail("Supply table headers and rows.")
        const body = rows.map(row => {
          if(!Array.isArray(row) || row.length !== headers.length) return fail("Each row needs one cell per header.")
          return `<tr>${row.map(cell => `<td>${cell === "" ? "" : resourceText(text(cell, 1500))}</td>`).join("")}</tr>`
        }).join("")
        return `<table>${caption ? `<caption>${caption}</caption>` : ""}<thead><tr>${headers.map(h => `<th>${resourceText(text(h, 240))}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`
      }
      default: return fail("Choose a supported resource block kind.")
    }
  }).join("")
  if(html.length > 140_000) throw new Error("The generated batch exceeds the editor size limit. Split it into two substantive changes.")
  return {html, widgets}
}
