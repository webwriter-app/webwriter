/** A new learning resource can be authored in one native editor edit. All free text is escaped. */
export const composeResourceTool = {type: "function", function: {name: "compose_resource",
  description: "Write the requested learning resource in one ordered batch of substantive learner-facing blocks. Use a response block for each requested open input. Draw diagrams as labeled native SVG shapes in a 600 by 360 coordinate space. Use image figures only with a real source URL.",
  parameters: {type: "object", properties: {summary: {type: "string"}, blocks: {type: "array", minItems: 1, maxItems: 48, items: {
    type: "object", properties: {
      kind: {type: "string", enum: ["title", "heading", "paragraph", "list", "table", "diagram", "figure", "response"]},
      text: {type: "string", description: "Heading, paragraph, accessible diagram title, or student-facing response prompt."},
      shapes: {type: "array", minItems: 1, maxItems: 40, description: "Diagram geometry on a 600×360 drawing. Place shapes and visible labels within the drawing. Rectangles/ellipses use bounding boxes. Lines/arrows use two endpoints. Supply a label on at least one shape or as a separate label.", items: {
        type: "object", properties: {kind: {type: "string", enum: ["rect", "ellipse", "line", "arrow", "label"]},
          x: {type: "number"}, y: {type: "number"}, width: {type: "number"}, height: {type: "number"},
          x2: {type: "number"}, y2: {type: "number"}, label: {type: "string"}, color: {type: "string", description: "Optional 6-digit hex color."}},
        required: ["kind", "x", "y"], additionalProperties: false}},
      caption: {type: "string"}, headers: {type: "array", items: {type: "string"}},
      rows: {type: "array", items: {type: "array", items: {type: "string"}}}, items: {type: "array", items: {type: "string"}},
      url: {type: "string", description: "Existing source image URL for a figure."}, alt: {type: "string"},
    }, required: ["kind"], additionalProperties: false}}}, required: ["summary", "blocks"], additionalProperties: false}}}

export const resourceText = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
export const responseWidget = (prompt: string) => `<webwriter-text grading-method="ungraded" rows="4"><p slot="prompt">${resourceText(prompt)}</p></webwriter-text>`

export const repairResourceTool = {type: "function", function: {name: "repair_resource_block",
  description: "Repair only the confirmed missing or incorrect part of the accepted resource. To replace a deficient existing block, supply its current target from inspect_elements. Omit the target only to append genuinely missing blocks. Leave fulfilled content intact.",
  parameters: {...composeResourceTool.function.parameters, properties: {...composeResourceTool.function.parameters.properties,
    target: {type: "string", description: "Current native target of the one existing block to replace."}}}}}

/** Bounded structural evidence from the whole accepted DOM, even when the HTML read is paginated. */
export function resourceReviewEvidence(root: ParentNode) {
  const short = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, 240)
  const drawings = Array.from(root.querySelectorAll("svg"))
  const images = Array.from(root.querySelectorAll("img"))
  const widgets = Array.from(root.querySelectorAll("*")).filter(el => el.localName.includes("-") && !el.closest("svg"))
  return {
    drawingCount: drawings.length, drawings: drawings.slice(0, 16).map(el => ({
      title: short(el.getAttribute("aria-label") || el.querySelector("title")?.textContent),
      geometry: Object.fromEntries(["rect", "circle", "ellipse", "path", "line", "polygon", "polyline"].map(shape => [shape, el.querySelectorAll(shape).length]).filter(([, count]) => count)),
      labels: Array.from(el.querySelectorAll("text")).slice(0, 40).map(label => short(label.textContent)),
    })),
    imageCount: images.length, images: images.slice(0, 16).map(el => ({alt: short(el.getAttribute("alt")),
      caption: short(el.closest("figure")?.querySelector("figcaption")?.textContent)})),
    widgetCount: widgets.length, widgets: widgets.slice(0, 32).map(el => ({element: el.localName,
      prompt: short(el.querySelector('[slot="prompt"]')?.textContent || el.getAttribute("aria-label"))})),
  }
}

const DIAGRAM_NAMED_COLORS: Record<string, string> = {
  blue: "#3b82f6", lightblue: "#93c5fd", darkblue: "#1d4ed8",
  green: "#22c55e", lightgreen: "#86efac", darkgreen: "#15803d",
  yellow: "#eab308", gold: "#facc15", orange: "#f97316", red: "#ef4444",
  brown: "#92400e", tan: "#d2b48c", beige: "#f5f5dc", sand: "#e7d3a8",
  gray: "#9ca3af", grey: "#9ca3af", lightgray: "#d1d5db", lightgrey: "#d1d5db",
  darkgray: "#4b5563", darkgrey: "#4b5563", white: "#ffffff", black: "#000000",
  purple: "#a855f7", teal: "#14b8a6", cyan: "#06b6d4",
}

function diagramColor(value: unknown, fallback: string): string {
  if(typeof value !== "string") return fallback
  const trimmed = value.trim().toLowerCase()
  if(/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed
  if(/^#[0-9a-f]{3}$/.test(trimmed)) return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`
  return DIAGRAM_NAMED_COLORS[trimmed] ?? fallback
}

function renderDrawing(shapes: unknown, title: string) {
  if(!Array.isArray(shapes) || !shapes.length || shapes.length > 40) throw new Error("Provide diagram geometry with 1–40 shapes.")
  let geometry = 0, labels = 0
  const coord = (value: unknown, max: number): number => {
    if(typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) throw new Error("Keep diagram coordinates within 600×360.")
    return Math.round(value * 10) / 10
  }
  const marks: string[] = [], text: string[] = []
  for(const s of shapes) {
    if(!s || typeof s !== "object") throw new Error("Each diagram shape needs a kind and position.")
    const x = coord(s.x, 600), y = coord(s.y, 360)
    const fill = diagramColor(s.color, "#d6e8ed")
    let tx = x, ty = y
    let anchor = "start"
    if(s.kind === "rect" || s.kind === "ellipse") {
      const w = coord(s.width, 600 - x), h = coord(s.height, 360 - y)
      if(!w || !h) throw new Error("Diagram boxes need positive width and height.")
      tx += w / 2; ty += h / 2; anchor = "middle"
      marks.push(s.kind === "rect" ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="#344653"/>` :
        `<ellipse cx="${tx}" cy="${ty}" rx="${w / 2}" ry="${h / 2}" fill="${fill}" stroke="#344653"/>`)
      geometry++
    } else if(s.kind === "line" || s.kind === "arrow") {
      const x2 = coord(s.x2, 600), y2 = coord(s.y2, 360), dx = x2 - x, dy = y2 - y
      const length = Math.hypot(dx, dy)
      if(!length) throw new Error("Diagram connections need distinct endpoints.")
      const stroke = diagramColor(s.color, "#344653")
      marks.push(`<line x1="${x}" y1="${y}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="2"/>`)
      if(s.kind === "arrow") {
        const u = dx / length, v = dy / length, tip = Math.min(12, length / 3)
        const a = x2 - u * tip, b = y2 - v * tip
        marks.push(`<polygon points="${x2},${y2} ${a - v * tip / 2},${b + u * tip / 2} ${a + v * tip / 2},${b - u * tip / 2}" fill="${stroke}"/>`)
      }
      tx += dx / 2; ty += dy / 2 - 8; anchor = "middle"; geometry++
    } else if(s.kind !== "label") throw new Error("Choose a supported diagram shape.")
    if(s.label !== undefined || s.kind === "label") {
      if(typeof s.label !== "string" || !s.label.trim() || s.label.length > 160) throw new Error("Use short visible diagram labels.")
      const safeX = Math.max(4, Math.min(596, tx)), safeY = Math.max(16, Math.min(352, ty))
      text.push(`<text x="${safeX}" y="${safeY}" text-anchor="${anchor}" fill="#151d22" font-size="16">${resourceText(s.label)}</text>`)
      labels++
    }
  }
  if(!geometry || !labels) throw new Error("A labeled diagram needs at least one drawn shape and a visible label.")
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 600 360" role="img" aria-label="${resourceText(title)}"><title>${resourceText(title)}</title>${marks.join("")}${text.join("")}</svg>`
}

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
      case "diagram": return renderDrawing(block.shapes, text(block.text || block.caption || block.alt, 500)) + (caption ? `<p>${caption}</p>` : "")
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
