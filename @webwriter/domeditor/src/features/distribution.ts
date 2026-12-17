import {insertionMenuItems} from "../insertion"
import {mathStructureOptions} from "../math"
import {EditorFeature} from "."
import {getDistributionSelection, hydrateDistributionInstructions, keepDistributionInstructionLast, writeDistributionConfig} from "../distribution-dom"
import {supportsDistribution, validateDistributionConfig, type DistributionConfig, type DistributionItem} from "../distribution.js"
import {elementAttributeTargetId} from "../element-attributes"
import {observeDistributionRegions} from "../distribution-presentation"
import {DistributionControls, type WidgetPermissionChange} from "../components/distribution-controls"
import {nodeAtPath, pathFromNode} from "../dom-readers"
import {getDocumentRoot} from "../document-template"
import {$, setPart} from "../utility"
import {t} from "../site-language"
import type {WidgetPermissionState} from "../widget-options"
import {createRelativePositionFromJSON, relativePositionToJSON} from "yjs"

export type DistributionSelection = ReturnType<typeof getDistributionSelection> & {
  path: number[] | null
  identity: string
  canHaveContent?: boolean
  widgetPermissions?: WidgetPermissionState[]
}

type DistributionTarget = Pick<DistributionSelection, "path" | "identity">

function resolveDistributionTarget({path, identity}: DistributionTarget) {
  const element = path === null ? document.documentElement : nodeAtPath(document.body, path)
  return element instanceof Element && element.isConnected && elementAttributeTargetId(element) === identity ? element : null
}

/** Authored session policy. Reading selection state never changes the document. */
export class DistributionFeature extends EditorFeature {
  private regions?: ReturnType<typeof observeDistributionRegions>
  private permissionButtons?: DistributionControls
  private permissionToggle?: HTMLButtonElement
  private selected: Element | null = null
  private readonly orderObserver = new MutationObserver(records => {
    for(const record of records) if(record.target.nodeType === 1) keepDistributionInstructionLast(record.target as Element)
  })

  enable() {
    if(this.isEnabled) return
    hydrateDistributionInstructions(document)
    super.enable()
    this.regions = this.observePermissions()
    this.refreshSelection()
    this.orderObserver.observe(document.body, {childList: true, subtree: true})
  }

  disable() {
    this.regions?.destroy()
    this.regions = undefined
    this.permissionToggle?.remove()
    this.permissionToggle = undefined
    this.permissionButtons = undefined
    this.selected = null
    this.orderObserver.disconnect()
    super.disable()
  }

  /** Share the existing selection frame, including board and freeform controls. */
  refreshSelection() {
    const toggle = this.permissionToggle
    if(!toggle) return
    const {board, selection, transformation} = this.editor.features
    // Firefox clears the native document range while typing in an appendix
    // input. The popup restores its saved selection on dismissal.
    if(!this.editor.isEditingLocked && !selection.isInDragSelection && this.selected?.isConnected
      && this.permissionButtons?.popupOpen && this.permissionButtons.shadowRoot?.activeElement instanceof HTMLInputElement) return
    const target = this.editor.isEditingLocked || selection.isInDragSelection || $.isMultiElementSelection ? null
      : board.activeFrame ?? transformation.target ?? selection.captureSelectedElement ?? $.selectedElement ?? null
    const container = target && supportsDistribution(target.localName, target.namespaceURI)
      ? board.transformOverlay(target as HTMLElement) ?? transformation.controlContainer(target) : null
    this.selected = target
    this.regions?.refreshSelection()
    if(!container) {
      toggle.remove()
      return
    }
    if(toggle.parentElement !== container) container.append(toggle)
    setPart(toggle, "transform-overlay-board-control", container.matches('[part~="transform-overlay-board"]'))
    setPart(toggle, "transform-overlay-permissions-freeform", container.matches('[part~="transform-overlay-freeform"]'))
  }

  private observePermissions() {
    const toggle = document.createElement("button")
    this.permissionToggle = toggle
    toggle.type = "button"
    toggle.title = t("Permissions")
    toggle.setAttribute("aria-label", toggle.title)
    toggle.setAttribute("aria-expanded", "false")
    toggle.setAttribute("part", "transform-overlay-button transform-overlay-permissions")
    const buttons = this.permissionButtons = new DistributionControls()
    buttons.vertical = true
    buttons.contentEditable = "false"
    let target: Element | null = null
    const update = (element: Element | null) => {
      target = element
      buttons.state = this.getState(element)
      buttons.disabled = this.editor.isEditingLocked
    }
    // Hover need not match the selection. Resolve the current path at click
    // time and use the same validated actions as the toolbox.
    const currentTarget = (identity: string) => {
      if(!target?.isConnected || this.editor.isEditingLocked || this.editor.options.reader) return
      const state = this.getState(target)
      if(state?.identity !== identity || !state.path || state.hiddenByAncestor || state.error) return
      return state
    }
    buttons.addEventListener("distribution-items-request", () => {
      const state = buttons.state && currentTarget(buttons.state.identity)
      if(!state) return
      buttons.items = this.insertionItems([state], [])
      if(window.parent !== window) this.editor.postHostMessage({type: "editor-distribution-items", identity: state.identity})
    })
    buttons.addEventListener("distribution-insert-drop", event => {
      const {target: identity, action} = (event as CustomEvent).detail
      if(currentTarget(identity) && action) this.editor.postHostMessage({type: "editor-distribution-add", identity, action})
    })
    buttons.addEventListener("distribution-config-change", event => {
      const {target: identity, config} = (event as CustomEvent<{target: string, config: DistributionConfig}>).detail
      const state = currentTarget(identity)
      if(!state || !buttons.state) return
      if(JSON.stringify(state.local ?? state.effective) !== JSON.stringify(buttons.state.local ?? buttons.state.effective)) return update(target)
      this.actions.setDistributionConfig({type: "setDistributionConfig", path: state.path, identity, config})
      update(target)
    })
    buttons.addEventListener("widget-permission-change", event => {
      const {target: identity, name, value} = (event as CustomEvent<WidgetPermissionChange>).detail
      const state = currentTarget(identity)
      if(!state?.path) return
      this.actions.setWidgetPermission({type: "setWidgetPermission", path: state.path, identity, name, value})
      update(target)
    })
    return observeDistributionRegions(document, {
      append: layer => this.editor.addAppendix(layer), buttons, toggle, update,
      closeLabel: t("Close permissions"),
      selected: () => this.selected,
    })
  }

  getState(element: Element | null, selected = element): DistributionSelection | null {
    if(!element || !supportsDistribution(element.localName, element.namespaceURI)) return null
    const widgetPermissions = this.editor.features.widget.getPermissions(element)
    return {...getDistributionSelection(element),
      path: element === document.documentElement ? null : pathFromNode(document.body, element),
      identity: elementAttributeTargetId(element),
      ...(selected && !this.editor.schema.canHaveContent(selected) ? {canHaveContent: false} : {}),
      ...(widgetPermissions.length ? {widgetPermissions} : {})}
  }

  private insertionItems(targets: DistributionTarget[], extra: DistributionItem[]) {
    const containers = targets.map(target => {
      const element = resolveDistributionTarget(target)
      return element === document.documentElement ? getDocumentRoot() : element
    })
    const allowed = (nodes: Node[]) => containers.every(element => element && this.editor.schema.isContentValid(
      element, [...element.childNodes, ...nodes]))
    const items: DistributionItem[] = []
    const include = (id: string, label: string, element: Element) => {
      // Formula presets default to display math. Paragraphs accept inline math.
      if(element.localName === "math" && !allowed([element])) element.setAttribute("display", "inline")
      if(allowed([element])) items.push({id, label, html: element.outerHTML})
    }
    for(const {tag, name} of insertionMenuItems) {
      // The empty iframe factory has no approved source, so it fails the
      // same active-content check applied when saving a palette.
      if(tag && tag !== "iframe") include(`element:${tag}`, name, this.editor.features.manipulation.ribbonElement(tag))
    }
    for(const option of mathStructureOptions) {
      const structure = option.command.slice(10)
      include(`insert-math:${structure}`, option.title, this.editor.features.math.create(structure)!)
    }
    const styles = {
      ul: ["disc", "circle", "square", "none"],
      ol: ["decimal", "decimal-leading-zero", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman", "none"],
    }
    for(const [tag, values] of Object.entries(styles)) for(const style of values) {
      const element = this.editor.features.manipulation.ribbonElement(tag) as HTMLElement
      element.style.listStyleType = style
      include(`list-style:${tag}:${style}`, `${tag === "ol" ? "Enumeration" : "List"}: ${style}`, element)
    }
    const template = document.createElement("template")
    for(const item of extra) {
      template.innerHTML = item.html
      if(!item.html || allowed(Array.from(template.content.childNodes))) items.push(item)
    }
    return items
  }

  actions = {
    hoverDistributionTargets: ({targets}: {type: "hoverDistributionTargets", targets: DistributionTarget[]}) => {
      const elements = targets.flatMap(target => {
        const element = resolveDistributionTarget(target)
        return element === document.documentElement ? [getDocumentRoot()] : element ? [element] : []
      })
      this.editor.features.selection.showStyleTargetHover(elements.length ? elements : null)
    },
    captureDistributionTarget: (target: {type: "captureDistributionTarget"} & DistributionTarget) => {
      const element = resolveDistributionTarget(target)
      if(!element) return
      if(target.path === null) return null
      this.editor.doc.syncFromDOM()
      const anchor = this.editor.doc.relativePositionFromDOMPoint(element)
      if(anchor) return relativePositionToJSON(anchor)
    },
    readDistributionTarget: ({anchor}: {type: "readDistributionTarget", anchor: unknown}) => {
      if(anchor === null) return this.getState(document.documentElement)
      try {
        const position = createRelativePositionFromJSON(anchor as Parameters<typeof createRelativePositionFromJSON>[0])
        const node = this.editor.doc.domPointFromRelativePosition(position)?.node
        return node instanceof Element ? this.getState(node) : null
      }
      catch { return null }
    },
    setWidgetPermission: ({path, identity, name, value}: {
      type: "setWidgetPermission", path: number[], identity: string, name: string, value: boolean,
    }) => {
      const element = resolveDistributionTarget({path, identity})
      if(!element) return false
      const {local, effective, hiddenByAncestor, error} = getDistributionSelection(element)
      if(error || hiddenByAncestor || (local ?? effective)?.view === false) return false
      return this.editor.features.widget.setPermission(element, name, value)
    },
    readDistributionPickerTarget: ({identity, action}: {
      type: "readDistributionPickerTarget", identity: string, action: string,
    }) => {
      const buttons = this.permissionButtons
      if(!buttons?.pickerOpen || buttons.state?.identity !== identity
        || !buttons.items.some(item => item.id === action && !item.html)) return null
      return this.getState(resolveDistributionTarget(buttons.state as DistributionSelection))
    },
    setDistributionInsertionExtras: ({identity, extra}: {
      type: "setDistributionInsertionExtras", identity: string, extra: DistributionItem[],
    }) => {
      const buttons = this.permissionButtons
      if(!buttons?.pickerOpen || buttons.state?.identity !== identity) return
      const state = buttons.state as DistributionSelection
      buttons.items = this.insertionItems([state], extra)
    },
    getDistributionInsertionItems: ({targets = [], extra = []}: {
      type: "getDistributionInsertionItems", targets?: DistributionTarget[], extra?: DistributionItem[],
    }) => this.insertionItems(targets, extra),
    setDistributionConfig: ({path, identity, config}: {
      type: "setDistributionConfig", path: number[] | null, identity: string, config: DistributionConfig | null,
    }) => {
      if(this.editor.isEditingLocked) return false
      const element = resolveDistributionTarget({path, identity})
      if(!element || !supportsDistribution(element.localName, element.namespaceURI)) return false
      // Validate before writing any authored state.
      const checked = config === null ? null : validateDistributionConfig(config)
      if(checked) for(const item of checked.items) {
        const prepared = this.editor.parseHTMLFragment(item.html, false, false)
        if(prepared.removedUnsafeItems) throw new TypeError("Palette templates cannot contain executable content")
      }
      const end = this.editor.doc.beginUndoGroup()
      try { writeDistributionConfig(element, checked) }
      finally { end() }
      this.editor.postSelectionPath()
      return true
    },
  } as const
}
