import {insertionMenuItems} from "../insertion"
import {graphicShapeOptions} from "../graphic"
import {mathStructureOptions} from "../math"
import {EditorFeature} from "."
import {effectiveDistribution, getDistributionSelection, hydrateDistributionInstructions, keepDistributionInstructionLast, writeDistributionConfig} from "../distribution-dom"
import {emptyDistributionConfig, supportsDistribution, validateDistributionConfig, type DistributionConfig} from "../distribution.js"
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
    this.selected = null
    this.orderObserver.disconnect()
    super.disable()
  }

  /** Share the existing selection frame, including board and freeform controls. */
  refreshSelection() {
    const toggle = this.permissionToggle
    if(!toggle) return
    const {board, selection, transformation} = this.editor.features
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
    const buttons = new DistributionControls()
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
    const clear = (element: Element) => {
      if(element !== target || !buttons.state || !element.parentElement) return false
      // The toolbar is read-only while a private ancestor hides this element.
      if(buttons.state.hiddenByAncestor) return true
      const state = currentTarget(buttons.state.identity)
      if(!state || JSON.stringify(state.local) !== JSON.stringify(buttons.state.local)
        || JSON.stringify(state.widgetPermissions) !== JSON.stringify(buttons.state.widgetPermissions)) {
        update(element)
        return false
      }
      // Grouping shares the permission record. If it differs, retain just
      // that grouping with the permissions the parent currently supplies.
      const {local} = state
      const flags = state.widgetPermissions?.filter(option => option.value && !option.disabled && !option.readOnly) ?? []
      if(!local && !flags.length) return true
      const inherited = effectiveDistribution(element.parentElement)?.config ?? emptyDistributionConfig()
      const config = local && (local.scope !== inherited.scope || local.groupSize !== inherited.groupSize)
        ? {...inherited, scope: local.scope, groupSize: local.groupSize} : null
      const end = this.editor.doc.beginUndoGroup()
      try {
        if(local && !this.actions.setDistributionConfig({type: "setDistributionConfig", path: state.path, identity: state.identity, config})) return false
        for(const option of flags) this.editor.features.widget.setPermission(element, option.name, false)
        return true
      }
      finally { end() }
    }
    return observeDistributionRegions(document, {
      append: layer => this.editor.addAppendix(layer), buttons, toggle, update, clear,
      get closeLabel() {
        const state = buttons.state
        return state && !state.hiddenByAncestor && (state.local || state.widgetPermissions?.some(option => option.value && !option.disabled && !option.readOnly))
          ? t("Remove this element’s permission overrides and restore inherited permissions.")
          : t("Close permissions")
      },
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
    getDistributionInsertionItems: ({}: {type: "getDistributionInsertionItems"}) => [
      ...insertionMenuItems.filter(item => item.tag).map(item => ({id: `element:${item.tag}`, label: item.name,
        html: this.editor.features.manipulation.ribbonElement(item.tag!).outerHTML})),
      ...graphicShapeOptions.map(shape => ({id: `insert-graphic-shape:${shape.type}`, label: shape.label,
        html: this.editor.features.graphic.createGraphic(shape.type).outerHTML})),
      ...mathStructureOptions.map(option => ({id: `insert-math:${option.command.slice(10)}`, label: option.title,
        html: this.editor.features.math.create(option.command.slice(10))!.outerHTML})),
      ...(["ul", "ol"] as const).flatMap(tag => (tag === "ul" ? ["disc", "circle", "square", "none"]
        : ["decimal", "decimal-leading-zero", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman", "none"]).map(style => {
          const element = this.editor.features.manipulation.ribbonElement(tag) as HTMLElement
          element.style.listStyleType = style
          return {id: `list-style:${tag}:${style}`, label: `${tag === "ol" ? "Enumeration" : "List"}: ${style}`, html: element.outerHTML}
        })),
    ],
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
