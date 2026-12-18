/**
 * Checks of widget markup that an AI proposes, against the authoring reference
 * its packages declare (see ai-widget-reference.ts): current elements, their
 * attributes and values, data blocks and their schemas, and references to
 * signals. They find what a model can fix before the change is shown; whether
 * the content is right stays the model's and the author's judgement.
 */
import type {AIWidgetElementReference} from "./ai-widget-reference"
import type {AIChangeOperation} from "./ai-tools"
import {getInertDocument} from "./utility"
import {isScopedWidgetDataBlock, widgetDataBlock} from "../../widget/widget-data-block.js"

type SchemaValidator = {validate(value: unknown): {valid: boolean, errors: {instanceLocation: string, error: string}[]}}

const globalAttributes = /^(id|class|style|slot|part|exportparts|title|lang|dir|hidden|tabindex|contenteditable|draggable|referee-players|role|translate|inert|popover|autofocus|is|nonce|data-.*|aria-.*)$/
const validators = new WeakMap<object, Promise<SchemaValidator>>()

/** A validator for a package's JSON Schema; loaded only when a proposal has a data block to check. */
function schemaValidator(schema: object) {
  let validator = validators.get(schema)
  if(!validator) {
    validator = import("@cfworker/json-schema").then(({Validator}) => new Validator(schema as never, "2020-12", false) as SchemaValidator)
      .catch(error => {
        validators.delete(schema)
        throw new Error(`The widget data schema could not be checked because its JSON Schema validator is unavailable: ${error instanceof Error ? error.message : String(error)}`)
      })
    validators.set(schema, validator)
  }
  return validator
}

/** HTML fragments checked by both editor hosts, including the complete clones
 * of existing widget hosts changed through set_attributes. */
export function aiWidgetMarkupFragments(operations: AIChangeOperation[], configuredWidgets: string[] = []): ParentNode[] {
  const markup = operations.flatMap(operation => [
    ...("html" in operation && typeof operation.html === "string" ? [operation.html] : []),
    ...("slides" in operation && Array.isArray(operation.slides) ? operation.slides.filter((html): html is string => typeof html === "string") : []),
  ])
  const inert = getInertDocument()
  return [...markup, ...configuredWidgets].map(html => {
    const template = inert.createElement("template")
    template.innerHTML = html
    return template.content
  })
}

/** The block a reference names: by selector among the widget's children, or its data block as WebWriter picks it. */
function dataBlock(element: Element, selector?: string) {
  const children = Array.from(element.children)
  if(selector) {
    try { return children.find(child => child.matches(selector)) }
    catch { return undefined }
  }
  return widgetDataBlock(element)
}

/** The words of a type such as `"a" | "b"` or `("a" | "b")[]`, when it is made of them only. */
const literalWords = (type: string) => {
  const match = /^\(?((?:\s*(["'])[^"']*\2\s*\|?)+)\)?(\[\])?$/.exec(type.trim())
  return match ? {words: match[1].split("|").map(word => word.trim().slice(1, -1)), list: Boolean(match[3])} : undefined
}

/**
 * Problems in the widgets of `fragments`, the HTML a proposal inserts or
 * writes, for the elements of the packages the reference describes (`elements`,
 * by tag, with all their attributes, before shareAttributes). `packageTags` are all tags of those packages, current or legacy, so
 * that a legacy or unknown element of a package is reported too. Each problem
 * says what to change.
 */
export async function aiWidgetMarkupProblems(fragments: ParentNode[], elements: Map<string, AIWidgetElementReference>, packageTags: Set<string>): Promise<string[]> {
  const problems: string[] = []
  const ids = new Map<string, Element>()
  for(const fragment of fragments) for(const element of fragment.querySelectorAll("[id]")) ids.set(element.id, element)
  for(const fragment of fragments) for(const element of fragment.querySelectorAll("*")) {
    const tag = element.localName
    if(!packageTags.has(tag) && !elements.has(tag)) continue
    const reference = elements.get(tag)
    if(!reference) { problems.push(`<${tag}> is not a current element of its package: use the elements its reference lists.`); continue }
    for(const name of element.getAttributeNames()) {
      // A declared attribute is checked even under a global name, such as an effect named data-from.
      const attribute = reference.attributes.find(candidate => candidate.name.toLowerCase() === name)
      if(!attribute) {
        if(!globalAttributes.test(name)) problems.push(`<${tag}> has no attribute "${name}": remove it or use one the reference lists.`)
        continue
      }
      const type = attribute.type.trim(), value = element.getAttribute(name) ?? ""
      const literals = literalWords(type)
      if(literals && !literals.list && !literals.words.includes(value)) problems.push(`<${tag} ${name}="${value}">: the value must be one of ${type}.`)
      else if(literals?.list && value.trim()) {
        let items: unknown
        try { items = JSON.parse(value) }
        catch { items = value.trim().split(/[\s,]+/) }
        const unknown = Array.isArray(items) ? items.filter(item => typeof item !== "string" || !literals.words.includes(item)) : [value]
        if(unknown.length) problems.push(`<${tag} ${name}="${value}">: the items must be among ${literals.words.map(word => JSON.stringify(word)).join(", ")}.`)
      }
      else if(type === "number" && value.trim() && Number.isNaN(Number(value))) problems.push(`<${tag} ${name}="${value}">: the value must be a number.`)
      else if(/\[\]$|^(Record|Array)<|^\{/.test(type) && !type.split("|").some(part => part.trim() === "string") && value.trim()) {
        try { JSON.parse(value) }
        catch { problems.push(`<${tag} ${name}>: the value must be JSON of type ${type}.`) }
      }
      if(type === "#id[signal]") {
        const target = /^#([^[\]\s]+)\[([^[\]\s]+)\]$/.exec(value.trim())
        if(!target) problems.push(`<${tag} ${name}="${value}">: write a signal reference as #id[signal].`)
        else {
          const source = ids.get(target[1])
          const signals = source && elements.get(source.localName)?.signals
          if(signals && !signals.some(signal => signal.name === target[2])) problems.push(`<${tag} ${name}="${value}">: <${source!.localName} id="${target[1]}"> publishes no signal "${target[2]}"; it publishes ${signals.map(signal => signal.name).join(", ") || "none"}.`)
        }
      }
    }
    for(const child of element.children) {
      if(child.localName === "script" && child.getAttribute("slot") === "data" && !isScopedWidgetDataBlock(child)) {
        problems.push(`<${tag}> needs an inline application/json script for slot="data".`)
      }
    }
    for(const declared of reference.dataBlocks ?? []) {
      const block = dataBlock(element, declared.selector)
      if(!block || block.getAttribute("slot") === "data" && !isScopedWidgetDataBlock(block)) continue
      const where = `<${tag}>${declared.selector ? ` ${declared.selector}` : " data block"}`
      // A widget may explicitly describe a separate, local XML document.
      if(/xml/i.test(block.getAttribute("type") ?? "")) {
        const error = new DOMParser().parseFromString(block.textContent ?? "", "application/xml").getElementsByTagName("parsererror")[0]
        if(error) problems.push(`${where}: the XML is not well-formed (${(error.textContent ?? "").trim().split("\n")[0].slice(0, 160)}).`)
        continue
      }
      if(declared.schema === undefined) continue
      if(!declared.schema || typeof declared.schema !== "object") {
        throw new Error(`${where}: the declared data schema is not an inline JSON Schema and cannot be checked.`)
      }
      let data: unknown
      const text = block.textContent ?? ""
      try { data = JSON.parse(text) }
      catch(error) {
        // A position alone is hard to act on in a long block; the text around it shows the mistake.
        const message = error instanceof Error ? error.message : String(error)
        const position = Number(/position (\d+)/.exec(message)?.[1])
        const context = Number.isFinite(position) ? ` here: …${text.slice(Math.max(0, position - 60), position)}⟨HERE⟩${text.slice(position, position + 30)}…` : ""
        problems.push(`${where}: the text must be JSON (${message})${context}.`)
        continue
      }
      const result = (await schemaValidator(declared.schema)).validate(data)
      // The validator reports every failing keyword along the path; the deepest ones say what to change.
      const errors = (result?.errors ?? []).filter((error, index, all) => !all.some((other, otherIndex) => otherIndex !== index && other.instanceLocation.startsWith(`${error.instanceLocation}/`)))
      problems.push(...errors.slice(0, 6).map(error => `${where} ${error.instanceLocation.replace(/^#/, "") || "(the whole value)"}: ${error.error} (see the block's schema in the reference).`))
    }
  }
  return [...new Set(problems)]
}
