const unitNames = new Map<string, RegExp>([
  ["mass", /^(?:kg|g|mg|lb|oz|(?:milli|kilo)?grams?|pounds?|ounces?|tonnes?)$/i],
  ["volume", /^(?:m?l|(?:m|cm|mm)\^?3|(?:milli)?lit(?:er|re)s?|cubic (?:centi|milli)?met(?:er|re)s?|gallons?|pints?)$/i],
  ["length", /^(?:m|mm|cm|km|in|ft|mi|(?:centi|milli|kilo)?met(?:er|re)s?|inch(?:es)?|foot|feet|miles?|yards?)$/i],
  ["area", /^(?:(?:m|cm|mm|km)\^?2|square (?:centi|milli|kilo)?met(?:er|re)s?|hectares?|acres?)$/i],
  ["time", /^(?:s|min|h|ms|(?:milli)?seconds?|minutes?|hours?|days?|weeks?)$/i],
  ["temperature", /^(?:°[cf]|k|(?:degrees? )?(?:celsius|fahrenheit)|kelvins?)$/i],
])

const tidy = (text: string) => text.normalize("NFKC").replace(/\s+/gu, " ").trim()
const answer = (gap: Element) => (gap.textContent ?? "").trim()
const gapItem = "webwriter-gap-item"

/** Use placeholders in the clue without reading the saved answers as prose. */
function clueText(node: Node, gaps: Element[]): string {
  if(node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? ""
  if(node instanceof Element && node.localName === gapItem) {
    const index = gaps.length
    gaps.push(node)
    return `\u0000${index}\u0000`
  }
  return Array.from(node.childNodes, child => clueText(child, gaps)).join("")
}

/** Read the wrong alternatives that Tasks renders alongside the one checked answer. */
function dropdownChoices(gap: Element, pool: string[]) {
  const raw = gap.getAttribute("choices")
  if(raw === null) return pool
  let choices: unknown
  try { choices = JSON.parse(raw) }
  catch { return [] }
  return Array.isArray(choices) ? choices.filter((choice): choice is string => typeof choice === "string").map(choice => choice.trim()) : []
}

/** A bare unit-of-measure question makes no claim about precision or convention. */
function bareUnitClue(clause: string) {
  const unitQuestion = /^(?:the )?([a-z]+) (?:(?:can|could|may) be|is) (?:measured|expressed|reported) in \u0000(\d+)\u0000$/i.exec(clause)
    ?? /^(?:a|one) (?:common )?unit (?:of|for) ([a-z]+) is \u0000(\d+)\u0000$/i.exec(clause)
  if(!unitQuestion) return undefined
  const quantity = unitQuestion[1].toLowerCase()
  return {quantity, gap: Number(unitQuestion[2]), units: unitNames.get(quantity === "distance" ? "length" : quantity)}
}

const contextWords = (text: string) => ` ${tidy(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `
const qualifier = /\b(?:according to|as (?:defined|shown)|based on|base|defined|from (?:the |our |this )?(?:chart|table|diagram|guide|lesson|example)|given|preferred|scale|si|standard|symbol|used (?:by|in))\b/i
const customaryUnit = /^(?:lb|oz|pounds?|ounces?|gallons?|pints?|in|ft|mi|inch(?:es)?|foot|feet|miles?|yards?|acres?|°f|(?:degrees? )?fahrenheit)$/i

/** A conservative check of English inline unit dropdowns in the Tasks package.
 * Inline items grade one exact choice. Other question shapes can supply a
 * constraint the checker cannot infer, so leave those to the authoring guidance. */
export function ambiguousGapChoices(task: Element): string[] {
  if(task.namespaceURI !== "http://www.w3.org/1999/xhtml" || task.hasAttribute("grid")
    || ["self-assess", "ungraded"].includes(task.getAttribute("grading-method") ?? "")) return []
  const children = Array.from(task.children)
  const textBlocks = children.filter(element => !element.getAttribute("slot"))
  const context = tidy(children.filter(element => ["prompt", "hint"].includes(element.getAttribute("slot") ?? "")
    || !element.getAttribute("slot") && !element.querySelector(gapItem))
    .map(element => element.textContent ?? "").join(" "))
  if(qualifier.test(context)) return []
  const asksMetric = /\bmetric\b/i.test(context), asksCustomary = /\b(?:imperial|customary)\b/i.test(context)
  const inRequestedSystem = (unit: string) => asksMetric === asksCustomary || customaryUnit.test(tidy(unit)) === asksCustomary
  const contextTokens = contextWords(context)
  const pool = task.getAttribute("mode") === "dropdown" ? textBlocks
    .flatMap(block => Array.from(block.querySelectorAll(gapItem)))
    .filter(gap => gap.closest("webwriter-gap") === task).map(answer) : []

  const problems: string[] = []
  for(const block of textBlocks.filter(element => element.localName === "p")) {
    const gaps: Element[] = []
    const line = tidy(clueText(block, gaps))
    if(!gaps.length || gaps.some(gap => gap.closest("webwriter-gap") !== task)) continue
    const clauses = line.replace(/[.!?]$/, "").split(/(?:,? (?:and|while) |[.!?;] )/i).map(bareUnitClue)
    if(!clauses.every(clause => clause !== undefined)) continue
    for(const clause of clauses) {
      const gap = gaps[clause.gap], units = clause.units
      if(!gap || !units || gap.hasAttribute("distractors")) continue
      const key = answer(gap)
      if(!units.test(tidy(key)) || !inRequestedSystem(key)) continue
      const alternatives = [...new Set(dropdownChoices(gap, pool)
        .filter(choice => choice !== key && units.test(tidy(choice)) && inRequestedSystem(choice)))]
      if(!alternatives.length || [key, ...alternatives].some(choice => contextTokens.includes(contextWords(choice)))) continue
      problems.push(`${[key, ...alternatives].map(choice => JSON.stringify(choice)).join(", ")} all measure ${clause.quantity}. The dropdown accepts only ${JSON.stringify(key)}.`)
    }
  }
  return problems
}
