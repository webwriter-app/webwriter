import {hasPresentationState} from "../src/presentation-state.js"
import type {DOMEditor} from "../src/domeditor"
import type {RibbonDropPosition} from "../src/editor-bridge"
import {replayHostDrag} from "../src/editor-bridge"
import {defaultDocumentTheme} from "../src/document-themes"
import {elementDragType, ribbonInsertionDragType} from "../src/insertion"

type HostEditor = Pick<DOMEditor, "addAppendix">
type Assert = (condition: unknown, message: string) => void

export async function checkRotatedRibbonImageDrop(nativeRootEditor: HostEditor, assert: Assert, layoutFrame: () => Promise<void>) {
  const frame = document.createElement("iframe")
  frame.style.cssText = "width:900px;height:680px;max-width:none;border:0"
  frame.srcdoc = `<!doctype html><style>${defaultDocumentTheme.source}</style><body class="ww-canvas">
    <details open style="left:265px;top:230px;width:280px;padding:12px;rotate:-35deg">
    <summary>Heading</summary>
    <p style="position:relative;margin:0 0 24px">Before<span style="position:absolute;pointer-events:none;left:40px;bottom:-12px"></span></p>
    <!-- keep --><p style="margin:0">After</p>
    </details><script class="◆editor-only" type="module" src="/tests/native-browser-frame.ts?proofreading-disabled"></script></body>`
  const loaded = new Promise<void>(resolve => frame.addEventListener("load", () => resolve(), {once: true}))
  nativeRootEditor.addAppendix(frame)
  try {
    await loaded
    const view = frame.contentWindow as Window & typeof globalThis
    const editor = view.editor!, doc = view.document
    assert(editor?.features.canvas.active, `Canvas rotation fixture did not initialize: ${view.editorError}`)
    const details = doc.querySelector("details")!, [before, after] = details.querySelectorAll("p")
    const probe = before.querySelector("span")!
    const transfer = {[ribbonInsertionDragType]: "element:picture", [`${elementDragType}-picture`]: ""}
    const drag = (event: "dragover" | "drop", x: number, y: number) => replayHostDrag({event, x, y, data: transfer}, doc)
    const matrix = (element: Element) => new view.DOMMatrix(view.getComputedStyle(element).transform.replace(/^none$/, ""))
    const preview = (part = "drop-range-gap") => editor.appendix.querySelector<HTMLElement>(`[part~="${part}"]`)
    const near = (a: number, b: number, message: string) => assert(Math.abs(a - b) < 1.5, `${message}: ${a} vs ${b}`)

    await layoutFrame()
    const text = doc.createRange()
    text.setStart(before.firstChild!, 3)
    text.collapse(true)
    const textRect = text.getBoundingClientRect()
    drag("dragover", textRect.left + textRect.width / 2, textRect.top + textRect.height / 2)
    const textMarker = preview("drop-range-caret")
    assert(textMarker && Math.abs(matrix(textMarker).b) > .3, "the text insertion preview did not rotate")
    const gap = probe.getBoundingClientRect()
    assert(doc.elementFromPoint(gap.x, gap.y) === details, "fixture did not hit the authored gap")
    assert(drag("dragover", gap.x, gap.y), "rotated gap rejected the image")
    const marker = preview()!
    assert(marker && Math.abs(matrix(marker).b) > .3, `the image drop preview did not rotate: ${Array.from(editor.appendix.querySelectorAll<HTMLElement>('[part*="drop-"]'), overlay => overlay.outerHTML).join(" ")}`)
    const position = matrix(marker)
    const localX = parseFloat(marker.style.left) + position.e + position.a * 40 + position.c * 12
    const localY = parseFloat(marker.style.top) + position.f + position.b * 40 + position.d * 12
    near(localX, gap.x, "preview misses the gap horizontally")
    near(localY, gap.y, "preview misses the gap vertically")

    const bounds = details.getBoundingClientRect()
    const outside = {x: bounds.left + 2, y: bounds.top + 2}
    assert(!details.contains(doc.elementFromPoint(outside.x, outside.y)), "fixture corner must lie outside the painted disclosure")
    drag("dragover", outside.x, outside.y)
    assert(!preview(), "the empty corner of the disclosure's viewport rectangle activated the nested preview")
    drag("drop", outside.x, outside.y)
    assert(doc.body.querySelector(":scope > picture"), "the empty corner did not create an independent Canvas item")
    doc.body.querySelector(":scope > picture")!.remove()

    drag("dragover", gap.x, gap.y)
    assert(drag("drop", gap.x, gap.y), "drop was not accepted")
    await layoutFrame()
    const image = details.querySelector("picture")!
    assert(image && before.nextElementSibling === image && image.nextElementSibling === after,
      `drop did not insert between the paragraphs: ${details.innerHTML}`)
    assert(!preview() && !hasPresentationState(doc.body, "drop-selection-active"), "drop preview was retained")
    const imageBox = image.getBoundingClientRect()
    const center = {x: imageBox.left + imageBox.width / 2, y: imageBox.top + imageBox.height / 2}
    const deselect = doc.createRange()
    deselect.setStart(before, 0)
    deselect.collapse(true)
    editor.features.selection.selectDropRange(deselect, {scrollIntoView: false})
    const pointer = {button: 0, pointerId: 1, pointerType: "mouse", clientX: center.x, clientY: center.y, bubbles: true, composed: true, cancelable: true}
    for(const event of ["pointerdown", "pointerup", "click"]) image.dispatchEvent(new view.PointerEvent(event, pointer))
    await layoutFrame()
    const caret = editor.features.selection.selectionCaret!
    assert(editor.features.selection.captureSelectedElement === image, "empty image did not enter capture")
    assert(editor.features.transformation.target === details, "the image selection lost the disclosure's transform controls")
    near(matrix(caret).b, Math.sin(-35 * Math.PI / 180), "capture frame rotated differently from the disclosure")
    assert(Math.abs(matrix(caret).b) > .3, "image selection frame remained upright")
    const outline = caret.getBoundingClientRect()
    for(const edge of ["left", "top", "right", "bottom"] as const) near(outline[edge], imageBox[edge], `image selection ${edge}`)

    const imageGeometry = editor.features.transformation.orientedBox(image)!
    const edge = imageGeometry.toClient.transformPoint({x: imageGeometry.width / 2, y: 3})
    drag("dragover", edge.x, edge.y)
    assert(preview() && !preview("media-drop-preview"), "the image's local edge activated replacement instead of insertion")
    drag("dragover", center.x, center.y)
    const replacement = preview("media-drop-preview")!
    assert(replacement && Math.abs(matrix(replacement).b) > .3,
      `media replacement preview missed the image: hits=${doc.elementsFromPoint(center.x, center.y).map(hit => hit.localName)}; ${replacement?.outerHTML ?? preview()?.outerHTML}`)
    drag("drop", center.x, center.y)
    assert(!image.isConnected && details.querySelectorAll("picture").length === 1,
      "the replacement preview did not match the drop target")
  }
  finally { frame.contentWindow?.editor?.destroy(); frame.remove() }
}

/** Native end-to-end coverage for caret-positioned ribbon snippets and freeform drops. */
export async function checkRibbonSnippetDrop(nativeRootEditor: HostEditor, assert: Assert, layoutFrame: () => Promise<void>) {
  for(const mode of ["document", "canvas", "slides"] as const) {
    const frame = document.createElement("iframe")
    frame.style.cssText = "width:900px;height:600px"
    frame.srcdoc = '<!doctype html><head><script class="◆editor-only" type="module" src="/tests/native-browser-frame.ts"></script></head><body><p>before after</p></body>'
    nativeRootEditor.addAppendix(frame)
    try {
      const view = frame.contentWindow as Window & {editor?: DOMEditor}
      for(let attempt = 0; !view.editor && attempt < 80; attempt++) await new Promise(resolve => setTimeout(resolve, 25))
      assert(view.editor, "drop fixture did not initialize")
      const editor = view.editor!, doc = frame.contentDocument!
      if(mode !== "document") assert(editor.setDocumentLayout(mode, "document"), "drop layout could not be set")
      await layoutFrame()
      const target = mode === "slides" ? doc.querySelector<HTMLElement>(".ww-slide")! : doc.body
      const paragraph = doc.querySelector("p")!, range = doc.createRange()
      range.setStart(paragraph.firstChild!, 7); range.collapse(true)
      const caret = range.getBoundingClientRect(), rect = target.getBoundingClientRect()
      const x = mode === "document" ? caret.left : Math.max(rect.left + 250, 250)
      const y = mode === "document" ? caret.top + caret.height / 2 : Math.max(rect.top + 150, 150)
      let message: {position: RibbonDropPosition} | undefined
      editor.postHostMessage = data => {
        if((data as {type?: string}).type === "editor-ribbon-drop") message = data as typeof message
      }
      const data = new DataTransfer()
      data.setData("application/x-webwriter-ribbon-insertion", "user-snippet:saved")
      const surface = mode === "canvas" ? editor.appendix.querySelector<HTMLSlotElement>("slot:not([name])")! : paragraph
      const init = {dataTransfer: data, clientX: x, clientY: y, bubbles: true, cancelable: true, composed: true}
      const over = new DragEvent("dragover", init)
      const selectionFeature = editor.features.selection
      const selection = doc.getSelection()!, original = selection.getRangeAt(0).cloneRange()
      surface.dispatchEvent(over)
      assert(over.defaultPrevented, "ribbon insertion drag was not accepted")
      if(mode === "document") {
        const marker = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-caret"]')?.getBoundingClientRect()
        assert(marker && Math.abs(marker.left - caret.left) < 1 && Math.abs(marker.top - caret.top) < 1, "moving drop caret is absent")
        assert(selection.getRangeAt(0).compareBoundaryPoints(Range.START_TO_START, original) === 0
          && selection.getRangeAt(0).compareBoundaryPoints(Range.END_TO_END, original) === 0, "ribbon drag preview moved the authored selection")
      }
      surface.dispatchEvent(new DragEvent("drop", init))
      assert(message, "ribbon drop did not request insertion")
      const html = mode === "document" ? '<em>inserted </em>' : '<p style="width:120px;height:60px;margin:0">Saved <b>snippet</b><!--keep--></p>'
      const insertedSuccessfully = await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html, position: message!.position})
      assert(insertedSuccessfully, `drop insertion failed ${JSON.stringify({mode, position: message!.position, selection: {
        node: doc.getSelection()?.anchorNode?.nodeName, offset: doc.getSelection()?.anchorOffset}, html: paragraph.outerHTML})}`)
      await layoutFrame()
      if(mode === "document") assert(paragraph.textContent === "before inserted after", "drop did not insert at the moving caret")
      else {
        const inserted = target.lastElementChild as HTMLElement, box = inserted.getBoundingClientRect()
        assert(Math.abs(box.left + box.width / 2 - x) < 1 && Math.abs(box.top + box.height / 2 - y) < 1, "drop is not centered at pointer coordinates")
        assert(inserted.innerHTML.includes("<!--keep-->"), "drop lost nested snippet content")
        for(const action of ["insert-graphic-shape:rectangle", "insert-math:frac", "list-style:ol:lower-alpha"]) {
          for(const graphic of target.querySelectorAll<SVGSVGElement>(":scope > svg")) graphic.style.left = `${parseFloat(graphic.style.left) + 1000}px`
          range.selectNodeContents(target); range.collapse(false)
          editor.features.selection.selectDropRange(range, {scrollIntoView: false})
          data.setData("application/x-webwriter-ribbon-insertion", action)
          surface.dispatchEvent(new DragEvent("drop", init))
          await layoutFrame()
          const root = target.lastElementChild as HTMLElement, box = root.getBoundingClientRect()
          assert(Math.abs(box.left + box.width / 2 - x) < 1 && Math.abs(box.top + box.height / 2 - y) < 1,
            `${mode}: ${action} is not centered (${box.left + box.width / 2}, ${box.top + box.height / 2} vs ${x}, ${y}; ${root.outerHTML})`)
          assert(action.startsWith("insert-graphic") ? root.localName === "svg" : action.startsWith("insert-math") ? root.querySelector("mfrac") : root.localName === "ol",
            `${action} did not create its element`)
          if(action.startsWith("insert-graphic")) assert(doc.getSelection()?.toString() === "" && root.parentNode === doc.getSelection()?.anchorNode, "shape drop lost its element selection")
          else assert(root.contains(doc.getSelection()?.anchorNode ?? null) && doc.getSelection()?.isCollapsed,
            `${action} lost its editing caret while centering: ${root.outerHTML}; ${doc.getSelection()?.anchorNode?.nodeName}@${doc.getSelection()?.anchorOffset}, collapsed=${doc.getSelection()?.isCollapsed}`)
        }
        for(const tag of ["table", "details", "h2", "math", "svg"]) {
          for(const graphic of target.querySelectorAll<SVGSVGElement>(":scope > svg")) graphic.style.left = `${parseFloat(graphic.style.left) + 1000}px`
          range.selectNodeContents(target); range.collapse(false)
          editor.features.selection.selectDropRange(range, {scrollIntoView: false})
          const elementData = new DataTransfer()
          elementData.setData("application/x-webwriter-ribbon-insertion", `element:${tag}`)
          target.dispatchEvent(new DragEvent("drop", {...init, dataTransfer: elementData}))
          await layoutFrame()
          const root = target.lastElementChild!
          if(tag === "svg") assert(editor.features.selection.captureSelectedElement === root, "graphic drop lost its capture selection")
          else {
            const content = tag === "table" ? root.querySelector("td") : tag === "details" ? root.querySelector("summary") : tag === "math" ? root.querySelector("mrow") : root
            assert(content?.contains(doc.getSelection()?.anchorNode ?? null) && doc.getSelection()?.isCollapsed, `${mode}: ${tag} lost its editing caret while centering`)
            if(tag === "table") assert(editor.features.table.hasCellSelection, "table drop did not select the first cell")
          }
        }
      }
      message = undefined
      for(let index = 0; index < 3; index++) {
        if(mode !== "document") {
          for(const graphic of target.querySelectorAll<SVGSVGElement>(":scope > svg")) graphic.style.left = `${parseFloat(graphic.style.left) + 1000}px`
          range.selectNodeContents(target); range.collapse(false)
          editor.features.selection.selectDropRange(range, {scrollIntoView: false})
        }
        data.setData("application/x-webwriter-ribbon-insertion", "package:prepared")
        data.setData("text/html", "<x-prepared-drop>Prepared widget</x-prepared-drop>")
        target.dispatchEvent(new DragEvent("dragover", init))
        target.dispatchEvent(new DragEvent("drop", init))
        await layoutFrame()
        assert(target.querySelectorAll("x-prepared-drop").length === index + 1, `${mode}: repeated prepared drop failed`)
        assert(!message, "prepared drop unnecessarily requested host insertion")
      }
      assert(!hasPresentationState(doc.body, "drop-selection-active"), "drop selection marker leaked")
    }
    finally { frame.contentWindow?.editor?.destroy(); frame.remove() }
  }
}
