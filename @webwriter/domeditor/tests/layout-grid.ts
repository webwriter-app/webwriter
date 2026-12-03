import type {DOMEditor} from "../src/domeditor"

const assert = (condition: unknown, message: string) => { if(!condition) throw new Error(message) }

/** Exercise rendered grid coordinates and alignment through both layout cameras. */
export async function checkLayoutGrid(host?: DOMEditor) {
  for(const mode of ["canvas", "slides"] as const) {
    const frame = document.createElement("iframe")
    frame.style.cssText = "width:900px;height:700px;border:0;display:block"
    frame.srcdoc = '<!doctype html><body><p>Move me</p><test-widget>Align here</test-widget><script class="◆editor-only" type="module" src="/tests/native-browser-frame.ts"></script></body>'
    if(host) host.addAppendix(frame)
    else document.body.append(frame)
    const view = frame.contentWindow as Window & typeof globalThis & {editor?: DOMEditor}
    const settle = async () => { for(let i = 0; i < 3; i++) await new Promise<void>(resolve => view.requestAnimationFrame(() => resolve())) }
    try {
      for(let i = 0; !view.editor && i < 500; i++) await new Promise(resolve => setTimeout(resolve, 20))
      assert(view.editor, `grid fixture did not initialize${view.editorError ? `: ${view.editorError}` : ""}`)
      const editor = view.editor!, doc = frame.contentDocument!
      assert(editor.setDocumentLayout(mode, "document"), `${mode} conversion failed`)
      await settle()
      const target = doc.querySelector("p")!, peer = doc.querySelector<HTMLElement>("test-widget")!
      target.style.cssText = "position:absolute;left:73px;top:117px;width:160px;height:80px;margin:0;background:#dbeafe;border-radius:8px;padding:16px;box-sizing:border-box;z-index:1"
      peer.style.cssText = "position:absolute;left:420px;top:300px;width:160px;height:80px;margin:0;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:16px;box-sizing:border-box;z-index:5"
      if(mode === "canvas") {
        editor.features.canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "fit-content"})
        editor.features.canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "actual-size"})
      }
      else editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "fit-content"})
      await settle()
      editor.features.selection.selectElement(target)
      const feature = editor.features.transformation
      for(const operation of ["initial", "zoom-in"] as const) {
        if(operation === "zoom-in") {
          if(mode === "canvas") editor.features.canvas.actions.navigateCanvas({type: "navigateCanvas", operation})
          else editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation})
          await settle()
        }
        Object.assign(target.style, {left: "73px", top: "117px"})
        const zoom = mode === "canvas" ? editor.features.canvas.zoom : editor.features.slides.zoom
        const start = target.getBoundingClientRect()
        feature.handleMoveStart(new view.MouseEvent("mousedown", {button: 0, clientX: start.left, clientY: start.top}))
        feature.handleMoveDrag(new view.MouseEvent("mousemove", {clientX: start.left + 34 * zoom, clientY: start.top + 38 * zoom}))
        assert(Math.abs(parseFloat(target.style.left) - 100) < .05 && Math.abs(parseFloat(target.style.top) - 160) < .05, `${mode} did not land on the grid at zoom ${zoom}: ${target.style.left}/${target.style.top}`)
        assert(Boolean(editor.appendix.querySelector('[part="transform-grid"]')) === (mode === "slides"), "slide grid missing")
        if(mode === "canvas") {
          const background = editor.appendix.querySelector<HTMLCanvasElement>('canvas[part="canvas-background"]')!
          const context = background.getContext("2d")!
          const period = 20 * zoom
          const origin = editor.features.canvas.clientPoint(0, 0)
          const dot = (coordinate: number, index: number, pixelsPerCSSPixel: number) =>
            Math.round(((index - Math.floor(-coordinate / 20) - coordinate / 20) * period) * pixelsPerCSSPixel)
          for(const [column, row] of [[2, 2], [15, 7]]) {
            const x = dot(origin.x, column, background.width / view.innerWidth)
            const y = dot(origin.y, row, background.height / view.innerHeight)
            const data = context.getImageData(x - 1, y - 1, 3, 3).data
            assert(data.some((value, index) => index % 4 === 3 && value >= 128),
              "canvas dots do not share the snapping origin")
          }
        }
        feature.handleMoveEnd()
        const current = target.getBoundingClientRect(), other = peer.getBoundingClientRect()
        feature.handleMoveStart(new view.MouseEvent("mousedown", {button: 0, clientX: current.left, clientY: current.top}))
        feature.handleMoveDrag(new view.MouseEvent("mousemove", {clientX: other.left - current.width - 3, clientY: other.top + 4}))
        const aligned = target.getBoundingClientRect()
        assert(Math.abs(aligned.right - other.left) < .05 && Math.abs(aligned.top - other.top) < .05, `${mode} edge alignment failed at ${zoom}: right ${aligned.right}/${other.left}, top ${aligned.top}/${other.top}`)
        assert(editor.appendix.querySelectorAll('[part~="transform-guide-object"]').length === 2, "alignment lines missing")
        assert(!editor.toHTML(true).match(/transform-grid|transform-guide|◆/), "grid leaked into serialized HTML")
        feature.handleMoveEnd()
        assert(target.style.zIndex === "1" && peer.style.zIndex === "5", `${mode} drag changed the stacking order`)
        assert(!editor.appendix.querySelector('[part="transform-movement-overlay"]'), "grid/guide cleanup failed")
      }
      editor.features.layout.placeElement(target, "front")
      const front = target.style.zIndex
      assert(Number(front) > 5, `${mode} explicit bring-to-front failed`)
      editor.features.layout.placeElement(target, "back")
      const back = target.style.zIndex
      assert(Number(back) < 5, `${mode} explicit send-to-back failed`)
      const rect = target.getBoundingClientRect()
      feature.handleMoveStart(new view.MouseEvent("mousedown", {button: 0, clientX: rect.left, clientY: rect.top}))
      feature.handleMoveDrag(new view.MouseEvent("mousemove", {clientX: rect.left + 40, clientY: rect.top + 20}))
      feature.handleMoveEnd()
      assert(target.style.zIndex === back, `${mode} moving a background item brought it forward`)
      editor.features.manipulation.actions.insert({type: "insert", html: '<article style="background:#dcfce7;padding:16px">New front item</article>'})
      const added = (mode === "canvas" ? doc.body : target.parentElement!).querySelector<HTMLElement>(":scope > article")!
      assert(added && Number(view.getComputedStyle(added).zIndex) > 5, `${mode} new item did not start in front`)
      assert(target.style.zIndex === back && peer.style.zIndex === "5", `${mode} insertion changed existing layers`)
    }
    finally {
      view.editor?.destroy(); frame.remove()
    }
  }
}

/** Exercise the shared Canvas camera, painted grid, and live credit together. */
export async function checkCanvasCamera(host?: DOMEditor) {
  const frame = document.createElement("iframe")
  frame.style.cssText = "width:960px;height:680px;max-width:none;border:0"
  frame.srcdoc = `<!doctype html><body class="ww-canvas">
    <p style="position:absolute;left:40px;top:56px;margin:0;font:16px/1.2 Arial,sans-serif">Hello World!</p>
    <img alt="" data-ww-attribution-name="Author" style="position:absolute;left:204px;top:165px;width:220px;height:114px"
      src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 2 1'%3E%3Cpath fill='steelblue' d='M0 0h2v1H0z'/%3E%3C/svg%3E">
    <script type="module" src="/tests/native-browser-frame.ts?proofreading-disabled"></script>`
  if(host) host.addAppendix(frame)
  else document.body.append(frame)
  try {
    const view = frame.contentWindow! as Window & typeof globalThis
    for(let attempt = 0; !view.editor && !view.editorError && attempt < 100; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    const nextFrame = () => new Promise<void>(resolve => view.requestAnimationFrame(() => resolve()))
    const layoutFrame = async () => { await nextFrame(); await nextFrame() }
    const doc = frame.contentDocument!
    const editor = view.editor
    assert(editor?.features.canvas.active, `Canvas did not initialize: ${view.editorError}`)
    const appendix = editor!.appendix, slot = appendix.querySelector("slot:not([name])")!
    const grid = appendix.querySelector<HTMLCanvasElement>("canvas[part=canvas-background]")!
    const image = doc.querySelector("img")!, paragraph = doc.querySelector("p")!
    const wheelZoom = (ratio: number, x: number, y: number) => {
      const event = new view.WheelEvent("wheel", {
        bubbles: true, composed: true, cancelable: true, deltaY: -Math.log(ratio) * 500, ctrlKey: true, clientX: x, clientY: y,
      })
      doc.body.dispatchEvent(event)
      assert(event.defaultPrevented, "canvas did not handle wheel zoom")
    }
    await layoutFrame()
    const textWidth = paragraph.getBoundingClientRect().width
    wheelZoom(4, 32, 32)
    await layoutFrame()
    assert(Math.abs(parseFloat(view.getComputedStyle(slot).zoom) - 4) < .001, "canvas did not use layout zoom")
    assert(Math.abs(paragraph.getBoundingClientRect().width / textWidth - 4) < .02, "text did not scale 4×")
    const range = doc.createRange()
    range.selectNodeContents(paragraph)
    range.collapse(true)
    doc.getSelection()!.removeAllRanges()
    doc.getSelection()!.addRange(range)
    editor!.features.selection.processSelection(false, {scrollIntoView: false})
    const overlay = editor!.features.transformation.overlay
    assert(Math.abs(parseFloat(view.getComputedStyle(overlay).zoom) - 4) < .001,
      "canvas selection controls did not use layout zoom")
    const textBox = paragraph.getBoundingClientRect(), controls = overlay.getBoundingClientRect()
    assert(Math.abs(controls.left - textBox.left) < 1 && Math.abs(controls.top - textBox.top) < 1,
      "canvas selection controls were displaced by layout zoom")
    doc.getSelection()!.removeAllRanges()
    const zoom = 2.013
    wheelZoom(zoom / editor!.features.canvas.zoom, 32, 32)
    await layoutFrame()
    const {left, top} = slot.getBoundingClientRect(), spacing = 20 * zoom
    const context = grid.getContext("2d")!
    const gridX = grid.width / view.innerWidth, gridY = grid.height / view.innerHeight
    const x = left - Math.floor(left / spacing) * spacing
    const y = top - Math.floor(top / spacing) * spacing + spacing * 2
    for(let column = 2; column <= 20; column++) {
      const center = (x + spacing * column) * gridX
      const {data} = context.getImageData(Math.round(center) - 1, Math.round(y * gridY) - 1, 3, 3)
      assert(data.some((value, index) => index % 4 === 3 && value >= 128), `grid dot ${column} drifted`)
    }

    const label = appendix.querySelector<HTMLElement>(".attribution-note")!
    assert(label.textContent!.includes("Author"), "image credit is missing")
    doc.body.dispatchEvent(new view.PointerEvent("pointerdown", {
      button: 1, pointerId: 31, clientX: 270, clientY: 210, bubbles: true, cancelable: true,
    }))
    const initial = image.getBoundingClientRect()
    for(const [clientX, clientY] of [[380, 230], [210, 170], [120, 300]]) {
      doc.dispatchEvent(new view.PointerEvent("pointermove", {
        buttons: 4, pointerId: 31, clientX, clientY, bubbles: true, cancelable: true,
      }))
      await nextFrame()
      const target = image.getBoundingClientRect(), credit = label.getBoundingClientRect()
      assert(Math.abs(target.left - initial.left - (clientX - 270)) < .1, "pan moved the image by the wrong amount")
      assert(Math.abs(credit.left - target.right) < 1 && Math.abs(credit.bottom - target.bottom) < 1,
        "credit lagged behind its image during pan")
    }
    doc.dispatchEvent(new view.PointerEvent("pointerup", {button: 1, pointerId: 31, bubbles: true}))
    assert(!editor!.toHTML(true).includes('part="canvas-background"'), "runtime grid leaked into authored HTML")
  }
  finally { frame.contentWindow?.editor?.destroy(); frame.remove() }
}
