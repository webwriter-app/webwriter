import {createAnchorPositioner} from "./anchor-positioning.js"
import type {DistributionControls} from "./components/distribution-controls"
import {localDistributionInstruction, readDistributionConfigs} from "./distribution-dom"
import {encodeDistributionConfig} from "./distribution.js"
import {hasPresentationState} from "./presentation-state.js"
import type {DistributionConfig} from "./distribution.js"
import {fixedClientX, setPart, supportsBoxAnchors} from "./utility"
import eyeOff from "@tabler/icons/outline/eye-off.svg?raw"

const markerPart = "distribution-permission-marker"
// The left column sits half a hexagon below the right.
const tiledHeight = 3 * 24 + 12
const singleColumnHeight = 6 * 26
// The frame has a 2px outline and a 2px outline offset.
const markerOffset = "4px"
const markerPosition = `
  left: max(0px, anchor(left) - ${markerOffset});
  right: max(0px, anchor(right) - ${markerOffset});
  top: anchor(top);
  height: anchor-size(height);
  position-visibility: anchors-visible;
`
const panelPosition = `
  ${markerPosition}
  /* The controls inherit the original target. WebKit can lose an anchor
     chained through a fixed shadow part. */
  --ww-permission-left: calc(anchor(left) + ${markerOffset});
  --ww-permission-right: calc(anchor(right) + ${markerOffset});
  --ww-permission-top: anchor(top);
  --ww-permission-below: calc(anchor(bottom) + 14px);
  --ww-permission-x: max(2px, anchor(left) - ${markerOffset});
`
const markerStyles = `
  body::part(distribution-private-markers) {display: contents;}
  body::part(distribution-permission-region) {
    position: fixed;
    color: var(--sl-color-gray-400, #94a3b8);
    pointer-events: none;
    z-index: 2147483646;
  }
  body::part(${markerPart})::before, body::part(${markerPart})::after {
    content: "";
    position: absolute;
    top: -${markerOffset};
    bottom: -${markerOffset};
    width: 6px;
    border: 2px solid currentColor;
    border-right: 0;
    border-radius: 3px 0 0 3px;
  }
  body::part(${markerPart})::before {
    left: 0;
  }
  body::part(${markerPart})::after {
    right: 0;
    scale: -1 1;
  }
  /* Paint over the hover outline, but hit-test below its clickable border. */
  body::part(distribution-permission-bracket) {
    position: fixed;
    pointer-events: none;
    z-index: 2147483644;
  }
  body::part(distribution-permission-bracket)::before,
  body::part(distribution-permission-bracket)::after {
    content: "";
    position: absolute;
    top: -${markerOffset};
    bottom: -${markerOffset};
    width: 8px;
    pointer-events: auto;
    clip-path: polygon(0 0, 100% 0, 100% 4px, 4px 4px, 4px calc(100% - 4px),
      100% calc(100% - 4px), 100% 100%, 0 100%);
  }
  body::part(distribution-permission-bracket)::before {left: 0;}
  body::part(distribution-permission-bracket)::after {right: 0; scale: -1 1;}
  body::part(distribution-permission-selected) {
    color: var(--sl-color-primary-400, #38bdf8);
  }
  body::part(distribution-private-icon) {
    position: absolute;
    right: calc(100% + 3px);
    top: min(3px, 50% - 8px);
    width: 16px;
    height: 16px;
    color: inherit;
    pointer-events: none;
  }
  /* Measure both gutters against the live frame. Position tries alone can
     keep a narrow fallback after the viewport grows again. */
  body::part(distribution-left-space), body::part(distribution-right-space) {
    position: fixed;
    position-anchor: inherit;
    top: 0;
  }
  body::part(distribution-left-space) {
    container: ww-permissions-left / inline-size;
    left: 0;
    right: var(--ww-permission-left);
  }
  body::part(distribution-right-space) {
    container: ww-permissions-right / inline-size;
    left: var(--ww-permission-right);
    right: 0;
  }
  body::part(distribution-permission-buttons) {
    position: fixed;
    position-anchor: inherit;
    width: 49px;
    /* The flat top follows the dotted outline. The sloped corner
       leaves room for the round lock above the rightmost point. */
    right: calc(var(--ww-permission-left) + 3px);
    top: clamp(2px, var(--ww-permission-top) - 3px, 100% - ${tiledHeight + 2}px);
    pointer-events: none;
  }
  @container ww-permissions-left (width < 52px) {
    body::part(distribution-permission-buttons) {
      right: auto;
      left: calc(var(--ww-permission-right) + 8px);
    }
    @container ww-permissions-right (width < 57px) {
      body::part(distribution-permission-buttons) {
        width: 24px;
        left: auto;
        right: min(calc(var(--ww-permission-left) + 5px), 100% - 24px);
        /* The upright hexagon's tip sits 1px inside the button. */
        top: clamp(2px, var(--ww-permission-top) - ${markerOffset}, 100% - ${singleColumnHeight + 2}px);
      }
    }
  }
  @container ww-permissions-left (width < 28px) {
    @container ww-permissions-right (28px <= width < 57px) {
      body::part(distribution-permission-buttons) {
        right: auto;
        left: calc(var(--ww-permission-right) + 4px);
      }
    }
    /* A full-width element has no side gutter. Use the shorter layout
       below or above its frame, clear of the selection handles. */
    @container ww-permissions-right (width < 28px) {
      body::part(distribution-permission-buttons) {
        width: 49px;
        right: auto;
        left: var(--ww-permission-x);
        top: var(--ww-permission-below);
        position-try-fallbacks: flip-block, --ww-permissions-edge;
      }
    }
  }
  @position-try --ww-permissions-edge {
    top: clamp(2px, var(--ww-permission-top) + 14px, 100% - ${tiledHeight + 2}px);
  }
  @media print {
    body::part(distribution-permission-region), body::part(distribution-permission-bracket) {display: none;}
  }
`

interface PermissionEditor {
  append: (layer: HTMLElement) => void
  buttons: DistributionControls
  toggle: HTMLButtonElement
  readonly closeLabel: string
  selected: () => Element | null
  update: (target: Element | null) => void
}

function changesPermissions(config: DistributionConfig, inherited?: DistributionConfig) {
  const permissions = inherited?.permissions ?? []
  if(config.permissions.length !== permissions.length || config.permissions.some(key => !permissions.includes(key))) return true
  if(!config.permissions.includes("insert")) return false
  const additions = inherited?.add ?? []
  return config.add.length !== additions.length || config.add.some(item => !additions.includes(item))
}

/** Editing shows local permission changes. Author previews only mark private content. */
export function observeDistributionRegions(root: Document, editor?: PermissionEditor) {
  const view = root.defaultView!
  const anchors = createAnchorPositioner(root)
  const markers = new Map<Element, HTMLElement>()
  const measuredMarkers = new Map<Element, HTMLElement>()
  const layer = root.createElement("div")
  layer.setAttribute("part", "distribution-private-markers")
  let panel: Element
  if(editor) {
    panel = root.createElement("span")
    panel.setAttribute("part", "distribution-left-space")
    const right = root.createElement("span")
    right.setAttribute("part", "distribution-right-space")
    editor.buttons.setAttribute("part", "distribution-permission-buttons")
    right.append(editor.buttons)
    panel.append(right)
  }
  else {
    layer.setAttribute("aria-hidden", "true")
    const template = root.createElement("template")
    template.innerHTML = eyeOff
    panel = template.content.firstElementChild!
    panel.setAttribute("part", "distribution-private-icon")
  }
  const hover = new view.AbortController()
  const owners = new WeakMap<Element, Element>()
  const hits = new WeakMap<Element, HTMLElement>()
  let active: Element | null = null
  let selected: Element | null = null
  let hovered: Element | null = null
  // A click can open a default element or collapse an automatically opened panel.
  let expanded: boolean | undefined
  let dismiss: number | undefined
  const marked = (element: Element | null) => element && markers.get(element)?.matches(`[part~="${markerPart}"]`)
  const setPanel = (target: Element | null) => {
    if(target === active) return
    const previous = panel.parentElement
    panel.remove()
    if(previous && active && !marked(active)) removeMarker(active, previous)
    active = target
    editor?.update(target)
    if(!target) return
    const marker = ensureMarker(target)
    marker.append(panel)
  }
  const refreshSelection = () => {
    if(!editor) return
    const next = editor.selected()
    if(next !== selected) {
      const previous = selected && markers.get(selected)
      if(previous) setPart(previous, "distribution-permission-selected", false)
      selected = next
      expanded = undefined
    }
    const selectedMarker = selected && markers.get(selected)
    const isSelected = Boolean(selected && hasPresentationState(selected, "element-selected"))
    if(selectedMarker) setPart(selectedMarker, "distribution-permission-selected", isSelected)
    if(!marked(hovered)) hovered = null
    // Keep an automatically opened panel through edits, including a return
    // to inherited permissions. A new selection resets the visibility choice.
    if(expanded === undefined && isSelected && marked(selected)) expanded = true
    const target = hovered ?? (expanded ? selected : null)
    setPanel(target?.isConnected && known ? target : null)
    const open = Boolean(active && active === selected)
    editor.buttons.toggleAttribute("data-selected", Boolean(active && hasPresentationState(active, "element-selected")))
    if(editor.toggle.getAttribute("aria-expanded") !== String(open)) {
      editor.toggle.setAttribute("aria-expanded", String(open))
    }
    const title = open ? editor.closeLabel : editor.toggle.getAttribute("aria-label")!
    if(editor.toggle.title !== title) editor.toggle.title = title
    setPart(editor.toggle, "transform-overlay-permissions-open", open)
  }
  const clearHover = () => {
    view.clearTimeout(dismiss)
    dismiss = undefined
    if(!hovered || editor?.buttons.groupingOpen) return
    hovered = null
    refreshSelection()
  }
  const panelFocused = () => Boolean(editor?.buttons.shadowRoot?.activeElement)
  const leave = () => {
    if(!hovered || dismiss !== undefined) return
    dismiss = view.setTimeout(() => {
      dismiss = undefined
      if(!panelFocused()) clearHover()
    }, 220)
  }
  const keepHover = () => {
    view.clearTimeout(dismiss)
    dismiss = undefined
  }
  // Extend the padded toolbar to the nearest bracket edge. This is a hover
  // region only, so the selection border underneath still receives clicks.
  const inHoverArea = ({clientX: x, clientY: y}: PointerEvent) => {
    if(!hovered || !editor || !panel.parentElement) return false
    const buttons = editor.buttons.getBoundingClientRect()
    const frame = panel.parentElement.getBoundingClientRect()
    const padding = 6
    return x >= Math.min(buttons.left - padding, frame.right) && x <= Math.max(buttons.right + padding, frame.left)
      && y >= Math.min(buttons.top - padding, frame.bottom) && y <= Math.max(buttons.bottom + padding, frame.top)
  }
  const trackBracket = (event: Event) => {
    if(!markers.size || !(event instanceof PointerEvent) || event.buttons || event.pointerType === "touch") return
    const path = event.composedPath()
    const hit = path[0]
    if(!(hit instanceof Element)) return
    if(path.includes(panel) || editor?.buttons.groupingOpen) return keepHover()
    if(panelFocused()) return
    let target = owners.get(hit)
    // The wider selection hit area must keep receiving clicks when approaching
    // from inside. Hit-test the actual brackets underneath just on this band.
    if(hit.matches('[part~="hover-caret-selectable"]')) {
      const bracket = root.body.shadowRoot?.elementsFromPoint?.(event.clientX, event.clientY).find(element => owners.has(element))
      target = bracket && owners.get(bracket)
    }
    if(!target || !marked(target)) return inHoverArea(event) ? keepHover() : leave()
    keepHover()
    if(hovered === target) return
    hovered = target
    refreshSelection()
  }
  const listen = {capture: true, signal: hover.signal}
  if(editor) {
    const {toggle} = editor
    toggle.addEventListener("pointerdown", event => event.preventDefault(), listen)
    toggle.addEventListener("click", event => {
      event.stopPropagation()
      const target = editor.selected()
      if(!target?.isConnected || !known) return
      expanded = active !== target
      hovered = null
      refreshSelection()
      if(expanded && event.detail === 0 && toggle.matches(":focus-visible")) {
        view.queueMicrotask(() => editor.buttons.shadowRoot?.querySelector<HTMLButtonElement>(".permissions > button:not(:disabled)")?.focus({preventScroll: true}))
      }
    }, listen)
    root.addEventListener("keydown", event => {
      if(event.key !== "Escape" || !active) return
      event.preventDefault()
      event.stopPropagation()
      if(editor.buttons.groupingOpen) return editor.buttons.closePopup()
      if(panelFocused()) toggle.focus({preventScroll: true})
      if(active === selected) expanded = false
      hovered = null
      refreshSelection()
    }, listen)
    panel.addEventListener("focusout", leave, listen)
    // The gap and padding can be over document content outside the appendix.
    root.addEventListener("pointermove", trackBracket, listen)
    root.addEventListener("pointerover", trackBracket, listen)
    root.documentElement.addEventListener("pointerleave", clearHover, listen)
    // Moving focus from the size field back to the trigger also fires blur.
    // Only leaving the window should dismiss the entire hovered panel.
    view.addEventListener("blur", clearHover, {signal: hover.signal})
  }
  else {
    // The read-only author preview keeps its private-content indicator.
    root.addEventListener("pointerover", event => {
      for(let node = event.target instanceof Element ? event.target : null; node; node = node.parentElement) {
        if(marked(node)) return setPanel(node)
      }
    }, listen)
    root.addEventListener("pointerout", () => setPanel(null), listen)
  }
  let sheet: CSSStyleSheet | undefined
  let frame: number | undefined
  const updateMeasuredMarkers = () => {
    if(!measuredMarkers.size || frame !== undefined) return
    frame = view.requestAnimationFrame(() => {
      frame = undefined
      const positions = Array.from(measuredMarkers, ([target, marker]) => ({marker, box: target.getBoundingClientRect(),
        visibility: view.getComputedStyle(target).visibility}))
      for(const {marker, box, visibility} of positions) {
        const left = fixedClientX(box.left, root), right = fixedClientX(box.right, root)
        const style = {
          left: `max(0px, ${left}px - ${markerOffset})`,
          right: `max(0px, 100% - ${right}px - ${markerOffset})`,
          top: `${box.top}px`, height: `${box.height}px`, visibility,
        }
        Object.assign(marker.style, style)
        const hit = hits.get(marker)
        if(!hit) continue
        Object.assign(hit.style, style)
        // Keep the same container queries for measured and anchored frames.
        marker.style.setProperty("--ww-permission-left", `calc(100% - ${left}px + ${markerOffset})`)
        marker.style.setProperty("--ww-permission-right", `calc(${right}px + ${markerOffset})`)
        marker.style.setProperty("--ww-permission-top", style.top)
        marker.style.setProperty("--ww-permission-x", `max(2px, ${left}px - ${markerOffset})`)
        const below = box.bottom + 14
        const y = below + tiledHeight <= view.innerHeight ? below : box.top - 14 - tiledHeight
        marker.style.setProperty("--ww-permission-below", `clamp(2px, ${y}px, 100% - ${tiledHeight + 2}px)`)
      }
    })
  }
  const resize = new view.ResizeObserver(updateMeasuredMarkers)
  const geometryObserver = new view.MutationObserver(updateMeasuredMarkers)

  const ensureMarker = (target: Element) => {
    const existing = markers.get(target)
    if(existing) return existing
    const marker = root.createElement("span")
    marker.setAttribute("part", "distribution-permission-region")
    layer.append(marker)
    markers.set(target, marker)
    if(editor) {
      const hit = root.createElement("span")
      hit.hidden = true
      hit.setAttribute("aria-hidden", "true")
      layer.append(hit)
      owners.set(hit, target)
      hits.set(marker, hit)
    }
    // Inner SVG shapes have client bounds but lack a CSS anchor box.
    if(!supportsBoxAnchors() || (target as SVGElement).ownerSVGElement) {
      if(!measuredMarkers.size) {
        geometryObserver.observe(root, {childList: true, subtree: true, characterData: true, attributes: true})
        resize.observe(root.documentElement)
      }
      measuredMarkers.set(target, marker)
      resize.observe(target)
      updateMeasuredMarkers()
    }
    else anchors.bind(marker, target, editor ? panelPosition : markerPosition)
    return marker
  }
  const removeMarker = (target: Element, marker: HTMLElement) => {
    anchors.release(marker)
    if(measuredMarkers.delete(target)) {
      resize.unobserve(target)
      if(!measuredMarkers.size) {
        geometryObserver.disconnect()
        resize.disconnect()
      }
    }
    marker.remove()
    const hit = hits.get(marker)
    if(hit) { anchors.release(hit); hit.remove() }
    markers.delete(target)
  }

  // The policies of the last read, or null when it failed. A read visits
  // every element; `changesPolicies` decides from these whether a change to
  // the document can have altered them.
  let known: Map<Element, DistributionConfig> | null = null
  let knownOutsideTree = false
  const refresh = () => {
    const regions = new Set<Element>()
    known = null
    try {
      const configs = readDistributionConfigs(root)
      for(const [target, config] of configs) {
        if(!root.body.contains(target) || target === root.body) continue
        // A private container hides the entire subtree. Otherwise a child
        // can override its inherited permissions, including with view alone.
        let inherited: DistributionConfig | undefined
        let hidden = false
        for(let ancestor = target.parentElement; ancestor; ancestor = ancestor.parentElement) {
          const parent = configs.get(ancestor)
          if(parent?.view === false) { hidden = true; break }
          inherited ??= parent
        }
        if(hidden) continue
        if(config.view === false || editor && changesPermissions(config, inherited)) regions.add(target)
      }
      known = configs
      // An owner in template content is not a descendant of its template.
      knownOutsideTree = [...configs.keys()].some(owner => !root.documentElement.contains(owner))
    }
    catch { /* Invalid policies are reported by the distribution controls. */ }
    if(active && (!known || !root.body.contains(active) || !editor && !regions.has(active))) setPanel(null)
    else if(active) editor?.update(active)
    for(const [target, marker] of markers) {
      if(target !== active && !regions.has(target) || !marker.isConnected) removeMarker(target, marker)
    }
    if((editor || regions.size) && !layer.isConnected) {
      if(editor) editor.append(layer)
      else {
        const appendix = root.body.shadowRoot ?? root.body.attachShadow({mode: "open"})
        if(!appendix.querySelector("slot:not([name])")) appendix.prepend(root.createElement("slot"))
        appendix.append(layer)
      }
      if(editor && root.body.shadowRoot) {
        root.body.shadowRoot.addEventListener("pointerout", leave, listen)
      }
    }
    if((editor || regions.size) && !sheet) {
      sheet = new view.CSSStyleSheet()
      sheet.replaceSync(markerStyles)
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    }
    for(const target of regions) ensureMarker(target)
    for(const [target, marker] of markers) {
      setPart(marker, markerPart, regions.has(target))
      const hit = hits.get(marker)
      if(hit) {
        hit.hidden = !regions.has(target)
        setPart(hit, "distribution-permission-bracket", !hit.hidden)
        if(hit.hidden) anchors.release(hit)
        else if(!measuredMarkers.has(target)) anchors.bind(hit, target, markerPosition)
      }
      setPart(marker, "distribution-private-marker", known?.get(target)?.view === false)
    }
    refreshSelection()
    updateMeasuredMarkers()
  }
  /** Whether added or removed elements can change which element owns which
   * policy. A policy is a child of its owner, so elements without one leave
   * every other owner as it was. Anything unclear counts as a change. */
  const changesPolicies = (record: MutationRecord, compared: Set<Node>) => {
    const policies = known, owner = record.target
    if(!policies || owner.nodeType !== 1 || active && !active.isConnected || [...markers.values()].some(marker => !marker.isConnected)) return true
    try {
      // A raw-text owner's policy depends on which child is its last.
      if(!compared.has(owner)) {
        compared.add(owner)
        const before = policies.get(owner as Element), after = localDistributionInstruction(owner as Element)?.config
        if((before || after) && (!before || !after || encodeDistributionConfig(before) !== encodeDistributionConfig(after))) return true
      }
      for(const node of record.removedNodes) {
        if(node.nodeType !== 1) continue
        if(knownOutsideTree) return true
        for(const element of policies.keys()) if(element === node || node.contains(element)) return true
      }
      for(const node of record.addedNodes) {
        if(node.nodeType === 1 && readDistributionConfigs({documentElement: node as HTMLElement}).size) return true
      }
      return false
    }
    catch { return true }
  }
  const observer = new view.MutationObserver(records => {
    const compared = new Set<Node>()
    if(records.some(record => record.target === root.head || record.target.parentNode === root.head
      || record.attributeName === "id" || record.type === "characterData" && [7, 8].includes(record.target.nodeType)
      || record.type === "childList" && ([...record.addedNodes, ...record.removedNodes].some(node => [7, 8].includes(node.nodeType))
        || [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1) && changesPolicies(record, compared)))) refresh()
  })
  observer.observe(root, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["id"]})
  root.addEventListener("scroll", updateMeasuredMarkers, {capture: true, passive: true})
  view.addEventListener("resize", updateMeasuredMarkers)
  refresh()
  const destroy = () => {
    observer.disconnect()
    geometryObserver.disconnect()
    resize.disconnect()
    root.removeEventListener("scroll", updateMeasuredMarkers, true)
    hover.abort()
    setPanel(null)
    view.clearTimeout(dismiss)
    view.removeEventListener("resize", updateMeasuredMarkers)
    if(frame !== undefined) view.cancelAnimationFrame(frame)
    anchors.destroy()
    layer.remove()
    markers.clear()
    if(sheet) root.adoptedStyleSheets = root.adoptedStyleSheets.filter(style => style !== sheet)
  }
  return {destroy, refreshSelection}
}
