import {tokenize} from "@csstools/css-tokenizer"
import {rewriteAuthoredIdReference} from "./authored-id-references.js"

// These are editing primitives inside an existing drawing or formula. Neither
// vocabulary grants permission to insert another document element.
const svg = "http://www.w3.org/2000/svg"
const math = "http://www.w3.org/1998/Math/MathML"
const html = "http://www.w3.org/1999/xhtml"
const listItems = {ul: ["li"], ol: ["li"], menu: ["li"], dl: ["dt", "dd"]}
const tableParts = {table: ["tbody", "tr"], tbody: ["tr"], thead: ["tr"], tfoot: ["tr"], tr: ["td", "th"]}
const shapes = new Set("g path rect circle ellipse line polyline polygon text tspan defs marker".split(" "))
const geometry = new Set(("x y x1 y1 x2 y2 cx cy r rx ry width height d points dy transform fill-rule stroke-width "
  + "stroke-linecap stroke-linejoin opacity vector-effect text-anchor dominant-baseline font-family font-size "
  + "aria-label aria-roledescription viewBox refX refY markerWidth markerHeight markerUnits orient").split(" "))
const tokens = new Set(("mi mn mo mtext ms mrow msqrt mtd mstyle mpadded mphantom merror menclose mspace "
  + "mfrac mroot msup msub msubsup mover munder munderover mtable mtr").split(" "))

const formulaPart = node => node.name === "#text" || node.namespace === math && tokens.has(node.name) && !node.policy
  && Object.keys(node.attrs).every(name => ["mathvariant", "linethickness", "notation"].includes(name))
  && node.children.every(formulaPart)

/** Only the inline formatting supported by the formula keyboard is reversible under Edit. */
export function isInlineFormula(node) {
  return node?.namespace === math && node.name === "math" && !node.policy
    && Object.keys(node.attrs).every(key => key === "display" && node.attrs.display === "inline")
    && node.children.every(formulaPart)
}

const editableAttributes = {
  img: ["src", "alt"], source: ["src", "type", "media"], video: ["src", "poster", "controls", "muted", "loop", "aria-label"],
  audio: ["src", "controls", "muted", "loop", "aria-label"], iframe: ["aria-label"], svg: ["aria-label"],
  a: ["href", "title"], input: ["value", "checked"], option: ["selected", "value"], details: ["open"], textarea: ["value"],
  blockquote: ["cite"], ol: ["start", "reversed", "type"], li: ["value"],
}
const safeAttribute = (name, value) => !/^on|^contenteditable$|^srcdoc$|^nonce$|^is$/i.test(name)
  && (!/^(?:href|src|poster|cite)$/i.test(name) || !/^[\s\u0000-\u0020]*(?:javascript|vbscript|data):/i.test(value))
  && !/[\u0000-\u001f]/.test(value)

/** Shared by the reader's fields and the browser/server change validator. */
export function canEditDistributionAttribute(tag, name, value = null) {
  if(!Object.hasOwn(editableAttributes, tag) || !editableAttributes[tag].includes(name)) return false
  if(value === null) return true
  if(tag === "ol" && name === "type") return ["1", "a", "A", "i", "I"].includes(value)
  if(tag === "ol" && name === "start" || tag === "li" && name === "value") return /^-?\d+$/.test(value)
  if(tag === "ol" && name === "reversed") return value === ""
  return safeAttribute(name, value)
}

/** A wrapper uses the built-in empty figure, never an arbitrary saved template. */
export function canWrapDistributionFigure(config) {
  return Boolean(config?.permissions.includes("edit") && config.permissions.includes("insert")
    && (config.add.includes("element:figure") || config.add.includes("element:*"))
    && config.items.some(item => item.id === "element:figure" && item.html === "<figure></figure>"))
}

/** DOM-shaped snapshots are transient inputs to validation, never document state.
 * Both the browser DOM and the server HTML parser use this same comparison. */
export function validateDistributionChange(before, after, parseFragment, authoredFigureIds) {
  try {
    const parents = new Map(), oldIds = new Map(), newIds = new Map(), oldElements = [], newElements = []
    const index = (node, parent, ids) => {
      parents.set(node, parent)
      if(node.attrs) (ids === oldIds ? oldElements : newElements).push(node)
      const id = node.attrs?.id
      if(id) {
        if(ids.has(id)) throw new Error("Duplicate element identity")
        ids.set(id, node)
      }
      for(const child of node.children ?? []) index(child, node, ids)
    }
    index(before, null, oldIds)
    index(after, null, newIds)
    const policyOwner = node => {
      for(let current = node; current; current = parents.get(current)) {
        if(current.policy) return current
      }
      return null
    }
    const policy = node => policyOwner(node)?.policy
    const allows = (node, permission) => Boolean(policy(node)?.permissions.includes(permission))
    const allAllow = (node, permission) => allows(node, permission)
      && (node.children ?? []).every(child => !child.attrs || allAllow(child, permission))
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    const shape = (node, ids = new Map()) => {
      const attrs = {...node.attrs}
      if(attrs.id) { if(!ids.has(attrs.id)) ids.set(attrs.id, `copy-${ids.size}`); attrs.id = ids.get(attrs.id) }
      for(const [name, value] of Object.entries(attrs)) attrs[name] = rewriteAuthoredIdReference(name, value, ids, true)
      return {...node, ...(node.attrs ? {attrs} : {}), children: node.children?.map(child => shape(child, ids))}
    }
    const templateShape = nodes => {
      const ids = new Map()
      const collect = node => { if(node.attrs?.id && !ids.has(node.attrs.id)) ids.set(node.attrs.id, `copy-${ids.size}`); node.children?.forEach(collect) }
      nodes.forEach(collect)
      return nodes.map(node => shape(node, ids))
    }
    const templateCache = new Map()
    const templates = node => {
      const config = policy(node)
      if(!config?.permissions.includes("insert")) return []
      if(!templateCache.has(config)) templateCache.set(config, config.items
        .filter(item => config.add.includes(item.id) || config.add.includes("element:*") && item.id.startsWith("element:"))
        .map(item => parseFragment(item.html)))
      return templateCache.get(config)
    }
    const styleMap = text => {
      const map = new Map()
      let depth = 0, property = null, value = [], expectColon = false
      const finish = () => {
        if(property === null) return
        if(expectColon || depth) throw new Error("Invalid style")
        map.set(property, value.join("").trim())
        property = null; value = []; expectColon = false
      }
      for(const [type, raw, , , data] of tokenize({css: text})) {
        if(type === "EOF-token") break
        if(type === "bad-string-token" || type === "bad-url-token") return null
        if(!depth && type === "semicolon-token") { finish(); continue }
        if(property === null) {
          if(type === "whitespace-token" || type === "comment") continue
          if(type !== "ident-token") return null
          property = data.value.startsWith("--") ? data.value : data.value.toLowerCase(); expectColon = true
        }
        else if(expectColon) {
          if(type === "whitespace-token" || type === "comment") continue
          if(type !== "colon-token") return null
          expectColon = false
        }
        else {
          if(["function-token", "(-token", "[-token", "{-token"].includes(type)) depth++
          else if([")-token", "]-token", "}-token"].includes(type)) { if(--depth < 0) return null }
          value.push(raw)
        }
      }
      finish()
      return map
    }
    const styleValueKey = value => value === undefined ? null : JSON.stringify(tokenize({css: value}).flatMap(([type, raw, , , data]) => {
      if(["whitespace-token", "comment", "EOF-token"].includes(type)) return []
      if(type === "url-token") return [["function-token", "url"], ["string-token", data.value], [")-token", ")"]]
      return [[type, type === "function-token" ? data.value.toLowerCase() : data?.value ?? raw, data?.unit?.toLowerCase()]]
    }))
    const unsafeStyleValue = value => /expression\s*\(|@import|javascript:/i.test(value)
      || tokenize({css: value}).some(([type, , , , data]) => type === "url-token" || type === "bad-url-token"
        || type === "function-token" && ["url", "expression"].includes(data.value.toLowerCase()))
    const shapeAttribute = (name, value) => {
      if(name === "fill" || name === "stroke") return /^(?:#[\da-f]{3,8}|[a-z-]+)$/i.test(value)
      if(name === "marker-start" || name === "marker-end") return /^url\(#graphic-arrow-\d+\)$/.test(value)
      return geometry.has(name)
    }
    const shapePart = node => node.namespace === svg && shapes.has(node.name) && !node.policy
      && Object.entries(node.attrs).every(([name, value]) => {
        if(name === "id") return node.name === "marker" && /^graphic-arrow-\d+$/.test(value) && !oldIds.has(value)
        if(name === "style" && node.name === "text") {
          const properties = styleMap(value)
          return properties && [...properties].every(([key, css]) => ["white-space", "inline-size"].includes(key) && !unsafeStyleValue(css))
        }
        return shapeAttribute(name, value)
      })
      && node.children.every(child => child.name === "#text" || shapePart(child))
    const markAllowed = (node, key) => policy(node)?.marks?.includes(key) !== false
    const styleMarks = ["font-family", "font-size", "color", "background-color"]
    const linkFields = ["href", "title", "target", "rel", "data-reference", "data-reference-locator", "download", "data-ww-attachment"]
    // Validate the resulting link as a whole, including when a reader changes
    // the kind of an existing anchor. A download never grants arbitrary data URLs.
    const validLink = (node, previous) => {
      const attrs = node.attrs
      const {href, download, target, rel} = attrs
      if(target !== undefined && target !== "_blank" || rel !== undefined && rel !== "noopener noreferrer") return false
      if(attrs.title !== undefined && !safeAttribute("title", attrs.title)) return false
      if(attrs["data-ww-attachment"] !== undefined) return attrs["data-ww-attachment"] === ""
        && markAllowed(node, "attachment") && download === undefined && (!href || href === previous?.attrs.href && safeAttribute("href", href))
      if(!href) return false
      if(download !== undefined) return markAllowed(node, "attachment") && !!download && safeAttribute("download", download)
        && !target && !attrs["data-reference"] && (/^data:application\/octet-stream;base64,[a-zA-Z0-9+/]*={0,2}$/.test(href)
          || /^https?:\/\//i.test(href) && safeAttribute("href", href))
      if(!safeAttribute("href", href)) return false
      if(attrs["data-reference"] !== undefined) {
        const ref = JSON.parse(attrs["data-reference"])
        return markAllowed(node, "citation") && typeof ref?.type === "string" && typeof ref.title === "string" && !!ref.title.trim()
          && safeAttribute("data-reference-locator", attrs["data-reference-locator"] ?? "")
      }
      return attrs["data-reference-locator"] === undefined && markAllowed(node, href.startsWith("#") ? "cross-reference" : "link")
    }
    const attributes = (old, next) => {
      for(const name of new Set([...Object.keys(old.attrs), ...Object.keys(next.attrs)])) {
        if(old.attrs[name] === next.attrs[name]) continue
        if(name === "id") return false
        if(old.namespace === html && old.name === "a" && linkFields.includes(name)) {
          if(!allows(old, "edit") || !validLink(next, old)) return false
          continue
        }
        if(old.namespace === svg && shapes.has(old.name) && allows(old, "edit") && shapeAttribute(name, next.attrs[name] ?? old.attrs[name])) continue
        if(allows(old, "edit") && tableSpan(old, next, name)) continue
        // The reader records submission on the widget even in view-only regions.
        if(name === "submitted" && old.namespace === "http://www.w3.org/1999/xhtml"
          && old.name.includes("-") && (next.attrs[name] === "" || next.attrs[name] === undefined)) continue
        if(name === "style") {
          const value = next.attrs.style ?? ""
          const a = styleMap(old.attrs.style ?? ""), b = styleMap(value)
          if(!a || !b) return false
          if(!allows(old, "style") && !allows(old, "move")) return false
          for(const key of new Set([...a.keys(), ...b.keys()])) if(styleValueKey(a.get(key)) !== styleValueKey(b.get(key))) {
            if(old.namespace === html && proseTags.has(old.name) && !/^(p|h[1-6])$/.test(old.name) && b.has(key) && policy(old)?.marks) {
              if(styleMarks.includes(key) && !markAllowed(old, key)) return false
              if(key === "font-weight" && !markAllowed(old, "b") || key === "font-style" && !markAllowed(old, "i")) return false
              if(key === "text-decoration" || key === "text-decoration-line") {
                if(/underline/i.test(b.get(key)) && !markAllowed(old, "u") || /line-through/i.test(b.get(key)) && !markAllowed(old, "s")) return false
              }
            }
            if(unsafeStyleValue(b.get(key) ?? "")) return false
            if(!allows(old, "style") && !/^(?:left|top|right|bottom|translate|z-index|inset(?:-(?:inline|block)(?:-(?:start|end))?)?)$/.test(key)) return false
          }
        }
        else if(!allows(old, "edit") || !canEditDistributionAttribute(old.name, name, next.attrs[name])) return false
      }
      return true
    }
    // Enter, line breaks and inline formatting use the editor's native DOM
    // operations. They are text editing, not palette/template insertion.
    const proseTags = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "br", "wbr", "span", "a", "b", "strong", "i", "em", "u", "s", "sub", "sup", "small", "mark", "code", "kbd", "samp", "q", "abbr", "cite", "bdi", "bdo"])
    const markAttributes = node => {
      if(node.name === "a") return Object.keys(node.attrs).every(key => linkFields.includes(key)) && validLink(node)
      if(node.name !== "span" || !allows(node, "style") || Object.keys(node.attrs).length !== 1 || !node.attrs.style) return false
      const properties = styleMap(node.attrs.style)
      return properties && [...properties].every(([key, value]) =>
        styleMarks.includes(key) && markAllowed(node, key) && !unsafeStyleValue(value))
    }
    const textAttributes = node => { const attrs = {...node.attrs}; delete attrs.id; return attrs }
    const commentKey = node => JSON.stringify([policy(node), node.value])
    const commentCounts = root => {
      const counts = new Map()
      const visit = node => {
        if(node.name === "#comment") { const key = commentKey(node); counts.set(key, (counts.get(key) ?? 0) + 1) }
        node.children?.forEach(visit)
      }
      visit(root)
      return counts
    }
    const commentsBefore = commentCounts(before), commentsAfter = commentCounts(after)
    const retainedComment = node => {
      const key = commentKey(node)
      return commentsBefore.has(key) && commentsBefore.get(key) === commentsAfter.get(key)
    }
    const proseSources = []
    const collectProse = node => {
      if(proseTags.has(node.name) && allAllow(node, "edit")) proseSources.push(node)
      node.children?.forEach(collectProse)
    }
    collectProse(before)
    // Inline formulas and popups stay inside editable text. Neither grants
    // permission for a block formula, an arbitrary button or an external panel.
    const inText = node => {
      for(let parent = parents.get(node); parent?.namespace === html; parent = parents.get(parent)) {
        if(/^(p|h[1-6]|li|dt|dd|summary|td|th|caption|figcaption|pre|blockquote)$/.test(parent.name)) return true
        if(!proseTags.has(parent.name)) break
      }
      return false
    }
    const inlineFormula = node => isInlineFormula(node) && inText(node) && markAllowed(node, "math")
    const inlinePopup = (node, inserted) => {
      const [button, content] = node.children
      const id = content?.attrs?.id
      return node.children.length === 2 && Object.keys(node.attrs).length === 1 && inText(node)
        && (!inserted || markAllowed(node, "popup")) && /^popup-[a-f0-9-]{36}$/.test(id)
        && button.namespace === html && button.name === "button" && !button.policy
        && button.attrs.type === "button" && button.attrs.popovertarget === id && Object.keys(button.attrs).length === 3
        && content.namespace === html && content.name === "span" && !content.policy && content.attrs.role === "dialog"
        && content.attrs.popover === "auto" && Object.keys(content.attrs).length === 4
        && button.attrs.style?.replace(/\s|;/g, "") === "anchor-name:--" + id
        && content.attrs.style?.replace(/\s|;/g, "") === "position-anchor:--" + id
        && [...button.children, ...content.children].every(child => prose(child, inserted))
    }
    const prose = (node, inserted = false) => {
      if(node.name === "#text") return true
      if(node.name === "#comment") return retainedComment(node)
      if(!proseTags.has(node.name) || node.namespace !== "http://www.w3.org/1999/xhtml" || node.attrs?.is || node.policy) return false
      if(inserted && node.attrs?.id) return false
      if(node.name === "span" && node.attrs.class === "ww-popup") return inlinePopup(node, inserted)
      if(inserted && policy(node)?.marks) {
        const key = node.name === "strong" ? "b" : node.name === "em" ? "i" : node.name
        if(!/^(p|h[1-6]|br|wbr|span|a)$/.test(key) && !markAllowed(node, key)) return false
        if(key === "span" && node.attrs.style && !markAttributes(node)) return false
        if(key === "a" && !node.attrs.href && !validLink(node)) return false
      }
      if(inserted && Object.keys(node.attrs ?? {}).length && !markAttributes(node)) {
        if(node.name === "a" || !proseSources.some(source => source.name === node.name
          && same(textAttributes(source), textAttributes(node)))) return false
      }
      return (node.children ?? []).every(child => prose(child, inserted))
    }
    // Elements do not need editor-generated IDs to move. Match unchanged DOM
    // subtrees first, reserving each old node once before considering edited peers.
    const unchanged = new Map(), reused = new Set()
    for(const next of newElements) {
      const old = next.attrs.id && oldIds.get(next.attrs.id)
      if(old) { unchanged.set(next, old); reused.add(old) }
    }
    const signatures = new Map()
    for(const old of oldElements) if(!old.attrs.id) {
      const key = JSON.stringify(old)
      if(!signatures.has(key)) signatures.set(key, [])
      signatures.get(key).push(old)
    }
    for(const next of newElements) if(!next.attrs.id) {
      const candidates = signatures.get(JSON.stringify(next))
      if(!candidates?.length) continue
      // An identical copy in a surviving parent is not a move from a
      // different editing region just because the earlier copy was deleted.
      const parent = unchanged.get(parents.get(next))
      const local = parent && candidates.length > 1 ? candidates.findIndex(node => parents.get(node) === parent) : -1
      const old = local > 0 ? candidates.splice(local, 1)[0] : candidates.shift()
      if(old) { unchanged.set(next, old); reused.add(old) }
    }
    // Level and numbering changes replace the native tag. A configured root
    // must keep its identity and a protected subtree cannot be converted.
    const changeType = (a, b) => native(a) && native(b)
      && (/^h[1-6]$/.test(a.name) && /^h[1-6]$/.test(b.name)
        || ["ol", "ul"].includes(a.name) && ["ol", "ul"].includes(b.name))
      && !hasPolicy(a) && !hasPolicy(b) && allows(a, "edit") && allows(parents.get(a), "edit")
    const compatible = (a, b) => a.namespace === b.namespace && (a.name === b.name || changeType(a, b))
      && (a.attrs?.id || b.attrs?.id ? a.attrs?.id === b.attrs?.id : true) && same(a.policy, b.policy)
    const hasPolicy = node => Boolean(node.policy || node.children?.some(hasPolicy))
    const native = node => node.namespace === html && !Object.hasOwn(node.attrs, "is") && node.attrs.contenteditable !== "false"
    const list = node => native(node) && Object.hasOwn(listItems, node.name)
    const listItem = (parent, node) => native(node) && listItems[parent.name]?.includes(node.name)
    const emptyAttributes = node => !Object.keys(node.attrs).length
    const copyableAttribute = (name, value) => {
      if(name === "style") {
        const properties = styleMap(value)
        return properties && [...properties.values()].every(css => !unsafeStyleValue(css))
      }
      return /^(?:class|title|lang|dir|role|aria-[a-z-]+|type|reversed|headers|abbr|scope|rowspan|colspan)$/.test(name) && safeAttribute(name, value)
    }
    const continuation = (source, node, omit = []) => !node.policy && Object.entries(node.attrs)
      .every(([name, value]) => !omit.includes(name) && source.attrs[name] === value && copyableAttribute(name, value))
    // Wrapping a sibling in place is neither a general move nor permission to
    // insert arbitrary figure contents. Only placement and decoration migrate.
    const wrapsFigure = (source, figure, undo = false) => {
      if(figure.name !== "figure" || !native(figure) || !source.attrs || source.name === "figure"
        || hasPolicy(source) || hasPolicy(figure)) return false
      const {id, style, class: placement, ...rest} = figure.attrs
      // Only a new reader ID may disappear on Undo. Never infer ownership
      // from an ID pattern alone, even for an otherwise empty caption.
      if(undo && (!id || !authoredFigureIds || authoredFigureIds.has(id))) return false
      if(id && (!/^ww[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id) || (undo ? newIds : oldIds).has(id))) return false
      if(Object.keys(rest).length) return false
      const caption = figure.children.find(child => child.name === "figcaption")
      const content = figure.children.find(child => child !== caption)
      if(figure.children.length !== (caption ? 2 : 1) || !content || source.name !== content.name
        || source.namespace !== content.namespace || !same(source.children, content.children)) return false
      if(!allows(source, "style")) return !caption && !style && !placement && same(source, content)
      if(caption && (!native(caption) || caption.children.length || Object.entries(caption.attrs)
        .some(([name, value]) => name !== "style" || !copyableAttribute(name, value)))) return false
      if(style && !copyableAttribute("style", style)) return false
      const {style: plainStyle, class: plainClass, ...plainAttrs} = source.attrs
      const {style: innerStyle, class: innerClass, ...innerAttrs} = content.attrs
      if(!same(plainAttrs, innerAttrs)) return false
      if(placement) {
        const moved = placement.split(/\s+/)
        const classes = (plainClass ?? "").split(/\s+/)
        if(!moved.every(name => /^ww-(?:float-(?:left|right|none|sticky)|full-width)$/.test(name) && classes.includes(name))
          || classes.filter(name => !moved.includes(name)).join(" ") !== (innerClass ?? "")) return false
      }
      else if(plainClass !== innerClass) return false
      return plainStyle === innerStyle || copyableAttribute("style", (undo ? plainStyle : innerStyle) ?? "")
    }
    const tableOf = node => {
      for(let current = node; current; current = parents.get(current)) if(current.name === "table" && native(current)) return current
      return null
    }
    const tableWidths = new Map()
    const occupiedWidths = table => {
      if(tableWidths.has(table)) return tableWidths.get(table)
      const rows = group => group.children.filter(node => node.name === "tr")
      const groups = [rows(table), ...table.children.filter(node => ["thead", "tbody", "tfoot"].includes(node.name)).map(rows)]
      const widths = groups.flatMap(group => {
        const changes = Array(group.length + 1).fill(0)
        group.forEach((row, index) => {
          for(const cell of row.children) if(tableParts.tr.includes(cell.name)) {
            const span = Math.min(1000, Math.max(1, Number.parseInt(cell.attrs.colspan, 10) || 1))
            const end = cell.attrs.rowspan === "0" ? group.length
              : Math.min(group.length, index + Math.max(1, Number.parseInt(cell.attrs.rowspan, 10) || 1))
            changes[index] += span
            changes[end] -= span
          }
        })
        let width = 0
        return changes.slice(0, -1).map(change => width += change)
      })
      tableWidths.set(table, widths)
      return widths
    }
    // A gap crossing a merged cell extends its span by the inserted slot.
    const tableSpan = (old, next, name) => {
      if(!["rowspan", "colspan"].includes(name) || !tableParts.tr.includes(old.name) || !native(old)) return false
      const value = Number(old.attrs[name])
      if(!Number.isInteger(value) || value < 2 || next.attrs[name] !== String(value + 1)
        || value >= (name === "rowspan" ? 65534 : 1000)) return false
      const table = tableOf(old), row = parents.get(old), newRow = parents.get(next)
      if(!table || !allows(table, "edit") || row?.name !== "tr" || newRow?.name !== "tr") return false
      if(name === "colspan") {
        const newTable = tableOf(next)
        if(!newTable) return false
        const previous = occupiedWidths(table), current = occupiedWidths(newTable)
        return previous.length === current.length && current.every((width, index) => width > previous[index])
      }
      const rows = row => parents.get(row).children.filter(child => child.name === "tr").length
      return rows(newRow) === rows(row) + 1
    }
    const tableAddition = (parent, node, table) => !node.policy && native(node) && tableParts[parent.name]?.includes(node.name)
      && (node.name === "td" || node.name === "th"
        ? !node.children.length && (emptyAttributes(node) || oldElements.some(source => (source.name === "td" || source.name === "th")
          && allows(source, "edit") && policyOwner(source) === policyOwner(table) && tableOf(source) === table
          && continuation(source, node, ["rowspan", "colspan"])))
        : emptyAttributes(node) && node.children.every(child => tableAddition(node, child, table)))
    // Keep the text sequence and opaque descendants across an item or cell
    // split. Comments and authored identities take part in the comparison.
    const textParts = nodes => {
      const parts = []
      let text = ""
      const visit = node => {
        if(node.name === "#text") text += node.value
        else if(node.attrs && !node.attrs.id && !node.policy && native(node) && proseTags.has(node.name)) node.children.forEach(visit)
        else { parts.push(text, node); text = "" }
      }
      nodes.forEach(node => node.children.forEach(visit))
      return [...parts, text]
    }
    const proseContinuation = node => prose(node, true) && Object.entries(node.attrs ?? {}).every(([name, value]) =>
      markAttributes(node) || copyableAttribute(name, value)) && (node.children ?? []).every(proseContinuation)
    const editItems = (old, next, kind) => {
      const isList = kind === "list"
      const previous = old.children, current = next.children
      let start = 0, end = 0
      while(start < Math.min(previous.length, current.length) && same(previous[start], current[start])) start++
      while(end < Math.min(previous.length, current.length) - start && same(previous.at(-end - 1), current.at(-end - 1))) end++
      const removed = previous.slice(start, previous.length - end), added = current.slice(start, current.length - end)
      const isItem = node => node.attrs && native(node) && (isList ? listItem(old, node)
        : kind === "cell" ? tableParts.tr.includes(node.name) : node.name === "pre")
      if(!removed.every(isItem) || !added.every(isItem)) return false
      const blank = nodes => same(textParts(nodes), [""])
      const plain = node => !node.policy && emptyAttributes(node)
      if(isList && !removed.length) return added.length <= (old.name === "dl" ? 2 : 1)
        && added.every(node => plain(node) && node.children.every(proseContinuation))
        && (blank(added) || !previous.some(isItem))
      if(isList && !added.length) return removed.every(node => plain(node) && allAllow(node, "edit") && node.children.every(child => prose(child)))
        && blank(removed)
      if(removed.length === 1 && added.length === 2) {
        const [source] = removed, [left, right] = added
        return allAllow(source, "edit") && !source.children.some(hasPolicy) && right.name === source.name
          && continuation(source, right) && right.children.every(proseContinuation)
          && same(textParts(removed), textParts(added)) && compare(source, left)
      }
      if(kind !== "cell" && removed.length === 2 && added.length === 1 && same(textParts(removed), textParts(added))) {
        return removed.some((retained, index) => {
          const discarded = removed[1 - index]
          return allAllow(retained, "edit") && allAllow(discarded, "edit") && plain(discarded)
            && discarded.children.every(child => prose(child)) && compare(retained, added[0])
        })
      }
      return false
    }
    // Indenting only changes list-item depth. Keep the order, contents and
    // attributes of every item, and keep configured or foreign content in place.
    const indentation = (old, next) => {
      const entries = root => {
        const items = [], trivia = [], groups = new Map()
        const visit = (group, path) => {
          if(path.length) groups.set(JSON.stringify(path), group.attrs)
          for(const node of group.children) {
            if(!node.attrs && (node.name === "#comment" || node.name === "#text" && !node.value.trim())) {
              trivia.push({node, path}); continue
            }
            if(!node.attrs || !listItem(group, node) || node.policy) { items.push({node, fixed: path}); continue }
            const lastContent = node.children.findLastIndex(child => child.attrs ? !list(child) : child.name === "#text" && child.value.trim())
            const nested = node.children.filter((child, index) => index > lastContent && child.attrs && list(child) && child.name === root.name
              && child.children.some(item => item.attrs && listItem(child, item)) && continuation(root, child))
            const content = node.children.filter(child => !nested.includes(child))
            const itemIndex = items.length
            items.push({node: {...node, children: content},
              ...(content.some(child => !prose(child)) ? {fixed: path} : {})})
            nested.forEach((child, index) => visit(child, [...path, itemIndex, index]))
          }
        }
        visit(root, [])
        return {items, trivia, groups}
      }
      const before = entries(old), after = entries(next)
      return same(before.items, after.items) && same(before.trivia, after.trivia)
        && [...before.groups].every(([path, attrs]) => !after.groups.has(path) || same(attrs, after.groups.get(path)))
    }
    const compare = (old, next) => {
      if(same(old, next)) return true
      if(!compatible(old, next)) return false
      if(!old.attrs) return old.name === "#text" && allows(parents.get(old), "edit")
      if(!attributes(old, next)) return false
      // The formula keyboard wraps and unwraps tokens when editing structures.
      // Fall through to the normal comparison for nested policies and foreign content.
      if(old.namespace === math && old.name === "math" && allows(old, "edit")
        && old.children.every(formulaPart) && next.children.every(formulaPart)) return true
      if(native(old) && allows(old, "edit")) {
        if(list(old) && (editItems(old, next, "list") || indentation(old, next))) return true
        if(old.name === "tr" && tableOf(old) && editItems(old, next, "cell")) return true
        // Imported preformatted blocks split like list items. Do not make
        // PRE a generally insertable inline formatting element.
        if(old.children.some(child => child.name === "pre") && editItems(old, next, "pre")) return true
      }
      // Widget data has its own scoped binding and authorization contract.
      if(old.name === "script" && old.attrs.slot === "data" && !old.attrs.src
        && ["application/json", "application/xml"].includes(old.attrs.type)
        && parents.get(old)?.name.includes("-")) return true
      const previous = old.children ?? [], current = next.children ?? []
      if(previous.length === current.length && canWrapDistributionFigure(policy(old))
        && previous.every((child, i) => same(child, current[i]) || wrapsFigure(child, current[i]) || wrapsFigure(current[i], child, true))) return true
      const used = new Set(), matches = new Map()
      for(let i = 0; i < current.length; i++) {
        const child = current[i]
        const candidate = child.attrs?.id ? oldIds.get(child.attrs.id) : unchanged.get(child)
          ?? previous.find((value, index) => !used.has(index) && !reused.has(value) && compatible(value, child))
        if(candidate) {
          const index = previous.indexOf(candidate)
          if(index >= 0) used.add(index)
          matches.set(i, candidate)
          if(parents.get(candidate) !== old && (!(allAllow(candidate, "move") && allows(old, "move")
            || allAllow(candidate, "edit") && allows(old, "edit") && prose(candidate))
            || policyOwner(candidate) !== policyOwner(old))) return false
        }
      }
      for(let i = 0; i < previous.length; i++) if(!used.has(i)) {
        const child = previous[i]
        if(reused.has(child) || child.attrs?.id && newIds.has(child.attrs.id)) {
          if(!allAllow(child, "move") && !(allAllow(child, "edit") && prose(child))) return false
        }
        else if(child.name === "#text") { if(!allows(old, "edit")) return false }
        else if(child.name === "#comment" && allows(old, "edit") && retainedComment(child)) continue
        else if(!child.attrs || !(allAllow(child, "delete") || allAllow(child, "edit") && (prose(child) || inlineFormula(child)))) return false
      }
      const oldOrder = previous.filter((_, index) => used.has(index))
      const newOrder = [...matches.values()].filter(child => parents.get(child) === old)
      // Moving a permitted item past a fixed sibling does not move that sibling.
      // Only the relative order of non-movable anchors must remain unchanged.
      // Formatting splits and joins text nodes on either side of a fixed
      // sibling. Those fragments have no stable identity to compare.
      const fixed = child => !(child.name === "#text" && allows(old, "edit")) && !allAllow(child, "move")
      const fixedBefore = oldOrder.filter(fixed)
      const fixedAfter = newOrder.filter(fixed)
      if(fixedBefore.some((child, index) => child !== fixedAfter[index])) return false
      for(let i = 0; i < current.length;) {
        const matched = matches.get(i)
        if(matched) { if(!compare(matched, current[i])) return false; i++; continue }
        let count = 0
        for(const template of templates(old)) {
          if(!template.length || template.some((_, offset) => matches.has(i + offset))) continue
          const added = current.slice(i, i + template.length)
          if(added.length === template.length && !added.some(hasPolicy) && same(templateShape(added), templateShape(template))) { count = template.length; break }
        }
        if(!count && allows(old, "edit") && (current[i].name === "#text" || prose(current[i], true) || inlineFormula(current[i])
          || old.namespace === svg && (old.name === "svg" || shapes.has(old.name)) && shapePart(current[i])
          || old.namespace === math && (old.name === "math" || tokens.has(old.name)) && formulaPart(current[i])
          || native(old) && Object.hasOwn(tableParts, old.name) && tableOf(old) && tableAddition(old, current[i], tableOf(old)))) count = 1
        if(!count && allows(old, "duplicate") && !hasPolicy(current[i])) {
          const candidate = [...oldIds.values()].find(node => allAllow(node, "duplicate")
            && policyOwner(node) === policyOwner(old) && same(templateShape([node]), templateShape([current[i]])))
          if(candidate) count = 1
        }
        if(!count) return false
        i += count
      }
      return true
    }
    // Only BODY is editable. Head instructions, resources and HTML attributes are immutable to readers.
    if(before.name !== "html" || after.name !== "html" || !same(before.attrs, after.attrs) || !same(before.policy, after.policy)) return false
    const oldHead = before.children.find(node => node.name === "head"), newHead = after.children.find(node => node.name === "head")
    if(!same(oldHead, newHead)) return false
    const oldBody = before.children.find(node => node.name === "body"), newBody = after.children.find(node => node.name === "body")
    if(!oldBody || !newBody) return false
    return compare(oldBody, newBody)
  }
  catch { return false }
}
