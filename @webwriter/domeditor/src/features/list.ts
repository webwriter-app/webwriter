import {clearPresentationState, presentationStateElements, setPresentationState} from "../presentation-state.js"
import {DocumentListenerMap, EditorFeature} from "."
import type {ElementSelectionType, ListSelectionState, ListType} from "../editor-bridge"
import {$, atomicEditingContainer, clearInlinePlacement, cloneWithoutEditorMarkers, editingFlowRoot, fixedClientX, getContainer, isAtomicEditingElement, isCaretAtBoundary, isElement, isText, modifierKeyDown, removeEditorMarker, setPart, createAnchorPositioner} from "../utility"
import {isMarkElement} from "../marks"
import {isDocumentRoot} from "../document-template"
import {listMarkerImageProperty} from "../element-styles"

const listSelector = "ul, ol, dl, menu"
const listItemSelector = "li, dt, dd"

const isListType = (value: string): value is ListType =>
  value === "ul" || value === "ol" || value === "dl" || value === "menu"

type ListPoint = {
  list: HTMLElement
  offset: number
}

/** Semantic list editing. Only a list with no authored items uses a virtual
 * first item in BODY's shadow root. Once materialized, every editing position
 * is represented by a real LI/DT/DD. */
export class ListFeature extends EditorFeature {
  private readonly anchorState = "virtual-list-anchor"
  private readonly selectedListState = "virtual-list-selected"
  private readonly emptyItemCaretState = "list-empty-caret"
  private anchorPositioner: ReturnType<typeof createAnchorPositioner> | null = null
  private virtualUsesCoordinates = false

  enable() {
    if(this.isEnabled) return
    super.enable()
    this.anchorPositioner = createAnchorPositioner(document)
    window.addEventListener("blur", this.handleWindowBlur)
    this.syncVirtualMarker()
  }

  disable() {
    if(!this.isEnabled) return
    window.removeEventListener("blur", this.handleWindowBlur)
    this.clearVirtualMarker()
    this.updateCoordinateListeners(false)
    this.anchorPositioner?.destroy()
    this.anchorPositioner = null
    super.disable()
  }

  actions = {
    indentListItems: ({}: {type: "indentListItems"}) => this.indentItems(),
    outdentListItems: ({}: {type: "outdentListItems"}) => this.indentItems(true),
    toggleList: ({listType}: {type: "toggleList", listType: ListType}) => {
      this.toggleList(listType)
    },
    setListType: ({listType, selectionTypes}: {type: "setListType", listType: "ul" | "ol", selectionTypes: ElementSelectionType[]}) => {
      return this.setListType(listType, selectionTypes)
    },
    setListStyle: ({listType, style}: {type: "setListStyle", listType: ListType, style: string}) => {
      this.setListStyle(listType, style)
    },
    setOrderedListAttribute: ({name, value}: {
      type: "setOrderedListAttribute"
      name: "start" | "reversed" | "type"
      value: string | null
    }) => this.setOrderedListAttribute(name, value),
    setOrderedListItemValue: ({value}: {type: "setOrderedListItemValue", value: string | null}) => {
      this.setOrderedListItemValue(value)
    },
    insertDetails: ({}: {type: "insertDetails"}) => {
      this.insertDetails()
    },
  } as const

  activeListeners: DocumentListenerMap = {
    selectionchange: () => queueMicrotask(() => {
      this.openSelectedDetails()
      this.syncVirtualMarker()
    }),
    pointerdown: event => {
      if(event.button === 0 && !modifierKeyDown(event) && this.detailsToggleSummary(event)) event.preventDefault()
    },
    click: event => this.handleDetailsClick(event),
    beforeinput: event => this.handleBeforeInput(event),
    compositionstart: () => {
      if(this.virtualPoint) this.materializeVirtualItem()
    },
    paste: () => {
      if(this.virtualPoint) this.materializeVirtualItem()
    },
    input: event => {
      const point = this.virtualPoint
      if(point) {
        const data = event instanceof InputEvent ? event.data : null
        const item = this.materializeVirtualItem(point)
        if(data && item) {
          const text = document.createTextNode(data)
          item.append(text)
          $.move(text, text.length)
        }
      }
      else if(event instanceof InputEvent && event.inputType.startsWith("delete")) {
        this.activeItem()?.normalize()
      }
      queueMicrotask(this.syncVirtualMarker)
    },
    keydown: event => this.handleKeydown(event),
  }

  /** State mirrored to the host ribbon with each selection update. */
  getState(): ListSelectionState {
    const list = this.activeList
    const item = this.activeItem()
    return {
      type: list && isListType(list.localName) ? list.localName : null,
      style: list?.style.listStyleType ?? "",
      ...(list?.localName === "ol" ? {ordered: {
        start: list.getAttribute("start") ?? "",
        reversed: list.hasAttribute("reversed"),
        numbering: list.getAttribute("type") ?? "",
        ...(item?.localName === "li" && item.parentElement === list
          ? {itemValue: item.getAttribute("value") ?? ""}
          : {}),
      }} : {}),
    }
  }

  private get activeList() {
    const selected = $.selectedElement
    const anchor = $.anchor
    const element = selected ?? (anchor ? getContainer(anchor) : null)
    if(!isElement(element) || isDocumentRoot(element)) return null
    return (element.matches(listSelector) ? element : element.closest(listSelector)) as HTMLElement | null
  }

  /** Whether SelectionFeature should defer painting the current list point to
   * this feature rather than treating it as an ordinary gap. */
  get isVirtualSelection() {
    return Boolean(this.virtualPoint)
  }

  /** Clears virtual-list selection presentation synchronously so it cannot
   * coexist with another newly applied selection kind. */
  clearSelectionPresentation() {
    this.clearVirtualMarker()
  }

  /** Repaints the current virtual item after SelectionFeature has cleared all
   * stale selection presentation. This must be synchronous because selection
   * refreshes are not always accompanied by a native selectionchange event. */
  refreshSelectionPresentation() {
    this.syncVirtualMarker()
  }

  private get listPoint(): ListPoint | null {
    const selection = document.getSelection()
    const anchor = selection?.anchorNode
    if(!selection?.isCollapsed || !isElement(anchor) || !document.body.contains(anchor)
      || anchor.namespaceURI !== "http://www.w3.org/1999/xhtml"
      || isDocumentRoot(anchor) || !anchor.matches(listSelector)
      || atomicEditingContainer(anchor, this.editor.schema)) return null
    return {
      list: anchor as HTMLElement,
      offset: Math.max(0, Math.min(selection.anchorOffset, anchor.childNodes.length)),
    }
  }

  /** Only an empty authored list exposes a prospective first item. Every
   * point in a nonempty list is either a real item selection or a normal gap. */
  private get virtualPoint(): ListPoint | null {
    const point = this.listPoint
    return point && !this.directItems(point.list).length ? point : null
  }

  private readonly handleWindowBlur = () => {
    this.clearVirtualMarker()
  }

  private readonly handleCoordinateViewportChange = () => {
    if(this.virtualUsesCoordinates) this.syncVirtualMarker()
  }

  private updateCoordinateListeners(enabled: boolean) {
    if(this.virtualUsesCoordinates === enabled) return
    this.virtualUsesCoordinates = enabled
    if(enabled) {
      window.addEventListener("resize", this.handleCoordinateViewportChange)
      window.addEventListener("scroll", this.handleCoordinateViewportChange, true)
    }
    else {
      window.removeEventListener("resize", this.handleCoordinateViewportChange)
      window.removeEventListener("scroll", this.handleCoordinateViewportChange, true)
    }
  }

  private get marker() {
    let marker = this.editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")
    if(marker && marker.localName !== "li") {
      marker.remove()
      marker = null
    }
    if(!marker) {
      marker = document.createElement("li")
      marker.classList.add("◆", "◆editor-only", "◆virtual-list-item")
      marker.setAttribute("part", "virtual-list-item virtual-list-item-hidden")
      marker.setAttribute("aria-hidden", "true")
      marker.contentEditable = "false"
      const placeholder = document.createElement("span")
      placeholder.classList.add("◆virtual-list-placeholder")
      placeholder.setAttribute("part", "virtual-list-placeholder virtual-list-placeholder-hidden")
      const secondary = document.createElement("span")
      secondary.classList.add("◆virtual-list-placeholder-secondary")
      secondary.setAttribute("part", "virtual-list-placeholder virtual-list-placeholder-secondary virtual-list-placeholder-hidden")
      const caret = document.createElement("span")
      caret.classList.add("◆virtual-list-caret")
      caret.setAttribute("part", "virtual-list-caret")
      marker.append(placeholder, secondary, caret)
      this.editor.addAppendix(marker)
    }
    return marker
  }

  private clearVirtualMarker() {
    const marker = this.editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")
    if(marker) this.anchorPositioner?.release(marker)
    presentationStateElements(document, this.anchorState, this.selectedListState, this.emptyItemCaretState).forEach(element => {
      clearPresentationState(element, this.anchorState, this.selectedListState, this.emptyItemCaretState)
    })
    if(marker) {
      setPart(marker, "virtual-list-item-hidden")
      ;(["ul", "ol", "dl", "menu"] as const).forEach(type => setPart(marker, `virtual-list-item-${type}`, false))
      setPart(marker, "virtual-list-item-custom-marker", false)
      setPart(marker, "virtual-list-item-image-marker", false)
      setPart(marker, "virtual-list-item-inside", false)
      setPart(marker, "virtual-list-item-caret-only", false)
      setPart(marker.querySelector(".◆virtual-list-caret")!, "virtual-list-caret-hidden")
      setPart(marker.querySelector(".◆virtual-list-caret")!, "virtual-list-caret-inside", false)
      marker.style.listStyleType = "none"
      marker.style.listStyleImage = "none"
      marker.style.removeProperty("list-style-position")
      marker.style.removeProperty("direction")
      ;[
        "font-family",
        "font-size",
        "font-stretch",
        "font-style",
        "font-variant",
        "font-weight",
        "letter-spacing",
        "--virtual-list-marker-content",
        "--virtual-list-marker-font-family",
        "--virtual-list-marker-font-size",
        "--virtual-list-marker-font-style",
        "--virtual-list-marker-font-weight",
        listMarkerImageProperty,
      ].forEach(property => marker.style.removeProperty(property))
      ;["font-family", "font-size", "font-stretch", "font-style", "font-variant", "font-weight", "letter-spacing"]
        .forEach(property => marker.style.removeProperty(`--virtual-list-${property}`))
      marker.removeAttribute("value")
      marker.style.removeProperty("left")
      marker.style.removeProperty("top")
      marker.style.removeProperty("transform")
      marker.style.removeProperty("transform-origin")
    }
    this.updateCoordinateListeners(false)
  }

  /** Makes the shadow-DOM preview use the same computed marker as the real
   * item beside it. This includes author CSS on LI/::marker, not just the
   * inline list-style-type authored by the ribbon. */
  private syncVirtualMarkerAppearance(
    marker: HTMLElement,
    point: ListPoint,
    previous: HTMLElement | undefined,
  ) {
    const {list, offset} = point
    if(!list.matches("ul, ol, menu")) return
    const next = Array.from(list.childNodes).slice(offset)
      .find((node): node is HTMLElement => isElement(node) && node.matches("li"))
    const source = previous ?? next ?? list
    const sourceStyle = getComputedStyle(source)
    const listStyle = source === list ? sourceStyle : getComputedStyle(list)
    marker.style.listStyleType = sourceStyle.listStyleType
      || listStyle.listStyleType
      || (list.matches("ol") ? "decimal" : "disc")
    marker.style.listStyleImage = sourceStyle.listStyleImage || listStyle.listStyleImage || "none"
    const inside = (sourceStyle.listStylePosition || listStyle.listStylePosition) === "inside"
    marker.style.listStylePosition = inside ? "inside" : "outside"
    setPart(marker, "virtual-list-item-inside", inside)
    setPart(marker.querySelector(".◆virtual-list-caret")!, "virtual-list-caret-inside", inside)

    ;[
      "font-family",
      "font-size",
      "font-stretch",
      "font-style",
      "font-variant",
      "font-weight",
      "letter-spacing",
    ].forEach(property => {
      const value = sourceStyle.getPropertyValue(property)
      if(value) marker.style.setProperty(`--virtual-list-${property}`, value)
    })

    // Native markers are completely described by list-style-* above. When
    // ::marker supplies content, copy that token stream so strings, symbols,
    // and counter(list-item) expressions render identically as well.
    const markerStyle = getComputedStyle(source, "::marker")
    const content = markerStyle.content
    const image = listStyle.listStyleImage === "none" ? "" : listStyle.getPropertyValue(listMarkerImageProperty).trim()
    if(image) marker.style.setProperty(listMarkerImageProperty, image)
    else marker.style.removeProperty(listMarkerImageProperty)
    setPart(marker, "virtual-list-item-image-marker", Boolean(image))
    const hasCustomContent = Boolean(content && content !== "normal")
    setPart(marker, "virtual-list-item-custom-marker", hasCustomContent || Boolean(image))
    if(hasCustomContent || image) {
      marker.style.setProperty("--virtual-list-marker-content", image ? '""' : content)
      ;(["font-family", "font-size", "font-style", "font-weight"] as const).forEach(property => {
        const value = markerStyle.getPropertyValue(property)
        if(value) marker.style.setProperty(`--virtual-list-marker-${property}`, value)
      })
    }

    if(list.matches("ol")) {
      marker.setAttribute("value", String(this.orderedValueAt(list as HTMLOListElement)))
    }
  }

  /** An empty OL's prospective first item uses its explicit start or one.
   * (For reversed lists the prospective item makes the effective count one.) */
  private orderedValueAt(list: HTMLOListElement) {
    return list.hasAttribute("start") ? list.start : 1
  }

  /** Value currently rendered for an authored LI, including reversed lists
   * and value overrides. Used to preserve numbering when a list is split. */
  private orderedValueOf(list: HTMLOListElement, target: HTMLLIElement) {
    const items = this.directItems(list).filter(item => item.matches("li")) as HTMLLIElement[]
    const step = list.reversed ? -1 : 1
    let value = list.hasAttribute("start") ? list.start : list.reversed ? items.length : 1
    for(const item of items) {
      if(item.hasAttribute("value")) value = item.value
      if(item === target) return value
      value += step
    }
    return value
  }

  /** Removes identity/editor-only state from a cloned list continuation and
   * preserves the rendered value of its first ordered item. Called by generic
   * parent splitting as well as list-specific exit behavior. */
  prepareSplitContinuation(source: Element, continuation: Element, movedContent: Node[]) {
    if(source.matches("li") && continuation.matches("li")) continuation.removeAttribute("value")
    if(!source.matches(listSelector) || !continuation.matches(listSelector)) return
    continuation.removeAttribute("id")
    Array.from(continuation.classList)
      .filter(name => name === "◆" || name.startsWith("◆"))
      .forEach(name => continuation.classList.remove(name))
    if(!continuation.classList.length) continuation.removeAttribute("class")
    const firstMovedItem = movedContent.find((node): node is HTMLLIElement =>
      isElement(node) && node.matches("li"))
    if(source.matches("ol") && firstMovedItem) {
      continuation.setAttribute("start", String(this.orderedValueOf(source as HTMLOListElement, firstMovedItem)))
    }
  }

  isEmptyItem(item: Element) {
    return !item.textContent?.replace(/\u200B/g, "").trim()
      && Array.from(item.querySelectorAll("*")).every(element => element.matches("br")
        || !isAtomicEditingElement(element, this.editor.schema)
          && (this.editor.schema.isPhrasing(element) || this.editor.features.manipulation.isTextBlock(element)))
  }

  /** Remove an empty middle item in place, or lift an empty final sub-item
   * when Backspace is pressed from inside it. */
  deleteEmptyItem(target: Element, direction?: "backward" | "forward", fromCaret = false) {
    const outdent = fromCaret && direction === "backward"
    const item = outdent ? target.closest(listItemSelector) : target
    if(!(item instanceof HTMLElement)) return false
    const list = item.parentElement
    if(!item.matches(listItemSelector) || !list?.matches(listSelector)
      || !document.body.contains(list) || atomicEditingContainer(item, this.editor.schema)
      || (target !== item && atomicEditingContainer(target, this.editor.schema))
      || !this.isEmptyItem(item)) return false
    const items = this.directItems(list)
    const index = items.indexOf(item)
    const before = items[index - 1], after = items[index + 1]
    if(target === item && before && after) {
      item.remove()
      direction === "forward" ? $.move(after) : $.move(before, -1)
      return true
    }
    if(outdent && !after) {
      const owner = list.parentElement?.closest(listItemSelector)
      const outer = owner?.parentElement
      if(outer?.matches(listSelector) && (outer.matches("dl") ? item.matches("dt, dd") : item.matches("li"))) {
        this.outdentItem(item, true)
        this.syncVirtualMarker()
        return true
      }
    }
    return false
  }

  private readonly syncVirtualMarker = () => {
    this.clearVirtualMarker()
    const point = this.virtualPoint
    if(!point) {
      this.syncEmptyItemCaret()
      return
    }

    const {list} = point
    const previous = this.itemsBefore(point).at(-1)
    const anchor = previous ?? list
    setPresentationState(anchor, this.anchorState)
    setPresentationState(list, this.selectedListState)

    const marker = this.marker
    const nextType = this.itemTypeAt(point)
    const placeholder = marker.querySelector<HTMLElement>(".◆virtual-list-placeholder")!
    const secondary = marker.querySelector<HTMLElement>(".◆virtual-list-placeholder-secondary")!
    placeholder.textContent = list.matches("dl")
      ? nextType === "dd" ? "Description" : "Term"
      : ""
    secondary.textContent = list.matches("dl") && nextType === "dt" ? "Description" : ""
    setPart(placeholder, "virtual-list-placeholder-hidden", !list.matches("dl"))
    setPart(secondary, "virtual-list-placeholder-hidden", !secondary.textContent)
    marker.dataset.kind = list.localName
    marker.dataset.empty = String(!previous)
    ;(["ul", "ol", "dl", "menu"] as const).forEach(type => setPart(marker, `virtual-list-item-${type}`, list.localName === type))
    setPart(marker, "virtual-list-item-hidden", false)
    setPart(marker.querySelector(".◆virtual-list-caret")!, "virtual-list-caret-hidden", false)
    marker.style.listStyleType = "none"
    marker.style.listStyleImage = "none"
    this.syncVirtualMarkerAppearance(marker, point, previous)

    const listStyle = getComputedStyle(list)
    const anchorStyle = getComputedStyle(anchor)
    const hasAnchorBox = anchorStyle.display !== "none" && anchorStyle.display !== "contents"
      && Boolean(previous?.getClientRects().length)
      && !this.ancestors(anchor.parentElement ?? list).some(parent => getComputedStyle(parent).display === "none")
    const useListAnchor = !previous || !hasAnchorBox
    const anchorHasBox = useListAnchor ? list : anchor
    const lineHeight = getComputedStyle(anchorHasBox).lineHeight || "normal"
    const transformed = this.editor.features.transformation.boxTransformed(list)
      || this.editor.features.transformation.boxTransformed(anchorHasBox)
    this.updateCoordinateListeners(transformed)
    if(transformed) {
      const x = list.matches("dl") ? nextType === "dd" ? 40 : 0
        : useListAnchor ? (Number.parseFloat(listStyle.borderLeftWidth) || 0) + (Number.parseFloat(listStyle.paddingLeft) || 0) : 0
      const y = useListAnchor ? (Number.parseFloat(listStyle.borderTopWidth) || 0) + (Number.parseFloat(listStyle.paddingTop) || 0) : undefined
      this.positionTransformedMarker(marker, anchorHasBox, x || 0, y)
      this.anchorPositioner?.release(marker)
    }
    else {
      marker.style.removeProperty("left")
      marker.style.removeProperty("top")
      const previousAnchor = Boolean(previous && !useListAnchor)
      const leftOffset = list.matches("dl")
        ? nextType === "dd" ? "40px" : "0px"
        : previousAnchor ? "0px" : listStyle.paddingInlineStart || listStyle.paddingLeft || "40px"
      const css = `position:fixed;left:calc(anchor(left) + ${leftOffset});top:anchor(${previousAnchor ? "bottom" : "top"});position-visibility:anchors-visible;`
      this.anchorPositioner?.bind(marker, anchorHasBox, css)
      this.anchorPositioner?.refresh()
    }
    marker.style.minHeight = lineHeight === "normal" ? "1lh" : lineHeight
    marker.style.setProperty("--virtual-list-line-height", lineHeight)
  }

  /** Appendix markers use the same local border box and ancestor matrix as
   * selection frames. Bounding-rect corners alone lose rotated text origins. */
  private positionTransformedMarker(marker: HTMLElement, anchor: HTMLElement, x: number, y?: number) {
    const {rect, width, height, matrix} = this.editor.features.transformation.boxGeometry(anchor, false)
    const point = matrix.transformPoint({x: x - width / 2, y: (y ?? height) - height / 2})
    marker.style.left = `${fixedClientX(rect.left + rect.width / 2 + point.x)}px`
    marker.style.top = `${rect.top + rect.height / 2 + point.y}px`
    marker.style.transformOrigin = "0 0"
    marker.style.transform = `matrix(${matrix.a}, ${matrix.b}, ${matrix.c}, ${matrix.d}, 0, 0)`
  }

  private syncEmptyItemCaret() {
    const selection = document.getSelection()
    const item = selection?.anchorNode
    if(!selection?.isCollapsed || !(item instanceof HTMLElement) || !item.matches("li:empty")) return
    const list = item.parentElement
    if(!list?.matches("ul, ol, menu") || getComputedStyle(item).listStylePosition !== "inside") return
    const rect = item.getBoundingClientRect()
    if(!item.isConnected || !item.getClientRects().length) return
    const style = getComputedStyle(item)
    const marker = this.marker
    const offset = Array.from(list.childNodes).indexOf(item)
    this.syncVirtualMarkerAppearance(marker, {list, offset}, item)
    if(list.matches("ol")) marker.setAttribute("value", String(this.orderedValueOf(list as HTMLOListElement, item as HTMLLIElement)))
    marker.style.direction = style.direction
    const lineHeight = Number.parseFloat(style.lineHeight) || rect.height || 20
    const width = this.editor.features.transformation.boxGeometry(item, false).width
    this.positionTransformedMarker(marker, item, style.direction === "rtl" ? width : 0, 0)
    marker.style.minHeight = `${lineHeight}px`
    marker.style.setProperty("--virtual-list-line-height", `${lineHeight}px`)
    setPart(marker, `virtual-list-item-${list.localName}`, true)
    setPart(marker, "virtual-list-item-hidden", false)
    setPart(marker, "virtual-list-item-caret-only", true)
    setPart(marker.querySelector(".◆virtual-list-caret")!, "virtual-list-caret-hidden", false)
    setPresentationState(item, this.emptyItemCaretState)
    this.updateCoordinateListeners(true)
  }

  private ancestors(element: Element): Element[] {
    const result: Element[] = []
    for(let current: Element | null = element; current; current = current.parentElement) result.push(current)
    return result
  }

  private directItems(list: Element) {
    return Array.from(list.children).filter(element => element.matches(listItemSelector)) as HTMLElement[]
  }

  /** Resolve the last text block of a native list without entering widget content.
   * Undefined leaves an ordinary block join to the caller. */
  trailingParagraphJoinTarget(list: Element): HTMLElement | null | undefined {
    if(!list.matches(listSelector)) return undefined
    if(!(list instanceof HTMLElement) || list.hasAttribute("is") || atomicEditingContainer(list, this.editor.schema)) return null
    const items = list.matches("dl")
      ? Array.from(list.querySelectorAll<HTMLElement>(":scope > :is(dt, dd), :scope > div:not([is]) > :is(dt, dd)"))
      : this.directItems(list).filter(item => item.matches("li"))
    const item = items.at(-1)
    if(!item || atomicEditingContainer(item, this.editor.schema)) return null
    let tail = item.lastChild
    while(tail && !isElement(tail) && !(isText(tail) && tail.data.trim())) tail = tail.previousSibling
    if(!isElement(tail)) return item
    if(tail.matches(listSelector)) return this.trailingParagraphJoinTarget(tail) ?? null
    if(tail instanceof HTMLParagraphElement && !atomicEditingContainer(tail, this.editor.schema)) return tail
    return this.editor.schema.isPhrasing(tail) ? item : null
  }

  private itemsBefore({list, offset}: ListPoint) {
    return Array.from(list.childNodes)
      .slice(0, offset)
      .filter((node): node is HTMLElement => isElement(node) && node.matches(listItemSelector))
  }

  private itemTypeAt({list, offset}: ListPoint): "li" | "dt" | "dd" {
    if(!list.matches("dl")) return "li"
    const previous = this.itemsBefore({list, offset}).reverse()
      .find(element => element.matches("dt, dd"))
    return previous?.matches("dt") ? "dd" : "dt"
  }

  materializeVirtualItem(point = this.virtualPoint) {
    if(!point?.list.isConnected) return null
    const item = document.createElement(this.itemTypeAt(point))
    const reference = point.list.childNodes.item(point.offset)
    point.list.insertBefore(item, reference)
    if(point.list.matches("dl") && item.matches("dt")) {
      const description = document.createElement("dd")
      item.after(description)
    }
    $.move(item)
    this.syncVirtualMarker()
    return item
  }

  private handleBeforeInput(event: InputEvent) {
    if(event.defaultPrevented) return
    if(event.inputType === "insertParagraph" && this.enterFromSummaryEnd()) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if(event.inputType === "insertParagraph" && this.liftLaterEmptyDetailsParagraph()) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if(event.inputType === "insertParagraph" && this.splitSelectedDetailsParagraph()) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    const point = this.virtualPoint
    if(!point && event.inputType === "insertParagraph" && this.enterItem()) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if(!point) return

    if(event.inputType === "insertParagraph") {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.editor.features.canvas.preservePlacement(() => this.advanceVirtualItem(point, true))
      return
    }
    if(event.inputType === "insertText" || event.inputType === "insertReplacementText") {
      const item = this.materializeVirtualItem(point)
      if(!item) return
      event.preventDefault()
      event.stopImmediatePropagation()
      if(event.data) {
        const text = document.createTextNode(event.data)
        item.append(text)
        $.move(text, text.length)
      }
      return
    }
    if(event.inputType.startsWith("insert")) this.materializeVirtualItem(point)
  }

  private handleKeydown(event: KeyboardEvent) {
    if(event.defaultPrevented) return
    const point = this.virtualPoint

    if(event.key === "Enter" && !event.altKey && !event.shiftKey && !modifierKeyDown(event)) {
      if(!event.isComposing && this.enterFromSummaryEnd()) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if(this.liftLaterEmptyDetailsParagraph()) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if(this.splitSelectedDetailsParagraph()) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      if(point) {
        event.preventDefault()
        event.stopImmediatePropagation()
        this.editor.features.canvas.preservePlacement(() => this.advanceVirtualItem(point, true))
        return
      }
      if(this.enterItem()) {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      return
    }

    // Alt/primary-modifier Enter inserts a real break/split through ManipulationFeature,
    // so first give that command a schema-valid list item to operate on.
    if(point && event.key === "Enter") {
      this.materializeVirtualItem(point)
      return
    }

    if(event.key === "Tab" && !event.altKey && !modifierKeyDown(event) && (this.listPoint || this.selectedItems().length)) {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.indentItems(event.shiftKey)
      return
    }

    if(point && event.key === "Backspace") {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.moveBackwardFromVirtual(point)
      return
    }
    if(point && event.key === "Delete") {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.moveForwardFromVirtual(point)
      return
    }

    const isAltGraph = event.getModifierState("AltGraph")
    const isPrintable = event.key.length === 1 && !event.metaKey && (!event.ctrlKey || isAltGraph)
    if(point && isPrintable) this.materializeVirtualItem(point)
    // On the first insertion into a design-mode document, Chromium can show
    // a caret in an empty SUMMARY but omit beforeinput for printable keys.
    // Start the authored text through the normal input handlers (including
    // stored marks); subsequent characters use native editing.
    const summary = $.anchorContainer
    if(isPrintable && !event.isComposing && $.isEmpty && $.isEmptySelection
      && summary?.isConnected && !atomicEditingContainer(summary, this.editor.schema) && summary.matches("details > summary")
      && summary.parentElement?.querySelector(":scope > summary") === summary) {
      event.preventDefault()
      const input = new InputEvent("beforeinput", {
        inputType: "insertText", data: event.key, bubbles: true, cancelable: true,
      })
      if(!summary.dispatchEvent(input)) return
      if(!summary.isConnected || $.anchorContainer !== summary || !$.isEmpty || !$.isEmptySelection) return
      const text = document.createTextNode(event.key)
      $.range.insertNode(text)
      $.move(text, text.length)
      summary.dispatchEvent(new InputEvent("input", {
        inputType: "insertText", data: event.key, bubbles: true,
      }))
    }
  }

  private activeItem() {
    const selected = $.selectedElement
    const anchor = $.anchor
    const element = selected ?? (anchor ? getContainer(anchor) : null)
    if(!isElement(element) || !element.isConnected || atomicEditingContainer(element, this.editor.schema)) return null
    const item = element.matches(listItemSelector) ? element : element.closest(listItemSelector)
    return item?.parentElement?.matches(listSelector) ? item as HTMLElement : null
  }

  /** A list in a freeform layout remains one editing object. Nested lists
   * belong to that object and never become separately positioned siblings. */
  private freeformListRoot(list: HTMLElement) {
    const root = this.editor.features.canvas.active ? document.body
      : this.editor.features.slides.active ? this.editor.features.slides.containingSlide(list) : null
    if(!root?.contains(list) || atomicEditingContainer(list, this.editor.schema)) return null
    let outer = list
    for(let parent = outer.parentElement?.closest<HTMLElement>(listSelector); parent && root.contains(parent);
      parent = outer.parentElement?.closest<HTMLElement>(listSelector)) outer = parent
    return outer
  }

  private enterItem() {
    const selection = document.getSelection()
    if(!selection?.rangeCount) return false
    const range = selection.getRangeAt(0)
    const start = getContainer(range.startContainer)
    const details = start?.closest("details")
    if(details?.namespaceURI === "http://www.w3.org/1999/xhtml" && details.contains(range.endContainer)) return false
    const item = start?.closest<HTMLElement>(listItemSelector)
    if(!item?.isConnected || !item.parentElement?.matches(listSelector)
      || !item.parentElement.contains(range.endContainer)
      || atomicEditingContainer(range.startContainer, this.editor.schema)
      || atomicEditingContainer(range.endContainer, this.editor.schema)) return false
    return this.editor.features.canvas.preservePlacement(() => {
      const wasEmpty = selection.isCollapsed && this.isEmptyItem(item)
      this.editor.features.mark.finishAutomaticLinkBeforeBreak()
      if(!selection.isCollapsed) $.delete()
      if(!item.isConnected || !item.contains($.anchor)) return true
      if(wasEmpty && this.freeformListRoot(item.parentElement as HTMLElement) === item.parentElement) this.insertEmptyItemAfter(item)
      else if(wasEmpty) this.liftOrExitEmptyItem(item)
      else if(item.parentElement?.matches("dl") || isCaretAtBoundary(item, "end")) this.insertEmptyItemAfter(item)
      else {
        this.editor.features.manipulation.splitListItem(item)
      }
      this.syncVirtualMarker()
      return true
    })
  }

  /** Freeform objects materialize their virtual first item. In document flow,
   * Enter exits an empty top-level list or lifts an empty nested item. */
  private advanceVirtualItem(point: ListPoint, createParagraph = false) {
    const {list} = point
    if(this.freeformListRoot(list) === list) {
      if(createParagraph) this.materializeVirtualItem(point)
      this.syncVirtualMarker()
      return
    }
    const owner = list.parentElement?.closest(listItemSelector) as HTMLElement | null
    const outer = owner?.parentElement?.matches(listSelector) ? owner.parentElement as HTMLElement : null
    if(outer && owner) {
      const item = document.createElement(this.itemTypeAfter(owner))
      owner.after(item)
      if(!this.directItems(list).length) list.remove()
      $.move(item)
    }
    else {
      const parent = list.parentElement
      if(!parent) return
      const offset = Array.from(parent.childNodes).indexOf(list)
      if(!this.directItems(list).length) {
        if(createParagraph) {
          const paragraph = document.createElement("p")
          list.replaceWith(paragraph)
          $.move(paragraph)
        }
        else {
          list.remove()
          $.move(parent, offset)
        }
      }
      else {
        if(createParagraph) {
          const paragraph = document.createElement("p")
          list.after(paragraph)
          $.move(paragraph)
        }
        else {
          $.move(parent, offset + 1)
        }
      }
    }
    this.syncVirtualMarker()
  }

  private outdentVirtualItem(point: ListPoint) {
    const owner = point.list.parentElement?.closest(listItemSelector) as HTMLElement | null
    const outer = owner?.parentElement?.matches(listSelector) ? owner.parentElement as HTMLElement : null
    if(!owner || !outer) return
    const item = document.createElement(this.itemTypeAfter(owner))
    owner.after(item)
    if(!this.directItems(point.list).length) point.list.remove()
    $.move(item)
  }

  private itemTypeAfter(item: HTMLElement): "li" | "dt" | "dd" {
    return item.parentElement?.matches("dl")
      ? item.matches("dt") ? "dd" : "dt"
      : "li"
  }

  /** Inserts the real empty editing item following a nonempty item. DL keeps
   * a real DT/DD pair so both empty placeholders can remain CSS-only. */
  private insertEmptyItemAfter(item: HTMLElement) {
    const list = item.parentElement!
    if(list.matches("dl") && item.matches("dt")) {
      const description = item.nextElementSibling
      if(description?.matches("dd")) {
        $.move(description)
      }
      else {
        const next = document.createElement("dd")
        item.after(next)
        $.move(next)
      }
    }
    else if(list.matches("dl")) {
      const term = document.createElement("dt")
      const description = document.createElement("dd")
      item.after(term, description)
      $.move(term)
    }
    else {
      const next = document.createElement("li")
      item.after(next)
      $.move(next)
    }
    this.syncVirtualMarker()
  }

  /** A real empty item follows the old virtual item's promotion rules:
   * outdent one level when nested, otherwise remove it and exit at its list
   * position. */
  private liftOrExitEmptyItem(item: HTMLElement) {
    const list = item.parentElement as HTMLElement
    const owner = list.parentElement?.closest(listItemSelector) as HTMLElement | null
    const outer = owner?.parentElement?.matches(listSelector) ? owner.parentElement as HTMLElement : null
    if(owner && outer) {
      this.outdentItem(item)
    }
    else {
      this.exitTopLevelListAt(item)
    }
    this.syncVirtualMarker()
  }

  private exitTopLevelListAt(item: HTMLElement) {
    const list = item.parentElement as HTMLElement
    const parent = list.parentElement
    if(!parent) return
    const removals = [item]
    const pairedDescription = list.matches("dl") && item.matches("dt")
      && item.nextElementSibling?.matches("dd")
      && this.isEmptyTextBlock(item.nextElementSibling)
      ? item.nextElementSibling as HTMLElement
      : null
    if(pairedDescription) removals.push(pairedDescription)
    const lastRemoval = removals.at(-1)!
    const following = Array.from(list.childNodes).slice(Array.from(list.childNodes).indexOf(lastRemoval) + 1)
    const firstTrailingItem = following.find((node): node is HTMLElement =>
      isElement(node) && node.matches(listItemSelector))
    const paragraph = document.createElement("p")

    if(firstTrailingItem) {
      const trailingList = this.editor.features.manipulation.cloneSplitContinuation(list)
      this.prepareSplitContinuation(list, trailingList, following)
      following.forEach(node => trailingList.append(node))
      list.after(paragraph, trailingList)
      removals.forEach(node => node.remove())
      if(!this.directItems(list).length) list.remove()
    }
    else {
      removals.forEach(node => node.remove())
      if(!this.directItems(list).length) {
        list.replaceWith(paragraph)
      }
      else {
        list.after(paragraph)
      }
    }
    $.move(paragraph)
  }

  /** Resolve text, node and list-container ranges against the live DOM. An
   * ancestor item is not selected merely because the range is in its sublist. */
  private selectedItems() {
    const ranges = $.ranges
    const items = Array.from(document.body.querySelectorAll<HTMLElement>(listItemSelector))
      .filter(item => item.parentElement?.matches(listSelector)
        && !atomicEditingContainer(item, this.editor.schema)
        && ($.includesNode(item) || $.selectedElements.some(element => item.contains(element))))
    const selected = items.filter(item => ranges.some(range => {
      if(!document.body.contains(range.startContainer) || !document.body.contains(range.endContainer)) return false
      if(atomicEditingContainer(range.startContainer, this.editor.schema)
        || atomicEditingContainer(range.endContainer, this.editor.schema)) return false
      if(range.collapsed) return item === this.activeItem()
      const parent = item.parentNode!
      const index = Array.from(parent.childNodes).indexOf(item)
      if(range.comparePoint(parent, index) === 0 && range.comparePoint(parent, index + 1) === 0) return true
      const start = range.cloneRange(), end = range.cloneRange()
      start.collapse(true)
      end.collapse(false)
      const intersectsContent = (node: ChildNode): boolean => {
        if(isElement(node) && node.matches(listSelector)) return false
        if(isText(node)) return start.comparePoint(node, node.length) > 0 && end.comparePoint(node, 0) < 0
        if(node.hasChildNodes() && !isAtomicEditingElement(node, this.editor.schema)) {
          return Array.from(node.childNodes).some(intersectsContent)
        }
        const parent = node.parentNode!
        const index = Array.from(parent.childNodes).indexOf(node)
        return start.comparePoint(parent, index + 1) > 0 && end.comparePoint(parent, index) < 0
      }
      return Array.from(item.childNodes).some(intersectsContent)
    }))
    return selected.filter(item => !selected.some(other => other !== item && other.contains(item)))
  }

  /** Consecutive selected siblings move together, retaining their order. */
  indentItems(outdent = false) {
    const point = this.listPoint
    if(point) {
      if(outdent) {
        if(!this.directItems(point.list).length) this.outdentVirtualItem(point)
      }
      else if(this.itemsBefore(point).length) {
        const item = this.materializeVirtualItem(point)
        if(item) {
          const items = point.list.matches("dl") && item.matches("dt")
            ? [item, item.nextElementSibling as HTMLElement] : [item]
          this.nestItems(items)
          $.move(item)
        }
      }
      this.syncVirtualMarker()
      return
    }
    const items = this.selectedItems()
    if(!items.length) return
    const restore = this.captureItemSelection(items)
    const groups: HTMLElement[][] = []
    for(const item of items) {
      const previous = groups.at(-1)?.at(-1)
      const peers = this.directItems(item.parentElement!)
      if(previous?.parentElement === item.parentElement && peers[peers.indexOf(item) - 1] === previous) groups.at(-1)!.push(item)
      else groups.push([item])
    }
    let changed = false
    for(const group of groups) {
      changed = (outdent ? this.outdentItems(group) : this.nestItems(group)) || changed
    }
    if(changed) restore()
    this.syncVirtualMarker()
  }

  private nestItems(items: HTMLElement[]) {
    const list = items[0].parentElement!
    const peers = this.directItems(list)
    const owner = peers[peers.indexOf(items[0]) - 1]
    if(!owner || !isListType(list.localName)) return false
    let nested = owner.lastElementChild?.localName === list.localName ? owner.lastElementChild as HTMLElement : null
    if(this.freeformListRoot(list)) {
      if(!nested) {
        nested = document.createElement(list.localName)
        owner.append(nested)
      }
      nested.append(...items)
      return true
    }
    for(const item of items) {
      // Keep descendants at their current depth. Reuse their authored list
      // containers (including attributes and comments) at the new owner's level.
      const children = Array.from(item.querySelectorAll<HTMLElement>(listSelector))
        .filter(child => child.parentElement?.closest(listItemSelector) === item
          && !atomicEditingContainer(child, this.editor.schema))
      const leadingChild = children[0]
      if(!nested && children[0]?.localName === list.localName) {
        nested = children.shift()!
        owner.append(nested)
        nested.prepend(item)
      }
      else {
        if(!nested) {
          nested = this.editor.features.manipulation.cloneSplitContinuation(list) as HTMLElement
          nested.removeAttribute("start")
          owner.append(nested)
        }
        nested.append(item)
      }
      for(const child of children) {
        if(child === leadingChild && nested && child.localName === list.localName && this.canJoinNestedLists(nested, child)) {
          nested.append(...Array.from(child.childNodes))
          child.remove()
          continue
        }
        owner.append(child)
        nested = child.localName === list.localName ? child : null
      }
    }
    return true
  }

  /** Rejoin matching split containers without discarding authored attributes
   * or resetting ordered numbering. The original keeps its identity. */
  private canJoinNestedLists(list: HTMLElement, continuation: HTMLElement) {
    if(!this.directItems(continuation).length) return false
    const left = this.editor.features.manipulation.cloneSplitContinuation(list)
    const right = cloneWithoutEditorMarkers(continuation, false)
    if(list.matches("ol")) {
      const ordered = list as HTMLOListElement
      const items = this.directItems(list).filter(item => item.matches("li")) as HTMLLIElement[]
      const following = this.directItems(continuation).filter(item => item.matches("li")) as HTMLLIElement[]
      if(following.length && !following[0].hasAttribute("value")) {
        const step = ordered.reversed ? -1 : 1
        let next = ordered.hasAttribute("start") ? ordered.start : ordered.reversed ? items.length + following.length : 1
        for(const item of items) next = (item.hasAttribute("value") ? item.value : next) + step
        if(next !== this.orderedValueOf(continuation as HTMLOListElement, following[0])) return false
      }
      left.removeAttribute("start")
      right.removeAttribute("start")
    }
    return left.isEqualNode(right)
  }

  private outdentItems(items: HTMLElement[], removeEmptyList = false) {
    const list = items[0].parentElement!
    const owner = list.parentElement?.closest(listItemSelector)
    const outer = owner?.parentElement
    if(!owner?.matches(listItemSelector) || !outer?.matches(listSelector)) return false
    const last = items.at(-1)!
    const isTrivia = (node: ChildNode) => node.nodeType === Node.COMMENT_NODE || isText(node) && !node.data.trim()
    const following = Array.from(list.childNodes).slice(Array.from(list.childNodes).indexOf(last) + 1)
    if(following.length && (!removeEmptyList || following.some(node => !isTrivia(node)))) {
      const continuation = this.editor.features.manipulation.cloneSplitContinuation(list)
      this.prepareSplitContinuation(list, continuation, following)
      if(this.freeformListRoot(list)) clearInlinePlacement(continuation)
      continuation.append(...following)
      last.append(continuation)
    }
    // Separate authored sublists can follow this list at the same depth.
    // They remain after the lifted items, just like trailing items in a list.
    if(list.parentElement === owner) {
      const trailing: ChildNode[] = []
      for(let node = list.nextSibling; node; node = node.nextSibling) {
        if(isElement(node) && node.matches(listSelector) && !atomicEditingContainer(node, this.editor.schema)
          || isTrivia(node)) trailing.push(node)
        else break
      }
      if(trailing.some(node => isElement(node) && node.matches(listSelector))) last.append(...trailing)
    }
    owner.after(...items)
    if(!list.childNodes.length || removeEmptyList && Array.from(list.childNodes).every(isTrivia)) {
      list.replaceWith(...Array.from(list.childNodes))
    }
    return true
  }

  private outdentItem(item: HTMLElement, removeEmptyList = false) {
    const restore = this.captureItemSelection([item])
    if(this.outdentItems([item], removeEmptyList)) restore()
  }

  /** Reparenting invalidates parent-offset ranges in native selections. Keep
   * text endpoints when possible and reconstruct structural ranges by identity. */
  private captureItemSelection(items: HTMLElement[]) {
    const selection = document.getSelection()
    const selected = $.selectedElements
    const anchor = selection?.anchorNode, focus = selection?.focusNode
    const anchorOffset = selection?.anchorOffset ?? 0, focusOffset = selection?.focusOffset ?? 0
    const backward = Boolean(selection?.rangeCount && (anchor !== selection.getRangeAt(0).startContainer
      || anchorOffset !== selection.getRangeAt(0).startOffset))
    return () => {
      if(selected.length && selected.every(element => element.isConnected)) {
        selected.length === 1 ? $.selectElement(selected[0]) : $.selectElements(selected)
      }
      else if(selection && anchor?.isConnected && focus?.isConnected
        && items.some(item => item.contains(anchor)) && items.some(item => item.contains(focus))) {
        const length = (node: Node) => isText(node) ? node.length : node.childNodes.length
        selection.setBaseAndExtent(anchor, Math.min(anchorOffset, length(anchor)), focus, Math.min(focusOffset, length(focus)))
      }
      else {
        const first = items[0], last = items.at(-1)!
        if(!first.isConnected || !last.isConnected) return
        const start: [Node, number] = [first.parentNode!, Array.from(first.parentNode!.childNodes).indexOf(first)]
        const end: [Node, number] = [last.parentNode!, Array.from(last.parentNode!.childNodes).indexOf(last) + 1]
        backward ? $.selectRange(...end, ...start) : $.selectRange(...start, ...end)
      }
    }
  }

  private moveBackwardFromVirtual(point: ListPoint) {
    const before = this.itemsBefore(point).at(-1)
    if(before) {
      $.move(before, -1)
    }
    else if(!this.directItems(point.list).length) {
      this.advanceVirtualItem(point)
    }
  }

  private moveForwardFromVirtual(point: ListPoint) {
    const after = Array.from(point.list.childNodes)
      .slice(point.offset)
      .find(node => isElement(node) && node.matches(listItemSelector))
    if(after) $.move(after)
  }

  private createList(type: ListType) {
    const list = document.createElement(type)
    if(type !== "dl") list.append(document.createElement("li"))
    return list
  }

  insertList(type: ListType) {
    if(this.editor.features.manipulation.convertInsertion(type)) {
      this.syncVirtualMarker()
      return this.activeList
    }
    const list = this.createList(type)
    this.editor.features.manipulation.insert(list, 0, false, (this.editor.features.canvas.active || this.editor.features.slides.active) || undefined)
    if(list.isConnected) $.move(list.firstElementChild ?? list)
    this.syncVirtualMarker()
    return list
  }

  toggleList(type: ListType) {
    const list = this.activeList
    if(list) {
      const point = this.virtualPoint
      if(list.localName === type && this.freeformListRoot(list)) return
      if(list.localName === type && point?.list === list) this.advanceVirtualItem(point)
      else if(list.localName === type) this.unwrapSelectedItems(list)
      else this.changeListType(list, type)
      this.syncVirtualMarker()
      return
    }

    const blocks = this.selectedTextBlocks()
    if(blocks.length) {
      if(blocks.length === 1 && this.isEmptyTextBlock(blocks[0])
        && !(cloneWithoutEditorMarkers(blocks[0], false) as Element).attributes.length) {
        const list = this.createList(type)
        blocks[0].replaceWith(list)
        $.move(list.firstElementChild ?? list)
      }
      else {
        this.wrapTextBlocks(blocks, type)
      }
    }
    else {
      this.insertList(type)
    }
    this.syncVirtualMarker()
  }

  /** Convert a single existing list without extracting or rebuilding its contents. */
  convertActiveList(type: "ul" | "ol", style?: string) {
    const selection = document.getSelection()
    if(!selection?.rangeCount || $.isMultiElementSelection) return false
    const range = selection.getRangeAt(0)
    const selected = $.selectedElement
    const isSeparator = (node: Node) => node.nodeType === Node.COMMENT_NODE || isText(node) && !node.data.trim()
    const nextContent = (node: ChildNode | null) => {
      while(node && isSeparator(node)) node = node.nextSibling
      return node
    }
    const atStart = range.collapsed ? null : nextContent(range.startContainer.childNodes.item(range.startOffset))
    const target = selected?.matches(listSelector) ? selected
      : isElement(atStart) && atStart.matches(listSelector) ? atStart
      : (selected ?? getContainer(range.startContainer))?.closest(listSelector)
    const list = target as HTMLElement | null
    if(!list?.isConnected || list.namespaceURI !== "http://www.w3.org/1999/xhtml"
      || atomicEditingContainer(list, this.editor.schema)
      || atomicEditingContainer(range.startContainer, this.editor.schema)
      || atomicEditingContainer(range.endContainer, this.editor.schema)
      || selected && atomicEditingContainer(selected, this.editor.schema)) return false

    let trailingParagraph: HTMLParagraphElement | null = null
    if(selected !== list) {
      const startInside = list.contains(range.startContainer), endInside = list.contains(range.endContainer)
      if(!startInside && atStart !== list) return false
      if(!endInside) {
        // A drag through the last item can end at the parent gap or on the
        // browser's empty line after the list. Neither is another list item.
        const parent = list.parentNode!
        if(range.endContainer === parent) {
          const children = Array.from(parent.childNodes), afterList = children.indexOf(list) + 1
          if(range.endOffset < afterList) return false
          const crossed = children.slice(afterList, range.endOffset).filter(node => !isSeparator(node))
          if(crossed.length > 1) return false
          if(crossed.length) {
            if(!this.isPlainEmptyParagraph(crossed[0])) return false
            trailingParagraph = crossed[0]
          }
        }
        else {
          const next = nextContent(list.nextSibling)
          if(!this.isPlainEmptyParagraph(next) || !next.contains(range.endContainer)) return false
          trailingParagraph = next
        }
      }
      if(list.localName !== type && (!startInside || !endInside)) {
        const start: [Node, number] = startInside ? [range.startContainer, range.startOffset] : [list, 0]
        const end: [Node, number] = endInside ? [range.endContainer, range.endOffset] : [list, list.childNodes.length]
        if($.isBackwards) selection.setBaseAndExtent(...end, ...start)
        else selection.setBaseAndExtent(...start, ...end)
      }
    }

    const result = list.localName !== type ? this.changeListType(list, type) : list
    if(result !== list) trailingParagraph?.remove()
    if(style !== undefined) this.applyListStyle(result, style)
    else if(type === "ol") {
      result.style.listStyleType = "decimal"
      result.style.listStyleImage = "none"
    }
    this.syncVirtualMarker()
    return true
  }

  private isPlainEmptyParagraph(node: Node | null): node is HTMLParagraphElement {
    return node instanceof HTMLParagraphElement && this.isEmptyTextBlock(node)
      && !(cloneWithoutEditorMarkers(node, false) as Element).attributes.length
      && node.children.length <= 1 && Array.from(node.childNodes).every(child =>
        isText(child) || isElement(child) && child.localName === "br"
          && !(cloneWithoutEditorMarkers(child, false) as Element).attributes.length)
  }

  setListStyle(type: ListType, style: string) {
    if((type === "ul" || type === "ol") && this.convertActiveList(type, style)) return
    if(this.activeList?.localName !== type) this.toggleList(type)
    const list = this.activeList
    if(list?.localName === type) this.applyListStyle(list, style)
  }

  private applyListStyle(list: HTMLElement, style: string) {
    list.style.listStyleType = style
    const image = getComputedStyle(list).listStyleImage
    if(list.style.listStyleImage && list.style.listStyleImage !== "none" || image && image !== "none") {
      list.style.listStyleImage = "none"
    }
  }

  setListType(type: "ul" | "ol", selectionTypes: ElementSelectionType[]) {
    if(type !== "ul" && type !== "ol") throw new TypeError("Unsupported list type")
    const lists = [...new Set(selectionTypes.filter(scope => scope.namespaceURI === "http://www.w3.org/1999/xhtml"
      && (scope.localName === "ul" || scope.localName === "ol"))
      .flatMap(scope => this.editor.features.manipulation.selectedElementsOfType(scope)))]
    const selected = $.selectedElements
    const replacements = new Map<Element, Element>()
    for(const list of lists) {
      if(list.isConnected && list.localName !== type) replacements.set(list, this.changeListType(list as HTMLElement, type))
    }
    if(selected.length > 1 && replacements.size) {
      $.selectElements(selected.map(element => replacements.get(element) ?? element).filter(element => element.isConnected))
    }
    this.syncVirtualMarker()
    return replacements.size
  }

  setOrderedListAttribute(name: "start" | "reversed" | "type", value: string | null) {
    const list = this.activeList
    if(list?.localName !== "ol") return
    if(name === "start") {
      if(value !== null && value !== "" && !/^-?\d+$/.test(value)) throw new TypeError("List start must be an integer")
      if(value === null || value === "") list.removeAttribute("start")
      else list.setAttribute("start", value)
      return
    }
    if(name === "reversed") {
      if(value === null) list.removeAttribute("reversed")
      else list.setAttribute("reversed", "")
      return
    }
    if(value !== null && value !== "" && !["1", "a", "A", "i", "I"].includes(value)) {
      throw new TypeError("Unsupported ordered-list numbering type")
    }
    if(value === null || value === "") list.removeAttribute("type")
    else list.setAttribute("type", value)
  }

  setOrderedListItemValue(value: string | null) {
    const list = this.activeList
    const item = this.activeItem()
    if(list?.localName !== "ol" || item?.localName !== "li" || item.parentElement !== list) return
    if(value !== null && value !== "" && !/^-?\d+$/.test(value)) throw new TypeError("List item value must be an integer")
    if(value === null || value === "") item.removeAttribute("value")
    else item.setAttribute("value", value)
  }

  insertDetails() {
    if(this.editor.features.manipulation.convertInsertion("details")) return
    const details = document.createElement("details")
    const summary = document.createElement("summary")
    details.append(summary)
    if(!$.range.collapsed) {
      details.append($.slice)
      details.open = true
    }
    this.ensureDetailsBody(details)
    this.editor.features.manipulation.insert(details, 0, false, (this.editor.features.canvas.active || this.editor.features.slides.active) || undefined)
    if(details.isConnected) $.move(summary)
  }

  /** Repair disclosure summaries and empty bodies at editing boundaries.
   * Widget internals own their structure. */
  ensureDetailsSummaries(roots: Iterable<Element> = [document.body]) {
    const disclosures = new Set<Element>()
    for(const root of roots) {
      const ancestor = root.closest("details:not([is])")
      if(ancestor) disclosures.add(ancestor)
      root.querySelectorAll("details:not([is])").forEach(details => disclosures.add(details))
    }
    for(const details of disclosures) {
      if(!document.body.contains(details)) continue
      if(details.namespaceURI !== "http://www.w3.org/1999/xhtml") continue
      if(atomicEditingContainer(details, this.editor.schema)) continue
      const summary = details.querySelector(":scope > summary") ?? document.createElement("summary")
      if(details.firstElementChild !== summary) details.prepend(summary)
      this.ensureDetailsBody(details)
    }
  }

  /** Give empty disclosures an editable body without changing authored content. */
  ensureDetailsBodyContent() {
    for(const details of document.body.querySelectorAll("details:not([is])")) {
      if(details.namespaceURI !== "http://www.w3.org/1999/xhtml" || atomicEditingContainer(details, this.editor.schema)) continue
      this.ensureDetailsBody(details)
    }
  }

  private ensureDetailsBody(details: Element) {
    if(Array.from(details.childNodes).some(node =>
      isElement(node) && !node.matches("summary") || isText(node) && Boolean(node.data.trim()))) return null
    const paragraph = details.ownerDocument.createElement("p")
    details.append(paragraph)
    return paragraph
  }

  /** Opening follows editing intent, not just pointer activation: any
   * selection whose editing target is inside DETAILS opens it. SUMMARY is the
   * exception so its text can be edited while the disclosure remains closed. */
  private openSelectedDetails() {
    const selection = document.getSelection()
    if(!selection?.anchorNode || !selection.focusNode) return
    const selected = $.selectedElement
    if(selected?.matches("details")) return
    const target = selected ?? getContainer(selection.anchorNode)
    if(!isElement(target)) return
    const details = (target.matches("details") ? target : target.closest("details")) as HTMLDetailsElement | null
    if(!details) return
    if(target.matches("summary") && target.parentElement === details) return
    const anchorSummary = getContainer(selection.anchorNode).closest("summary")
    const focusSummary = getContainer(selection.focusNode).closest("summary")
    if(anchorSummary && anchorSummary === focusSummary && anchorSummary.parentElement === details) return
    details.open = true
    this.focusEmptyDetails(details)
  }

  private detailsSummary(event: MouseEvent) {
    if(!isElement(event.target)) return null
    const summary = event.target.closest("summary") as HTMLElement | null
    return summary?.parentElement?.localName === "details"
      && summary.parentElement.querySelector(":scope > summary") === summary ? summary : null
  }

  isDetailsToggleInteraction(event: MouseEvent) {
    return Boolean(this.detailsToggleSummary(event))
  }

  /** Resolve the disclosure hit area from the current DOM and theme for both
   * pointerdown (selection prevention) and click (activation). */
  private detailsToggleSummary(event: MouseEvent) {
    const summary = this.detailsSummary(event)
    if(!summary) return null
    // Keyboard and assistive activation has no pointer position.
    if(event.type === "click" && event.detail === 0 && event.clientX === 0 && event.clientY === 0) return summary
    const box = this.editor.features.transformation.boxGeometry(summary, false)
    const {matrix, rect, corners: [origin]} = box
    const {width, height} = matrix.is2D ? box : rect
    const {x, y} = matrix.is2D
      ? matrix.inverse().transformPoint({x: event.clientX - origin.x, y: event.clientY - origin.y})
      : {x: event.clientX - rect.left, y: event.clientY - rect.top}
    if(!(y >= 0 && y <= height)) return null
    const style = getComputedStyle(summary)
    const icon = getComputedStyle(summary, "::after")
    const hasChevron = icon.display !== "none" && icon.backgroundImage && icon.backgroundImage !== "none"
    const positionedMarker = hasChevron && icon.position === "absolute"
    const floatedMarker = hasChevron && (icon.cssFloat === "left" || icon.cssFloat === "right")
    const pixels = (value: string) => Number.parseFloat(value) || 0
    if(positionedMarker) {
      const top = pixels(style.borderTopWidth) + pixels(icon.top)
      if(y < top || y > top + pixels(icon.height)) return null
    }
    // The native triangle occupies roughly one em. Keep this deliberately
    // narrower than the summary's text inset so clicking its first character
    // cannot be mistaken for disclosure-marker activation.
    const markerHitWidth = positionedMarker || floatedMarker ? pixels(icon.width)
      : Math.max(16, pixels(style.fontSize) * 1.125 || 18)
    const onRight = positionedMarker ? style.direction !== "rtl"
      : floatedMarker ? icon.cssFloat === "right" : style.direction === "rtl"
    const edge = onRight
      ? width - pixels(style.borderRightWidth) - pixels(positionedMarker ? icon.right : style.paddingRight)
      : pixels(style.borderLeftWidth) + pixels(positionedMarker ? icon.left : style.paddingLeft)
    const distance = onRight ? edge - x : x - edge
    return distance >= 0 && distance <= markerHitWidth ? summary : null
  }

  /** SUMMARY text remains editable. Disclosure activation is handled here so
   * it never starts text selection and an empty body gets an editing point. */
  private handleDetailsClick(event: MouseEvent) {
    if(event.defaultPrevented || event.button !== 0 || !this.detailsSummary(event)) return
    event.preventDefault()
    const summary = this.detailsToggleSummary(event)
    if(!summary) return
    const details = summary.parentElement as HTMLDetailsElement
    details.open = !details.open
    if(details.open) this.focusDetailsContent(details)
    else $.move(summary, -1)
    this.editor.features.selection.selectDropRange($.range)
  }

  private focusDetailsContent(details: HTMLDetailsElement) {
    this.focusEmptyDetails(details)
    const first = Array.from(details.childNodes).find(node => isElement(node) && !node.matches("summary")
      || isText(node) && Boolean(node.data.trim()))
    if(!first) return
    if(isText(first) || isElement(first) && !atomicEditingContainer(first, this.editor.schema)
      && (this.editor.features.manipulation.isTextBlock(first) || this.editor.schema.isPhrasing(first))) $.move(first)
    else if(isElement(first)) $.selectGap(first, "before")
  }

  private enterFromSummaryEnd() {
    const selection = document.getSelection()
    const anchor = selection?.anchorNode
    if(!selection?.isCollapsed || !anchor || !selection.focusNode
      || atomicEditingContainer(anchor, this.editor.schema)) return false
    const summary = getContainer(anchor).closest("summary")
    const details = summary?.parentElement as HTMLDetailsElement | null
    if(!summary || details?.localName !== "details" || details.namespaceURI !== "http://www.w3.org/1999/xhtml"
      || details.hasAttribute("is") || !document.body.contains(details) || !summary.contains(selection.focusNode)
      || !isCaretAtBoundary(summary, "end")) return false
    this.editor.features.mark.finishAutomaticLinkBeforeBreak()
    this.ensureDetailsBody(details)
    details.open = true
    const first = Array.from(details.childNodes).find(node =>
      isText(node) && Boolean(node.data.trim()) || isElement(node) && !node.matches("summary"))
    if(isText(first)) $.move(first)
    else if(isElement(first)) {
      let target: Node = first
      while(isElement(target) && !atomicEditingContainer(target, this.editor.schema)
        && !target.localName.includes("-") && !target.hasAttribute("is") && !this.isEmptyTextBlock(target)) {
        const child = Array.from(target.childNodes).find(node => isText(node) && Boolean(node.data)
          || isElement(node))
        if(!child) break
        target = child
      }
      if(isText(target) || isElement(target) && !atomicEditingContainer(target, this.editor.schema)
        && (this.editor.features.manipulation.isTextBlock(target) || isMarkElement(target))) $.move(target)
      else if(isElement(target)) $.selectElement(target)
    }
    return true
  }

  private focusEmptyDetails(details: HTMLDetailsElement) {
    const summary = details.querySelector(":scope > summary")
    if(!details.isConnected || !details.open || !summary) return
    const paragraph = this.ensureDetailsBody(details)
    if(paragraph) $.move(paragraph)
  }

  private isEmptyTextBlock(block: Element) {
    return !block.textContent?.replace(/\u200B/g, "").trim()
      && Array.from(block.children).every(child => child.matches("br"))
  }

  /** A later empty paragraph exits DETAILS; the first remains its content. */
  private liftLaterEmptyDetailsParagraph() {
    const selection = document.getSelection()
    if(!selection?.anchorNode) return false
    const selected = $.selectedElement
    const container = getContainer(selection.anchorNode)
    const paragraph = selected?.matches("p") ? selected
      : selection.isCollapsed ? container.matches("p") ? container : container.closest("p") : null
    const details = paragraph?.parentElement
    if(!paragraph || details?.localName !== "details" || details.namespaceURI !== "http://www.w3.org/1999/xhtml"
      || details.hasAttribute("is") || atomicEditingContainer(paragraph, this.editor.schema)
      || !this.isEmptyTextBlock(paragraph) || Array.from(paragraph.childNodes).some(node =>
        !isText(node) && !(isElement(node) && node.matches("br")))) return false
    const first = Array.from(details.children).find(child => child.matches("p"))
    if(first === paragraph) return false
    details.after(paragraph)
    $.move(paragraph)
    return true
  }

  private splitSelectedDetailsParagraph() {
    const paragraph = $.selectedElement
    const details = paragraph?.parentElement
    if(!paragraph?.matches("p") || details?.localName !== "details" || details.namespaceURI !== "http://www.w3.org/1999/xhtml"
      || details.hasAttribute("is") || atomicEditingContainer(paragraph, this.editor.schema)) return false
    $.move(paragraph)
    this.editor.features.manipulation.insert(undefined, 0)
    return true
  }

  private selectedTextBlocks() {
    const selection = document.getSelection()
    if(!selection?.rangeCount || !selection.anchorNode) return []
    const range = selection.getRangeAt(0)
    const flowRoot = editingFlowRoot(range.startContainer)
    const isTextBlock = (element: Element) => element !== document.body
      && !element.matches(`${listSelector}, ${listItemSelector}, details`)
      && this.editor.schema.isBlock(element)

    if(selection.isCollapsed) {
      let element: Element | null = getContainer(selection.anchorNode)
      if(!isElement(element)) return []
      while(element && element !== document.body) {
        if(isTextBlock(element)) return [element as HTMLElement]
        element = element.parentElement
      }
      return []
    }

    const candidates = Array.from(document.body.querySelectorAll("*"))
      .filter(element => {
        if(!$.includesNode(element) || editingFlowRoot(element) !== flowRoot || !isTextBlock(element) || element.closest(listSelector)) return false
        try {
          return range.intersectsNode(element)
        }
        catch {
          return false
        }
      })
    return candidates.filter(candidate => !candidates.some(other => other !== candidate && candidate.contains(other))) as HTMLElement[]
  }

  /** List conversion keeps heading content as paragraphs. Widget internals
   * remain owned by the widget, including headings in its light DOM. */
  prepareItemContent(root: Element) {
    const headings = [root, ...Array.from(root.querySelectorAll("h1, h2, h3, h4, h5, h6"))]
      .filter(element => element.matches("h1, h2, h3, h4, h5, h6"))
    let result = root
    for(const heading of headings) {
      let atomic = false
      for(let ancestor: Element | null = heading; ancestor; ancestor = ancestor.parentElement) {
        if(Boolean(isAtomicEditingElement(ancestor, this.editor.schema))) { atomic = true; break }
        if(ancestor === root) break
      }
      if(atomic) continue
      const paragraph = heading.ownerDocument.createElement("p")
      const authored = cloneWithoutEditorMarkers(heading, false) as Element
      for(const attribute of Array.from(authored.attributes)) {
        paragraph.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
      }
      paragraph.append(...Array.from(heading.childNodes))
      heading.replaceWith(paragraph)
      if(heading === root) result = paragraph
    }
    return result
  }

  /** Move an ordinary paragraph's attributes and children onto its new item. */
  appendItemContent(item: Element, root: Element) {
    if(root.localName === "p" && root.namespaceURI === "http://www.w3.org/1999/xhtml"
      && !Boolean(isAtomicEditingElement(root, this.editor.schema))) {
      const authored = cloneWithoutEditorMarkers(root, false) as Element
      for(const attribute of Array.from(authored.attributes)) {
        item.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
      }
      item.append(...Array.from(root.childNodes))
      root.remove()
    }
    else item.append(this.prepareItemContent(root))
  }

  private wrapTextBlocks(blocks: HTMLElement[], type: ListType) {
    const runs: HTMLElement[][] = []
    blocks.forEach(block => {
      const run = runs.at(-1)
      const previous = run?.at(-1)
      if(previous?.parentElement === block.parentElement && previous.nextElementSibling === block) run!.push(block)
      else runs.push([block])
    })
    const lists = runs.map(run => {
      const list = document.createElement(type)
      run[0].before(list)
      run.forEach((block, index) => {
        const item = document.createElement(type === "dl" ? index % 2 ? "dd" : "dt" : "li")
        list.append(item)
        this.appendItemContent(item, block)
      })
      return list
    })
    const first = lists[0]?.firstElementChild
    const lastList = lists.at(-1)
    if(first && lastList) {
      if(lists.length === 1) $.selectRange(lastList, 0, lastList, lastList.childNodes.length)
      else $.selectElement(first)
    }
  }

  private changeListType(list: HTMLElement, type: ListType) {
    const replacement = document.createElement(type)
    const selection = document.getSelection()
    const selectedElement = $.selectedElement
    const anchor = selection?.anchorNode ?? null
    const focus = selection?.focusNode ?? null
    const anchorOffset = selection?.anchorOffset ?? 0
    const focusOffset = selection?.focusOffset ?? 0
    const replacements = new Map<Node, Node>([[list, replacement]])
    Array.from(list.attributes).forEach(attribute => replacement.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value))
    replacement.style.removeProperty("list-style-type")
    if(!replacement.getAttribute("style")) replacement.removeAttribute("style")

    let descriptionIndex = 0
    for(const child of Array.from(list.childNodes)) {
      if(isElement(child) && child.matches(listItemSelector)) {
        const targetTag = type === "dl" ? descriptionIndex++ % 2 ? "dd" : "dt" : "li"
        if(child.localName !== targetTag) {
          const item = document.createElement(targetTag)
          Array.from(child.attributes).forEach(attribute => item.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value))
          item.append(...Array.from(child.childNodes))
          replacements.set(child, item)
          child.replaceWith(item)
          replacement.append(item)
        }
        else {
          replacement.append(child)
        }
      }
      else {
        replacement.append(child)
      }
    }
    list.replaceWith(replacement)
    const mappedSelected = selectedElement ? replacements.get(selectedElement) : null
    if(isElement(mappedSelected)) {
      $.selectElement(mappedSelected)
      return replacement
    }
    const mappedAnchor = anchor?.isConnected ? anchor : anchor ? replacements.get(anchor) : null
    const mappedFocus = focus?.isConnected ? focus : focus ? replacements.get(focus) : null
    if(selection && mappedAnchor && mappedFocus) {
      const clamp = (node: Node, offset: number) => Math.min(
        offset,
        node instanceof Text ? node.length : node.childNodes.length,
      )
      selection.setBaseAndExtent(
        mappedAnchor, clamp(mappedAnchor, anchorOffset),
        mappedFocus, clamp(mappedFocus, focusOffset),
      )
    }
    else {
      $.move(replacement)
    }
    return replacement
  }

  /** Convert the selected items of one list when the paragraph ribbon is used. */
  unwrapSelectionToParagraphs() {
    const selection = document.getSelection()
    if(!selection?.rangeCount) return false
    const range = selection.getRangeAt(0)
    const selectedElement = this.editor.features.selection.captureSelectedElement ?? $.selectedElement
    const common = isElement(range.commonAncestorContainer) ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement
    const startElement = getContainer(range.startContainer)
    const separator = (node: Node) => node.nodeType === Node.COMMENT_NODE || isText(node) && !node.data.trim()
    const startChild = Array.from(range.startContainer.childNodes).slice(range.startOffset).find(node => !separator(node))
    const list = selectedElement?.matches(listSelector) ? selectedElement as HTMLElement
      : (this.activeItem()?.parentElement ?? startElement.closest(listSelector) ?? common?.closest(listSelector)
        ?? (isElement(startChild) && startChild.matches(listSelector) ? startChild : null)) as HTMLElement | null
    if(!list?.isConnected || !list.matches(listSelector) || atomicEditingContainer(list, this.editor.schema)) return false
    if(this.freeformListRoot(list)) return true
    const selectsList = selectedElement === list
    if(!selectsList) {
      const parent = list.parentNode!
      const children = Array.from(parent.childNodes), index = children.indexOf(list)
      const startInside = list.contains(range.startContainer)
      const startAtList = range.startContainer === parent && range.startOffset <= index
        && children.slice(range.startOffset, index).every(separator)
      const endInside = list.contains(range.endContainer)
      const endAfterList = range.endContainer === parent && range.endOffset > index
        && children.slice(index + 1, range.endOffset).every(separator)
      const next = children.slice(index + 1).find(node => !separator(node))
      const endInEmptyParagraph = next !== undefined && this.isPlainEmptyParagraph(next) && next.contains(range.endContainer)
      if((!startInside && !startAtList) || (!endInside && !endAfterList && !endInEmptyParagraph)) return false
    }
    const selected = selectsList ? this.directItems(list) : this.selectedItems().filter(item => item.parentElement === list)
    if(!selected.length) {
      // A range in the list that does not cover an item must not fall back to
      // generic insertion, which would replace its selected content.
      if(this.directItems(list).length || list.childNodes.length) return true
      const paragraph = document.createElement("p")
      for(const attribute of Array.from((cloneWithoutEditorMarkers(list, false) as Element).attributes)) {
        paragraph.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
      }
      list.replaceWith(paragraph)
      $.move(paragraph)
    }
    else this.unwrapSelectedItems(list, selected, selectsList)
    this.syncVirtualMarker()
    return true
  }

  private unwrapSelectedItems(list: HTMLElement, selected = this.selectedItems().filter(item => item.parentElement === list), wholeList = false) {
    if(!selected.length) return
    const selection = document.getSelection()
    const collapsed = selection?.isCollapsed
    const anchor = selection?.anchorNode, focus = selection?.focusNode
    const anchorOffset = selection?.anchorOffset ?? 0, focusOffset = selection?.focusOffset ?? 0
    const children = Array.from(list.childNodes)
    const indexes = selected.map(item => children.indexOf(item))
    const firstIndex = wholeList ? 0 : Math.min(...indexes)
    const lastIndex = wholeList ? children.length - 1 : Math.max(...indexes)
    const before = children.slice(0, firstIndex)
    const chosen = children.slice(firstIndex, lastIndex + 1)
    const after = children.slice(lastIndex + 1)
    const replacement: Node[] = []
    const right = after.length ? before.length
      ? this.editor.features.manipulation.cloneSplitContinuation(list)
      : cloneWithoutEditorMarkers(list, false) as HTMLElement : null
    if(right) {
      this.prepareSplitContinuation(list, right, after)
      if(!before.length && list.hasAttribute("id")) right.setAttribute("id", list.id)
    }
    if(before.length) {
      const left = cloneWithoutEditorMarkers(list, false) as HTMLElement
      left.append(...before)
      replacement.push(left)
    }
    const unwrapped = chosen.flatMap(node => isElement(node) && node.matches(listItemSelector)
      ? this.itemToBlocks(node as HTMLElement)
      : [node])
    replacement.push(...unwrapped)
    if(wholeList) {
      const first = replacement.find(isElement)
      if(first) for(const attribute of Array.from((cloneWithoutEditorMarkers(list, false) as Element).attributes)) {
        if(!first.hasAttributeNS(attribute.namespaceURI, attribute.localName)) {
          first.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
        }
      }
    }
    if(right) {
      right.append(...after)
      replacement.push(right)
    }
    list.replaceWith(...replacement)
    if(selection && anchor?.isConnected && focus?.isConnected && list.contains(anchor) === false && list.contains(focus) === false
      && !wholeList && anchor !== list && focus !== list) {
      const clamp = (node: Node, offset: number) => Math.min(offset, node instanceof Text ? node.length : node.childNodes.length)
      selection.setBaseAndExtent(anchor, clamp(anchor, anchorOffset), focus, clamp(focus, focusOffset))
    }
    else {
      const target = unwrapped.find(isElement)
      if(collapsed && target instanceof HTMLParagraphElement && this.isEmptyTextBlock(target)) $.move(target)
      else if(target) $.selectElement(target)
    }
  }

  private itemToBlocks(item: HTMLElement) {
    const result: Node[] = []
    let paragraph: HTMLParagraphElement | null = null
    const appendInline = (node: Node) => {
      paragraph ??= document.createElement("p")
      paragraph.append(node)
      if(!result.includes(paragraph)) result.push(paragraph)
    }
    for(const child of Array.from(item.childNodes)) {
      if(isElement(child) && !this.editor.schema.isPhrasing(child)
        && !isAtomicEditingElement(child, this.editor.schema)) {
        paragraph = null
        result.push(child)
      }
      else {
        appendInline(child)
      }
    }
    if(!result.length) result.push(document.createElement("p"))
    const first = result.find(isElement)
    if(first) {
      const authored = cloneWithoutEditorMarkers(item, false) as Element
      for(const attribute of Array.from(authored.attributes)) {
        if(!first.hasAttributeNS(attribute.namespaceURI, attribute.localName)) {
          first.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
        }
      }
    }
    item.remove()
    return result
  }
}
