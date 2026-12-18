// @vitest-environment happy-dom
import {beforeEach, describe, expect, it, vi} from "vitest"
import "@testing-library/jest-dom/vitest"
import {graphicShapeOptions, graphicShapeSections} from "../graphic"
import {RibbonDrawer} from "./ribbon-drawer"
import {ShapeKeyboard} from "./shape-keyboard"
import type {RibbonMenu} from "./ribbon-menu"
import {AppRibbon} from "./ribbon"
import {DomEditorToolbox} from "./toolbox"
import type {StyleCombobox} from "./style-combobox"
import type {RibbonButton} from "./ribbon-button"

beforeEach(() => document.body.replaceChildren())

describe("graphic ribbon", () => {
  it("keeps graphic alternative text last in the ribbon and just before the toolbox permissions", async () => {
    const toolbox = new DomEditorToolbox()
    toolbox.activeTool = "Edit"
    toolbox.graphic = {active: true, capture: true, alternativeText: "A flowchart"}
    document.body.append(toolbox)
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector('ribbon-drawer[data-specialized="svg"]')!
    const input = drawer.querySelector<HTMLInputElement>('input[aria-label="Graphic: Alternative text"]')!
    expect(input.closest(".media-alternative-text")).not.toBeNull()
    expect(input.value).toBe("A flowchart")
    expect(input.placeholder).toBe("Describe the graphic")
    expect(input.closest('[slot="more"]')).toBeNull()
    const primary = Array.from(drawer.children).filter(child => child.getAttribute("slot") !== "more")
    expect(primary.at(-2)).toBe(input.closest(".media-primary-options"))
    expect(primary.at(-1)?.localName).toBe("distribution-controls")
    const listener = vi.fn()
    toolbox.addEventListener("graphic-alternative-text-change", listener)
    input.value = "A revised flowchart"
    input.dispatchEvent(new Event("change", {bubbles: true}))
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({detail: {value: "A revised flowchart"}}))
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = toolbox.graphic
    document.body.append(ribbon)
    await ribbon.updateComplete
    const ribbonDrawer = ribbon.shadowRoot!.querySelector('ribbon-drawer[layout="graphic-geometry"]')!
    expect(ribbonDrawer.lastElementChild).toBe(ribbonDrawer.querySelector('input[aria-label="Graphic: Alternative text"]')?.closest(".media-primary-options"))
  })

  it("leaves drawing controls to the keyboard and keeps selected stroke styling available", async () => {
    const toolbox = new DomEditorToolbox()
    toolbox.activeTool = "Edit"
    toolbox.graphic = {active: true, capture: true, selectionCount: 1, shape: "heart", mode: "draw"}
    document.body.append(toolbox)
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector('[action^="graphic-mode:"]')).toBeNull()
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[layout="shape-paint"]')).toBeNull()
    toolbox.graphic = {active: true, capture: true, selectionCount: 1, shape: "freehand", mode: "select"}
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector('ribbon-drawer[layout="shape-paint"]')!
    expect(drawer.querySelector('[aria-label="Shape key fill color"]')).toBeNull()
    expect(drawer.querySelector('[aria-label="Shape key stroke color"]')).not.toBeNull()
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = toolbox.graphic
    document.body.append(ribbon)
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector('[action^="graphic-mode:"]')).toBeNull()
  })

  it("offers the requested text and line presets and omits removed shapes", () => {
    expect(graphicShapeOptions.filter(option => option.category === "Lines").map(option => option.type)).toEqual([
      "text-box", "image", "line", "connector", "line-start-arrow", "line-end-arrow", "line-both-arrows", "curved-connector",
    ])
    expect(graphicShapeOptions.some(option => ["rectangle", "polygon", "right-triangle", "not-equal", "multidocument", "line-callout-2"].includes(option.type))).toBe(false)
    expect(graphicShapeOptions.some(option => ["parentheses", "braces", "curved-ribbon-up", "curved-ribbon-down"].includes(option.type))).toBe(false)
    expect(graphicShapeOptions).toHaveLength(135)
    expect(graphicShapeOptions.find(option => option.type === "square-rectangle")).toMatchObject({label: "Rectangle"})
    expect(graphicShapeOptions.find(option => option.type === "image")).toMatchObject({label: "Image", icon: "Image", category: "Lines"})
    expect(graphicShapeOptions.filter(option => option.category === "Callouts").at(-1)?.type).toBe("line-callout-1")
  })

  it("orders triangles before squares, followed by other polygons and the circle", () => {
    const shapes = graphicShapeOptions.filter(option => option.category !== "Lines")
    expect(shapes[0].type).toBe("triangle")
    expect(shapes.slice(1, 10).every(option => option.category === "Rectangles")).toBe(true)
    expect(graphicShapeOptions.filter(option => option.category === "Basic shapes").slice(0, 10).map(option => option.type)).toEqual([
      "parallelogram", "trapezoid", "diamond", "pentagon", "hexagon", "heptagon", "octagon", "decagon", "dodecagon", "ellipse",
    ])
  })

  it("keeps graphic styling and shape insertion in one specialized drawer", async () => {
    const toolbox = new DomEditorToolbox()
    toolbox.activeTool = "Edit"
    toolbox.graphic = {
      active: true, capture: true, selectionCount: 1, shape: "snip-one",
      parameters: {x: "10", y: "20", width: "100", height: "80", rotation: "0", "adjust-snip": "15"},
    }
    document.body.append(toolbox)
    await toolbox.updateComplete
    const root = toolbox.shadowRoot!
    expect(Array.from(root.querySelectorAll('.toolbox-pane-content > ribbon-drawer'), drawer => drawer.getAttribute("label")).slice(0, 3)).toEqual([
      "Style", "Graphic", "Snip one corner",
    ])
    const graphic = root.querySelector<RibbonDrawer>('ribbon-drawer[data-specialized="svg"]')!
    expect(root.querySelector('ribbon-drawer[label="Graphic style"]')).toBeNull()
    expect(root.querySelector('ribbon-drawer[label="Insert shapes"]')).toBeNull()
    expect(graphic.querySelector(".graphic-geometry-controls")).toBeNull()
    const options = graphic.querySelector<HTMLElement>(".specialized-options")!
    expect(options.querySelector(".graphic-shape-gallery")).toBeNull()
    expect(options.querySelector('[action="show-shape-keyboard"]')).toBeNull()
    expect(options.querySelector('[action="import-graphic"]')).toHaveAttribute("icon", "Upload")
    expect(options.querySelector('[action="save-graphic"]')).toHaveAttribute("icon", "Download")
    expect(root.querySelector('ribbon-drawer[layout="shape-paint"]')).not.toBeNull()
    toolbox.graphic = {active: true, capture: true, selectionCount: 1, shape: "connector"}
    await toolbox.updateComplete
    expect(options.querySelector('.graphic-connector-controls')).toBeNull()
    expect(root.querySelector('ribbon-drawer[label="Connector"] .graphic-connector-controls')).not.toBeNull()
    toolbox.graphic = {active: true, capture: true, selectionCount: 2}
    await toolbox.updateComplete
    expect(root.querySelector('.graphic-connector-controls')).toBeNull()
    expect(root.querySelector('ribbon-drawer[layout="shape-paint"]')).toHaveAttribute("label", "Shapes")
  })

  it("uses the Shape drawer for new insertions without changing graphic parameters", async () => {
    const toolbox = new DomEditorToolbox()
    toolbox.activeTool = "Edit"
    toolbox.graphic = {
      active: true, capture: true, selectionCount: 0,
      parameters: {fill: "#ff0000", stroke: "#00ff00", "stroke-width": "12", opacity: "0.25"},
    }
    const listener = vi.fn()
    toolbox.addEventListener("shape-paint-change", listener)
    document.body.append(toolbox)
    await toolbox.updateComplete

    const drawer = toolbox.shadowRoot!.querySelector<HTMLElement>('ribbon-drawer[layout="shape-paint"]')!
    expect(drawer).toHaveAttribute("label", "Shape")
    expect(drawer).toHaveAttribute("icon", "Shape")
    await (drawer as RibbonDrawer).updateComplete
    const fill = drawer.querySelector<HTMLInputElement>('[aria-label="Shape key fill color"]')!
    const stroke = drawer.querySelector<HTMLInputElement>('[aria-label="Shape key stroke color"]')!
    const width = drawer.querySelectorAll<StyleCombobox>("style-combobox")[0]
    const opacity = drawer.querySelectorAll<StyleCombobox>("style-combobox")[1]

    expect(fill.value).toBe("#ffffff")
    expect(stroke.value).toBe("#334155")
    expect(toolbox.shapePaint).toEqual({fill: "#ffffff", stroke: "#334155", "stroke-width": "4", opacity: "1"})

    fill.value = "#12ab34"
    fill.dispatchEvent(new Event("input", {bubbles: true, composed: true}))
    stroke.value = "#ab1234"
    stroke.dispatchEvent(new Event("input", {bubbles: true, composed: true}))
    width.value = "6"
    width.dispatchEvent(new CustomEvent("combobox-change", {detail: {value: "6"}, bubbles: true, composed: true}))
    opacity.value = "0.5"
    opacity.dispatchEvent(new CustomEvent("combobox-change", {detail: {value: "0.5"}, bubbles: true, composed: true}))

    expect(listener).toHaveBeenNthCalledWith(1, expect.objectContaining({detail: {paint: {fill: "#12ab34", stroke: "#334155", "stroke-width": "4", opacity: "1"}}}))
    expect(listener).toHaveBeenNthCalledWith(2, expect.objectContaining({detail: {paint: {fill: "#12ab34", stroke: "#ab1234", "stroke-width": "4", opacity: "1"}}}))
    expect(listener).toHaveBeenNthCalledWith(3, expect.objectContaining({detail: {paint: {fill: "#12ab34", stroke: "#ab1234", "stroke-width": "6", opacity: "1"}}}))
    expect(listener).toHaveBeenNthCalledWith(4, expect.objectContaining({detail: {paint: {fill: "#12ab34", stroke: "#ab1234", "stroke-width": "6", opacity: "0.5"}}}))
    expect(listener.mock.calls.every(([event]) => event.bubbles && event.composed)).toBe(true)
    expect(toolbox.graphic.parameters).toEqual({fill: "#ff0000", stroke: "#00ff00", "stroke-width": "12", opacity: "0.25"})

    const noFill = drawer.querySelector<HTMLButtonElement>('[aria-label="No fill"]')!
    noFill.click()
    await toolbox.updateComplete
    expect(toolbox.shapePaint.fill).toBe("none")
    expect(fill.value).toBe("#12ab34")
    noFill.click()
    await toolbox.updateComplete
    expect(toolbox.shapePaint.fill).toBe("#12ab34")
    expect(noFill.getAttribute("aria-pressed")).toBe("false")
  })

  it("offers connector conversion in the toolbox for an eligible selected shape", async () => {
    const toolbox = new DomEditorToolbox()
    toolbox.activeTool = "Edit"
    toolbox.graphic = {active: true, capture: true, selectionCount: 1, shape: "bezier", canConvertToConnector: true}
    const listener = vi.fn()
    toolbox.addEventListener("graphic-parameter-change", listener)
    document.body.append(toolbox)
    await toolbox.updateComplete
    const button = toolbox.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[layout="shape-paint"] ribbon-button[label="Convert to connector"]')!
    await button.updateComplete
    button.shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Convert to connector"]')!.click()
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({detail: {name: "convert-to-connector", value: "true"}}))

    toolbox.graphic = {active: true, capture: true, selectionCount: 1, shape: "connector", parameters: {routing: "curved"}}
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector('ribbon-button[label="Convert to connector"]')).toBeNull()
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[layout="shape-paint"]')).toHaveAttribute("label", "Curved connector")
  })

  it("shows the selected shape icon and name and routes edits to that shape", async () => {
    const toolbox = new DomEditorToolbox()
    toolbox.activeTool = "Edit"
    toolbox.graphic = {
      active: true, capture: false, selectionCount: 1, shape: "heart",
      parameters: {fill: "#ff0000", stroke: "#00ff00", "stroke-width": "3", opacity: "0.3"},
    }
    const presetListener = vi.fn()
    const editListener = vi.fn()
    toolbox.addEventListener("shape-paint-change", presetListener)
    toolbox.addEventListener("graphic-parameter-change", editListener)
    document.body.append(toolbox)
    await toolbox.updateComplete
    const drawer = toolbox.shadowRoot!.querySelector<RibbonDrawer>('ribbon-drawer[layout="shape-paint"]')!
    await drawer.updateComplete
    expect(drawer.label).toBe("Heart")
    expect(drawer.iconPath).toBe(graphicShapeOptions.find(option => option.type === "heart")!.path)
    expect(drawer.shadowRoot!.querySelector(".pane-icon path")).toHaveAttribute("d", drawer.iconPath)
    const fill = drawer.querySelector<HTMLInputElement>('[aria-label="Shape key fill color"]')!
    const stroke = drawer.querySelector<HTMLInputElement>('[aria-label="Shape key stroke color"]')!
    const width = drawer.querySelectorAll<StyleCombobox>("style-combobox")[0]
    const opacity = drawer.querySelectorAll<StyleCombobox>("style-combobox")[1]
    expect(fill).toHaveValue("#ff0000")
    expect(stroke).toHaveValue("#00ff00")
    expect(width.value).toBe("3")
    expect(width.label).toBe("Shape key stroke width")
    expect(opacity.value).toBe("0.3")
    expect(opacity.label).toBe("Shape key opacity")
    expect(fill.disabled).toBe(false)
    for(const [control, value, name, event] of [
      [fill, "#12ab34", "fill", "input"], [stroke, "#ab1234", "stroke", "input"],
      [width, "6", "stroke-width", "combobox-change"], [opacity, "0.5", "opacity", "combobox-change"],
    ] as const) {
      control.value = value
      control.dispatchEvent(event === "combobox-change"
        ? new CustomEvent(event, {detail: {value}, bubbles: true, composed: true})
        : new Event(event, {bubbles: true, composed: true}))
      expect(editListener).toHaveBeenLastCalledWith(expect.objectContaining({detail: {name, value}}))
    }
    expect(presetListener).not.toHaveBeenCalled()
    expect(toolbox.shapePaint.fill).toBe("#ffffff")
    const noFill = drawer.querySelector<HTMLButtonElement>('[aria-label="No fill"]')!
    noFill.click()
    expect(editListener).toHaveBeenLastCalledWith(expect.objectContaining({detail: {name: "fill", value: "none"}}))
    toolbox.graphic = {...toolbox.graphic, parameters: {...toolbox.graphic.parameters, fill: "none"}}
    await toolbox.updateComplete
    noFill.click()
    expect(editListener).toHaveBeenLastCalledWith(expect.objectContaining({detail: {name: "fill", value: "#ff0000"}}))
    toolbox.graphic = {active: true, capture: true, selectionCount: 0}
    await toolbox.updateComplete
    expect(drawer.label).toBe("Shape")
    expect(fill.value).toBe("#ffffff")
  })

  it("disables shape paint controls without capture and hides them outside graphic context", async () => {
    const toolbox = new DomEditorToolbox()
    toolbox.activeTool = "Edit"
    toolbox.graphic = {active: true, capture: false}
    document.body.append(toolbox)
    await toolbox.updateComplete

    const drawer = toolbox.shadowRoot!.querySelector<HTMLElement>('ribbon-drawer[layout="shape-paint"]')!
    expect([...drawer.querySelectorAll<HTMLInputElement | StyleCombobox | HTMLButtonElement>("input, style-combobox, button")]
      .every(control => control.disabled)).toBe(true)

    toolbox.graphic = null
    await toolbox.updateComplete
    expect(toolbox.shadowRoot!.querySelector('ribbon-drawer[layout="shape-paint"]')).toBeNull()
  })

  it("stacks inline controls within the narrow toolbox pane", () => {
    const styles = AppRibbon.styles.toString()
    expect(styles).toMatch(/\.graphic-shape-gallery\s*\{[^}]*grid-column:\s*1 \/ -1/)
    expect(RibbonDrawer.styles.toString()).toMatch(/:host\(\[pane\]\[layout="graphic"\]\) \.controls,[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/)

    expect(styles).toMatch(/ribbon-drawer\[pane\] \.graphic-geometry-controls\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/)
    expect(styles).toMatch(/ribbon-drawer\[pane\] \.graphic-text-controls \.graphic-label-parameter\s*\{[\s\S]*?grid-column:\s*1 \/ -1/)
    expect(styles).toMatch(/ribbon-drawer\[pane\] \.graphic-connector-controls > \.graphic-parameter:first-child\s*\{[\s\S]*?grid-column:\s*1 \/ -1/)
    expect(styles).toMatch(/ribbon-drawer\[pane\] \.graphic-arrange-controls\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\)/)
    expect(styles).toMatch(/ribbon-drawer\[pane\] \.graphic-layers-inline\s*\{[\s\S]*?border-inline-start:\s*0/)
  })

  it("does not show graphic editing drawers without a graphic selection", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    document.body.append(ribbon)
    await ribbon.updateComplete

    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Insert shapes"]')).toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Canvas"]')).toBeNull()
  })

  it("inserts an empty graphic from the main button and offers standalone shapes", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Start"
    const listener = vi.fn()
    ribbon.addEventListener("ribbon-button-click", listener)
    document.body.append(ribbon)
    await ribbon.updateComplete
    const graphic = ribbon.shadowRoot!.querySelector<RibbonButton>(
      'ribbon-drawer[label="Elements"] ribbon-button[label="Graphic"]',
    )!
    await graphic.updateComplete

    graphic.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()

    expect(listener.mock.calls[0][0].detail).toEqual({label: "element:svg", keepDrawerOpen: false})
    expect(graphic.submenu.filter(item => typeof item === "string" || item.action !== "import-graphic").map(item => typeof item === "string" ? item : item.action)).toEqual(
      graphicShapeSections.flatMap(section => section.rows.flat()).map(option => `insert-graphic-shape:${option.type}`),
    )
    expect(graphic.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!.groups).toHaveLength(0)
    graphic.shadowRoot!.querySelector<HTMLButtonElement>(".submenu-toggle")!.click()
    await graphic.updateComplete
    const menu = graphic.shadowRoot!.querySelector<RibbonMenu>("ribbon-menu")!
    await menu.updateComplete
    expect(menu).toHaveAttribute("gallery")
    const gallery = menu.shadowRoot!.querySelector(".shape-gallery")!
    expect(gallery.querySelectorAll('[role="separator"]')).toHaveLength(3)
    expect(gallery.querySelectorAll("h1, h2, h3, h4")).toHaveLength(0)
    expect(gallery.querySelectorAll('button[role="menuitem"]')).toHaveLength(graphicShapeOptions.length + 1)
    const importButton = gallery.querySelector('button[aria-label="Import graphic"]')!
    expect(importButton).toHaveClass("gallery-wide")
    expect(importButton.nextElementSibling).toHaveAttribute("aria-label", "Rectangle")
    expect(importButton.nextElementSibling).toHaveClass("gallery-row-start")
    expect(importButton.querySelector(".icon-tabler-upload")).not.toBeNull()
    expect([...gallery.querySelectorAll('button[role="menuitem"]')].slice(0, 9).map(button => button.getAttribute("aria-label"))).toEqual([
      "Text box", "Image", "Line", "Connector", "Narrow left arrow", "Narrow right arrow", "Narrow left-right arrow", "Curved connector", "Import graphic",
    ])
    const shapeButtons = [...gallery.querySelectorAll('button[role="menuitem"]')].filter(button => button !== importButton)
    const ordered = graphicShapeSections.flatMap(section => section.rows.flat())
    shapeButtons.forEach((button, i) => {
      expect(button.querySelector(".shape-preview path")).toHaveAttribute("d", ordered[i].path)
      expect(button.querySelector(".shape-preview path")).toHaveAttribute("fill", ordered[i].pathFill ?? "none")
    })
    expect(gallery.querySelector('button[aria-label="Arc"]')).toBeNull()

    const keyboard = new ShapeKeyboard()
    document.body.append(keyboard)
    await keyboard.updateComplete
    const sections: string[][][] = [[]]
    for(const child of gallery.children) {
      if(child === importButton) continue
      if(child.getAttribute("role") === "separator") { sections.push([]); continue }
      const rows = sections.at(-1)!
      if(child.classList.contains("gallery-row-start")) rows.push([])
      rows.at(-1)!.push(child.getAttribute("aria-label")!)
    }
    expect(sections.map(rows => rows.map(row => row.length))).toEqual([
      [8, 11, 11, 11], [11, 9, 9, 11], [10, 7, 10], [11, 11, 5],
    ])
    for(const [index, section] of graphicShapeSections.entries()) {
      keyboard.shadowRoot!.querySelector<HTMLButtonElement>(`.tabs [aria-label="${section.label}"]`)!.click()
      await keyboard.updateComplete
      expect(sections[index]).toEqual([...keyboard.shadowRoot!.querySelectorAll(".key-row")]
        .map(row => [...row.querySelectorAll("button")].map(button => button.getAttribute("aria-label")))
        .filter(row => row.length))
    }
    shapeButtons.find(button => button.getAttribute("aria-label") === "3-point star")!.dispatchEvent(new MouseEvent("click", {bubbles: true}))
    expect(listener.mock.calls.at(-1)![0].detail).toEqual({label: "insert-graphic-shape:star-3"})
  })

  it("opens the shape keyboard only for a captured drawing area", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {active: true, capture: false}
    document.body.append(ribbon)
    await ribbon.updateComplete
    const key = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Insert shapes"] ribbon-button[action="show-shape-keyboard"]')!
    expect(key.disabled).toBe(true)
    expect(ribbon.shadowRoot!.querySelector('[action^="add-graphic-shape:"]')).toBeNull()
    ribbon.graphic = {active: true, capture: true}
    await ribbon.updateComplete
    expect(key.disabled).toBe(false)
  })

  it("maps multi-selection commands into a compact Arrange drawer", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {
      active: true,
      capture: true,
      selectionCount: 2,
      parameters: {fill: "#60a5fa", stroke: "#1d4ed8", "stroke-width": "8", opacity: "1"},
      options: {grid: true, snap: true, guides: true},
    }
    document.body.append(ribbon)
    await ribbon.updateComplete

    const align = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Arrange"] ribbon-button[label="Align left"]')!
    const distribute = ribbon.shadowRoot!.querySelector<RibbonButton>(
      'ribbon-drawer[label="Arrange"] ribbon-button[label="Distribute horizontally"]',
    )!
    const order = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Arrange"] ribbon-button[label="Bring forward"]')!
    const fill = ribbon.shadowRoot!.querySelector<HTMLInputElement>(
      'ribbon-drawer[label="Style"] input[aria-label="Graphic: Fill color"]',
    )!
    const width = ribbon.shadowRoot!.querySelector<HTMLInputElement>(
      'ribbon-drawer[label="Style"] input[aria-label="Graphic: Width"]',
    )!

    expect(align.disabled).toBe(false)
    expect(align.submenu).toHaveLength(0)
    expect(distribute.disabled).toBe(true)
    expect(order.disabled).toBe(false)
    expect(fill.disabled).toBe(false)
    expect(width.disabled).toBe(true)
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Insert shapes"] ribbon-button[label="Fill"]')).toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Style"] ribbon-button[label="Geometry"]')).toBeNull()

    ribbon.graphic = {...ribbon.graphic, selectionCount: 3}
    await ribbon.updateComplete
    expect(ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-button[label="Distribute horizontally"]')!.disabled).toBe(false)
  })

  it("reflects selected shape parameters and dispatches edits", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {
      active: true,
      capture: true,
      shape: "rectangle",
      parameters: {
        x: "400", y: "250", width: "800", height: "400", rotation: "0",
        fill: "#60a5fa", stroke: "#1d4ed8", "stroke-width": "12", opacity: "1",
        "corner-radius": "0",
      },
    }
    const listener = vi.fn()
    ribbon.addEventListener("graphic-parameter-change", listener)
    document.body.append(ribbon)
    await ribbon.updateComplete
    const geometry = ribbon.shadowRoot!.querySelector<HTMLElement>('ribbon-drawer[label="Style"] .graphic-geometry-controls')!
    const width = geometry.querySelector<HTMLInputElement>('input[aria-label="Graphic: Width"]')!
    expect(width.value).toBe("800")
    expect(geometry.querySelector('input[aria-label="Graphic: Corner radius"]')).not.toBeNull()
    expect(geometry.querySelector('input[aria-label="Graphic: Fill color"]')).toHaveValue("#60a5fa")
    expect(geometry.querySelector('input[aria-label="Graphic: Stroke color"]')).toHaveValue("#1d4ed8")

    width.value = "960"
    width.dispatchEvent(new Event("change", {bubbles: true, composed: true}))

    expect(listener).toHaveBeenCalledWith(expect.objectContaining({detail: {name: "width", value: "960"}}))
  })

  it("edits text color and font size in the Style drawer without a label input", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {
      active: true,
      capture: true,
      selectionCount: 1,
      shape: "rectangle",
      parameters: {label: "Roadmap", "text-color": "#1d4ed8", "font-size": "52"},
    }
    const listener = vi.fn()
    ribbon.addEventListener("graphic-parameter-change", listener)
    document.body.append(ribbon)
    await ribbon.updateComplete

    const label = ribbon.shadowRoot!.querySelector<HTMLElement>('ribbon-drawer[label="Style"] .graphic-geometry-controls')!
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Text"]')).toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Geometry"]')).toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Style"]')).toHaveAttribute("icon", "Theme")
    expect(label.querySelector('textarea[aria-label="Graphic: Label"]')).toBeNull()
    const color = label.querySelector<HTMLInputElement>('input[aria-label="Graphic: Text color"]')!
    const size = label.querySelector<HTMLInputElement>('input[aria-label="Graphic: Font size"]')!
    expect(color.closest("label")?.querySelector("span")?.textContent).toBe("Text color")
    expect(color.value).toBe("#1d4ed8")
    expect(size.value).toBe("52")

    color.value = "#ff0000"
    color.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
    size.value = "64"
    size.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
    expect(listener).toHaveBeenNthCalledWith(1, expect.objectContaining({detail: {name: "text-color", value: "#ff0000"}}))
    expect(listener).toHaveBeenNthCalledWith(2, expect.objectContaining({detail: {name: "font-size", value: "64"}}))
  })

  it("shows shape-specific geometry controls for stars and arrows", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {
      active: true,
      capture: true,
      selectionCount: 1,
      shape: "star",
      parameters: {"inner-radius": "45"},
    }
    document.body.append(ribbon)
    await ribbon.updateComplete
    let geometry = ribbon.shadowRoot!.querySelector<HTMLElement>('ribbon-drawer[label="Style"] .graphic-geometry-controls')!
    expect(geometry.querySelector('input[aria-label="Graphic: Inner radius"]')).toHaveValue(45)
    expect(geometry.querySelector('input[aria-label="Graphic: Inner radius"]')).toHaveAttribute("min", "0")

    ribbon.graphic = {
      active: true,
      capture: true,
      selectionCount: 1,
      shape: "arrow",
      parameters: {"head-size": "36", "tail-width": "42"},
    }
    await ribbon.updateComplete
    geometry = ribbon.shadowRoot!.querySelector<HTMLElement>('ribbon-drawer[label="Style"] .graphic-geometry-controls')!
    expect(geometry.querySelector('input[aria-label="Graphic: Head size"]')).toHaveValue(36)
    expect(geometry.querySelector('input[aria-label="Graphic: Tail width"]')).toHaveValue(42)
  })

  it("exposes preset adjustments with their actual labels and ranges", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {active: true, capture: true, selectionCount: 1, shape: "left-up-arrow", parameters: {"adjust-shaft": "10"}}
    document.body.append(ribbon)
    await ribbon.updateComplete
    const field = ribbon.shadowRoot!.querySelector<HTMLInputElement>('input[aria-label="Graphic: Shaft thickness"]')!
    expect(field).toHaveValue(10)
    expect(field.min).toBe("0")
    expect(field.max).toBe("50")
  })

  it.each([
    ["summing-junction", false], ["or", false], ["flowchart-connector", true],
  ] as const)("renders the expected curvature control for %s", async (shape, hasCurvature) => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {active: true, capture: true, selectionCount: 1, shape, parameters: {"adjust-curvature": "28"}}
    document.body.append(ribbon)
    await ribbon.updateComplete

    const geometry = ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Style"] .graphic-geometry-controls')!
    expect(geometry.querySelector('input[aria-label="Graphic: Width"]')).toBeTruthy()
    const field = geometry.querySelector('input[aria-label="Graphic: Curvature"]')
    if(hasCurvature) expect(field).toHaveValue(28)
    else expect(field).toBeNull()
  })

  it.each([
    ["rectangular-callout", "adjust-roundness", "Corner roundness"],
    ["rounded-rectangular-callout", "adjust-roundness", "Corner roundness"],
    ["oval-callout", "adjust-roundness", "Bubble roundness"],
    ["cloud-callout", "adjust-frizziness", "Cloud frizziness"],
    ["line-callout-1", "adjust-roundness", "Corner roundness"],
    ["line-callout-2", "adjust-roundness", "Corner roundness"],
  ] as const)("exposes callout geometry controls for %s", async (shape, finalName, finalLabel) => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {
      active: true,
      capture: true,
      selectionCount: 1,
      shape,
      parameters: {
        "adjust-end-x": "33", "adjust-end-y": "44", [finalName]: "55",
      },
    }
    const listener = vi.fn()
    ribbon.addEventListener("graphic-parameter-change", listener)
    document.body.append(ribbon)
    await ribbon.updateComplete

    const geometry = ribbon.shadowRoot!.querySelector<HTMLElement>('ribbon-drawer[label="Style"] .graphic-geometry-controls')!
    const fields = [
      ["adjust-end-x", "Connector end X", "33"],
      ["adjust-end-y", "Connector end Y", "44"],
      [finalName, finalLabel, "55"],
    ] as const
    for(const [name, label, initialValue] of fields) {
      const input = geometry.querySelector<HTMLInputElement>(`input[aria-label="Graphic: ${label}"]`)
      expect(input).not.toBeNull()
      expect(input).toHaveValue(Number(initialValue))
      input!.value = "66"
      input!.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
      expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({detail: {name, value: "66"}}))
    }
    expect(geometry.querySelectorAll(fields.map(([, label]) => `input[aria-label="Graphic: ${label}"]`).join(","))).toHaveLength(3)
    expect(geometry.querySelector('input[aria-label="Graphic: Connector start X"]')).toBeNull()
    expect(geometry.querySelector('input[aria-label="Graphic: Connector start Y"]')).toBeNull()
  })

  it("maps connector routing and arrowheads into a contextual drawer", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {
      active: true,
      capture: true,
      selectionCount: 1,
      shape: "connector",
      parameters: {
        routing: "orthogonal",
        "start-arrow": "false",
        "end-arrow": "true",
      },
    }
    const listener = vi.fn()
    ribbon.addEventListener("graphic-parameter-change", listener)
    document.body.append(ribbon)
    await ribbon.updateComplete
    const routing = ribbon.shadowRoot!.querySelector<HTMLElement>(
      'ribbon-drawer[label="Style"] .graphic-connector-controls',
    )!
    const select = routing.querySelector<HTMLSelectElement>('select[aria-label="Graphic: Connector routing"]')!
    const startArrow = routing.querySelector<HTMLInputElement>('input[aria-label="Graphic: Start arrow"]')!
    const endArrow = routing.querySelector<HTMLInputElement>('input[aria-label="Graphic: End arrow"]')!
    expect(select.disabled).toBe(false)
    expect(select.value).toBe("orthogonal")
    expect(startArrow.checked).toBe(false)
    expect(endArrow.checked).toBe(true)

    select.value = "straight"
    select.dispatchEvent(new Event("change", {bubbles: true, composed: true}))
    startArrow.checked = true
    startArrow.dispatchEvent(new Event("change", {bubbles: true, composed: true}))

    expect(listener).toHaveBeenNthCalledWith(1, expect.objectContaining({detail: {name: "routing", value: "straight"}}))
    expect(listener).toHaveBeenNthCalledWith(2, expect.objectContaining({detail: {name: "start-arrow", value: "true"}}))
  })

  it("edits connector endings in four mirrored toolbox segments", async () => {
    const toolbox = new DomEditorToolbox()
    toolbox.activeTool = "Edit"
    toolbox.graphic = {
      active: true, capture: true, selectionCount: 1, shape: "connector",
      parameters: {routing: "curved", "start-ending": "triangle", "end-ending": "triangle", "start-ending-size": "36", "end-ending-size": "19.75"},
    }
    const listener = vi.fn()
    toolbox.addEventListener("graphic-parameter-change", listener)
    document.body.append(toolbox)
    await toolbox.updateComplete

    const drawer = toolbox.shadowRoot!.querySelector('ribbon-drawer[label="Curved connector"]')!
    const endings = drawer.querySelector('[role="group"][aria-label="Endings"]')!
    expect(endings.textContent).toContain("Endings")
    expect([...endings.querySelectorAll("select, style-combobox")].map(field => field.getAttribute("aria-label") ?? (field as StyleCombobox).label)).toEqual([
      "Graphic: Start ending", "Graphic: Start ending size", "Graphic: End ending size", "Graphic: End ending",
    ])
    const startEnding = endings.querySelector<HTMLSelectElement>('select[aria-label="Graphic: Start ending"]')!
    const endEnding = endings.querySelector<HTMLSelectElement>('select[aria-label="Graphic: End ending"]')!
    expect(startEnding.selectedOptions[0].textContent).toContain("◀")
    expect(endEnding.selectedOptions[0].textContent).toContain("▶")
    expect([...startEnding.options].filter(option => !option.hidden).map(option => option.getAttribute("aria-label"))).toEqual([
      "No ending", "Filled arrow", "Open arrow", "Diamond", "Circle", "Bar",
    ])
    const [start, end] = endings.querySelectorAll<StyleCombobox>("style-combobox")
    expect(start.value).toBe("36")
    expect(end.value).toBe("19.75")
    expect(end.unit).toBe("px")
    expect(end.options.map(({label, value}) => [label, value])).toEqual([
      ["Tiny", "6"], ["Small", "12"], ["Medium", "18"], ["Large", "27"], ["Huge", "36"],
    ])

    await start.updateComplete
    const startInput = start.shadowRoot!.querySelector("input")!
    startInput.focus()
    startInput.value = "24"
    startInput.dispatchEvent(new InputEvent("input", {bubbles: true}))
    startInput.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}))
    expect(start.shadowRoot!.activeElement).toBe(startInput)
    end.dispatchEvent(new CustomEvent("combobox-change", {detail: {value: "18.5"}}))
    expect(listener).toHaveBeenNthCalledWith(1, expect.objectContaining({detail: {name: "start-ending-size", value: "24"}}))
    expect(listener).toHaveBeenNthCalledWith(2, expect.objectContaining({detail: {name: "end-ending-size", value: "18.5"}}))
    endEnding.value = "diamond"
    endEnding.dispatchEvent(new Event("change", {bubbles: true}))
    expect(listener).toHaveBeenNthCalledWith(3, expect.objectContaining({detail: {name: "end-ending", value: "diamond"}}))

    toolbox.graphic = {...toolbox.graphic, capture: false}
    await toolbox.updateComplete
    expect(startEnding.disabled).toBe(false)
    expect(endEnding.disabled).toBe(false)
    expect(start.disabled).toBe(false)
    expect(end.disabled).toBe(false)

    toolbox.graphic = {...toolbox.graphic, capture: true, parameters: {"start-ending": "none", "end-ending": "current"}}
    await toolbox.updateComplete
    expect(startEnding.value).toBe("none")
    expect(endEnding.value).toBe("current")
    expect(start.disabled).toBe(false)
    expect(end.disabled).toBe(true)
    start.dispatchEvent(new CustomEvent("combobox-change", {detail: {value: "16"}}))
    expect(listener).toHaveBeenLastCalledWith(expect.objectContaining({detail: {name: "start-ending-size", value: "16"}}))
  })

  it("reflects canvas options as contextual toggle buttons", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {
      active: true,
      capture: true,
      options: {grid: true, snap: false, guides: true},
    }
    const listener = vi.fn()
    ribbon.addEventListener("ribbon-button-click", listener)
    document.body.append(ribbon)
    await ribbon.updateComplete
    const grid = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Canvas"] ribbon-button[label="Grid"]')!
    const snap = ribbon.shadowRoot!.querySelector<RibbonButton>('ribbon-drawer[label="Canvas"] ribbon-button[label="Snap"]')!
    expect(grid.toggle).toBe(true)
    expect(grid.active).toBe(true)
    expect(snap.active).toBe(false)

    await grid.updateComplete
    grid.shadowRoot!.querySelector<HTMLButtonElement>(".main-button")!.click()
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({detail: {label: "toggle-graphic-option:grid", keepDrawerOpen: false}}))
  })

  it("projects live layers inline in Arrange and viewport controls in Canvas", async () => {
    const ribbon = new AppRibbon()
    ribbon.activeMenu = "Edit"
    ribbon.graphic = {
      active: true,
      capture: true,
      selectionCount: 1,
      shape: "ellipse",
      layers: [
        {index: 0, label: "Background", type: "rectangle", selected: false, primary: false, visible: true, locked: false},
        {index: 1, label: "Milestone", type: "ellipse", selected: true, primary: true, visible: true, locked: false},
      ],
      viewport: {zoom: 150},
    }
    const layerListener = vi.fn()
    const viewportListener = vi.fn()
    ribbon.addEventListener("graphic-layer-action", layerListener)
    ribbon.addEventListener("graphic-viewport-action", viewportListener)
    document.body.append(ribbon)
    await ribbon.updateComplete

    const layers = ribbon.shadowRoot!.querySelector<HTMLElement>(
      'ribbon-drawer[label="Arrange"] .graphic-layers-inline',
    )!
    const milestone = layers.querySelector<HTMLElement>('[data-layer-index="1"]')!
    expect(milestone.dataset.selected).toBe("true")
    milestone.querySelector<HTMLButtonElement>('[aria-label="Hide Milestone"]')!.click()
    milestone.querySelector<HTMLButtonElement>('[aria-label="Lock Milestone"]')!.click()
    layers.querySelector<HTMLButtonElement>('[aria-label="Back layer"]')!.click()

    expect(layerListener).toHaveBeenNthCalledWith(1, expect.objectContaining({
      detail: {operation: "toggle-visibility", index: 1},
    }))
    expect(layerListener).toHaveBeenNthCalledWith(2, expect.objectContaining({
      detail: {operation: "toggle-lock", index: 1},
    }))
    expect(layerListener).toHaveBeenNthCalledWith(3, expect.objectContaining({
      detail: {operation: "send-back", index: 1},
    }))

    const zoom = ribbon.shadowRoot!.querySelector<RibbonButton>(
      'ribbon-drawer[label="Canvas"] ribbon-button[label="150%"]',
    )!
    await zoom.updateComplete
    expect(zoom.shadowRoot!.querySelector("output")).toHaveTextContent("150%")
    zoom.shadowRoot!.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click()
    const range = zoom.shadowRoot!.querySelector<HTMLInputElement>('[aria-label="Graphic zoom percentage"]')!
    range.value = "200"
    range.dispatchEvent(new Event("change", {bubbles: true, composed: true}))

    expect(viewportListener).toHaveBeenNthCalledWith(1, expect.objectContaining({detail: {operation: "zoom-in"}}))
    expect(viewportListener).toHaveBeenNthCalledWith(2, expect.objectContaining({
      detail: {operation: "set-zoom", zoom: 200},
    }))
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="View"]')).toBeNull()
    expect(ribbon.shadowRoot!.querySelector('ribbon-drawer[label="Layers"]')).toBeNull()
  })
})
