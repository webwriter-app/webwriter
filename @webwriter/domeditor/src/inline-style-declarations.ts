import {TokenType, tokenize, type CSSToken} from "@csstools/css-tokenizer"

export type ValidatedStyleEntry = {
  name: string
  value: string | null
  priority: "" | "important"
}

export function parseInlineStyle(element: Element) {
  const style = element.ownerDocument.createElement("span").style
  style.cssText = element.getAttribute("style") ?? ""
  return style
}

type StyleSegment = {text: string, name?: string}
type ScannedStyleSegment = StyleSegment & {offset: number, tokens: CSSToken[]}

const propertyKey = (name: string) => name.startsWith("--") ? name : name.toLowerCase()

function styleDeclarationSegments(cssText: string) {
  const segments: ScannedStyleSegment[] = []
  let offset = 0, depth = 0
  let tokens: CSSToken[] = []
  const add = (end: number) => {
    const [first, second] = tokens
    const name = first?.[0] === TokenType.Ident && second?.[0] === TokenType.Colon ? first[4].value : undefined
    segments.push({text: cssText.slice(offset, end), name, offset, tokens})
  }
  for(const token of tokenize({css: cssText})) {
    const [type, , start, end] = token
    if(type === TokenType.Function || type === TokenType.OpenParen || type === TokenType.OpenSquare || type === TokenType.OpenCurly) depth++
    else if(type === TokenType.CloseParen || type === TokenType.CloseSquare || type === TokenType.CloseCurly) depth = Math.max(0, depth - 1)
    if(type === TokenType.Semicolon && depth === 0) {
      add(start)
      offset = end + 1
      tokens = []
    }
    else if(type !== TokenType.Whitespace && type !== TokenType.Comment && type !== TokenType.EOF) tokens.push(token)
  }
  add(cssText.length)
  return segments
}

function readStyleDeclarations(segments: ScannedStyleSegment[]) {
  const declarations = new Map<string, {value: string, priority: "" | "important"}>()
  for(const {text, tokens, offset} of segments) {
    // The style inspector historically reads through malformed prefixes.
    // Rewriting still targets only a direct property followed by a colon.
    let property: string | undefined
    const colonIndex = tokens.findIndex(token => {
      if(property === undefined) {
        if(token[0] === TokenType.Ident) property = token[4].value
      }
      else if(token[0] === TokenType.Colon) return true
      else property = ""
      return false
    })
    if(property === undefined || colonIndex < 0) continue
    const last = tokens.at(-1), beforeLast = tokens.at(-2)
    const important = tokens.length > colonIndex + 2
      && last?.[0] === TokenType.Ident && last[4].value.toLowerCase() === "important"
      && beforeLast?.[0] === TokenType.Delim && beforeLast[1] === "!"
    const sourceStart = tokens[colonIndex][3] + 1 - offset
    const sourceEnd = important ? beforeLast[2] - offset : text.length
    const key = propertyKey(property)
    const previous = declarations.get(key)
    if(!previous?.priority || important) {
      declarations.set(key, {value: text.slice(sourceStart, sourceEnd).trim(), priority: important ? "important" : ""})
    }
  }
  return declarations
}

/** CSSOM exposes values for shorthand-expanded longhands. Read the original
 * declaration names from the reflected style attribute to distinguish those
 * values from longhands the author declared directly. */
export const authoredStyleDeclarations = (cssText: string) => readStyleDeclarations(styleDeclarationSegments(cssText))

const directionalLonghands: Record<string, string[]> = {
  margin: ["top", "right", "bottom", "left", "block-start", "block-end", "inline-start", "inline-end"].map(side => `margin-${side}`),
  padding: ["top", "right", "bottom", "left", "block-start", "block-end", "inline-start", "inline-end"].map(side => `padding-${side}`),
  "border-width": ["top", "right", "bottom", "left", "block-start", "block-end", "inline-start", "inline-end"].flatMap(side => [`border-${side}`, `border-${side}-width`]),
  "border-style": ["top", "right", "bottom", "left", "block-start", "block-end", "inline-start", "inline-end"].flatMap(side => [`border-${side}`, `border-${side}-style`]),
  "border-color": ["top", "right", "bottom", "left", "block-start", "block-end", "inline-start", "inline-end"].flatMap(side => [`border-${side}`, `border-${side}-color`]),
  "border-radius": ["top-left", "top-right", "bottom-right", "bottom-left", "start-start", "start-end", "end-start", "end-end"].map(corner => `border-${corner}-radius`),
}
const directionalFamilyProperties = new Set([
  ...Object.keys(directionalLonghands), "border",
  ...Object.values(directionalLonghands).flat(),
  "border-block", "border-inline",
  "border-block-start", "border-block-end", "border-inline-start", "border-inline-end",
])

function rewriteStyleSegments(segments: StyleSegment[], entries: ValidatedStyleEntry[], append: boolean) {
  const remaining = new Map(entries.map(entry => [propertyKey(entry.name), entry]))
  const lastIndexByKey = new Map<string, number>()
  segments.forEach((segment, index) => {
    if(segment.name) lastIndexByKey.set(propertyKey(segment.name), index)
  })
  const result: StyleSegment[] = []
  const insert = (entry: ValidatedStyleEntry, leading = "") => {
    if(entry.value === null) return
    const directional = directionalLonghands[entry.name]
    const index = directional ? result.findIndex(candidate => candidate.name && directional.includes(candidate.name)) : -1
    const text = `${leading}${entry.name}: ${entry.value}${entry.priority ? " !important" : ""}`
    // Generated editing controls use plain names. Decode an authored escape
    // or other unusual spelling with the same rules as the original source.
    const name = /^(?:--|-?[_a-z])[-_a-z0-9]*$/i.test(entry.name)
      ? entry.name : styleDeclarationSegments(text)[0].name
    const candidate = {text, name}
    if(index < 0) result.push(candidate)
    else result.splice(index, 0, candidate)
  }
  for(const [index, segment] of segments.entries()) {
    const key = segment.name ? propertyKey(segment.name) : undefined
    const entry = key ? remaining.get(key) : undefined
    if(!entry) {
      result.push(segment)
      continue
    }
    // Keep the last duplicate declaration, matching CSSStyleDeclaration.setProperty.
    if(lastIndexByKey.get(key!) !== index || append) continue
    remaining.delete(key!)
    insert(entry, segment.text.match(/^\s*/)?.[0])
  }
  for(const entry of remaining.values()) insert(entry)
  return result
}

function writeStyleSegments(target: Element, segments: StyleSegment[]) {
  const cssText = segments.map(segment => segment.text).join(";")
  if(cssText.trim()) target.setAttribute("style", cssText)
  else target.removeAttribute("style")
}

export const applyRawStyleEntries = (target: Element, entries: ValidatedStyleEntry[], append = false) => {
  const source = target.getAttribute("style") ?? ""
  writeStyleSegments(target, rewriteStyleSegments(styleDeclarationSegments(source), entries, append))
}

const preserveDirectionalFamilyDeclarations = (target: Element, declarations: StyleSegment[]) => {
  if(!declarations.length) return
  const preserved = declarations.filter(segment => segment.name && directionalFamilyProperties.has(segment.name.toLowerCase()))
  const current = styleDeclarationSegments(target.getAttribute("style") ?? "")
    .filter(segment => !segment.name || !directionalFamilyProperties.has(segment.name.toLowerCase()))
  writeStyleSegments(target, [...current, ...preserved])
}

/** Apply supported declarations with CSSOM, preserving authored directional
 * shorthands and longhands that CSSOM would otherwise collapse or reorder. */
export function applyInlineStyleEntries(target: Element, style: CSSStyleDeclaration, entries: ValidatedStyleEntry[]) {
  const isDirectionalFamily = (name: string) => directionalFamilyProperties.has(name.toLowerCase())
  const segments = styleDeclarationSegments(target.getAttribute("style") ?? "")
  const rawEntries = entries.filter(({name}) => isDirectionalFamily(name))
  const clearedBorderParts = new Set(entries.filter(entry => entry.value === null
    && ["border-width", "border-style", "border-color"].includes(entry.name)).map(entry => entry.name.slice("border-".length)))
  if(clearedBorderParts.size) {
    const declarations = readStyleDeclarations(segments)
    const sideNames = ["top", "right", "bottom", "left", "block-start", "block-end", "inline-start", "inline-end"]
    for(const side of sideNames) {
      const shorthand = `border-${side}`
      if(!declarations.has(shorthand)) continue
      rawEntries.push({name: shorthand, value: null, priority: ""})
      for(const part of ["width", "style", "color"]) {
        rawEntries.push({name: `border-${side}-${part}`, value: null, priority: ""})
        if(clearedBorderParts.has(part)) continue
        const property = `border-${side}-${part}`
        const value = style.getPropertyValue(property)
        if(value) rawEntries.push({name: property, value, priority: style.getPropertyPriority(property) === "important" ? "important" : ""})
      }
    }
    for(const side of sideNames) for(const part of clearedBorderParts) {
      rawEntries.push({name: `border-${side}-${part}`, value: null, priority: ""})
    }
  }
  const cssomEntries = entries.filter(({name}) => !isDirectionalFamily(name))
  if(rawEntries.length) writeStyleSegments(target, rewriteStyleSegments(segments, rawEntries, false))
  if(!cssomEntries.length) return
  const declarationsToPreserve = rawEntries.length ? styleDeclarationSegments(target.getAttribute("style") ?? "") : segments
  for(const {name, value, priority} of cssomEntries) {
    if(value === null) style.removeProperty(name)
    else style.setProperty(name, value, priority)
  }
  preserveDirectionalFamilyDeclarations(target, declarationsToPreserve)
}
