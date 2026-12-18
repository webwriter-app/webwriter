// Plugins of the custom elements manifest analyzer that `document` runs. They document widgets from the
// declarations their code runs on (settings, signals and effects), from `@data` tags that name the schema of
// a data block, and keep the manifest to the public API of the elements.
import {readFileSync, statSync} from "fs"
import {dirname, resolve} from "path"

export const lifecycleMethods = new Set(["connectedCallback", "disconnectedCallback", "attributeChangedCallback", "adoptedCallback",
  "shouldUpdate", "willUpdate", "update", "render", "firstUpdated", "updated"])
export const isPublic = member => !member.privacy || member.privacy === "public"

/**
 * Keeps the manifest to the API of the elements. The analyzer copies every member of a base class into
 * each subclass, private, protected and static ones included, so the manifest of a package whose widgets
 * share a base class was several times larger than their API. A subclass keeps the public instance API it
 * inherits: fields and methods other than lifecycle callbacks, attributes, events, slots, CSS parts,
 * properties and states. Private members are left out everywhere: they are never part of an element's API.
 */
export function inheritancePlugin() {
  return {
    name: "webwriter-inheritance",
    packageLinkPhase({customElementsManifest}) {
      for(const mod of customElementsManifest.modules ?? []) for(const declaration of mod.declarations ?? []) {
        if(!Array.isArray(declaration.members)) continue
        // The analyzer also marks a subclass's own override of a base member as inherited.
        declaration.members = declaration.members.filter(member => member.privacy !== "private"
          && (!member.inheritedFrom || isPublic(member) && !member.static && !lifecycleMethods.has(member.name)))
      }
    },
  }
}

const isRecord = value => Boolean(value) && typeof value === "object" && !Array.isArray(value)
/** A text as a sentence, so that more can follow it: labels such as "Show moons" have no full stop. */
const sentence = text => text && !/[.!?:]$/.test(text) ? `${text}.` : text
const kebab = name => name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)
/** The text of a label or description: a string, the source text of a localized object, or nothing. */
const plain = value => typeof value === "string" ? value.trim() : isRecord(value)
  ? plain(value._ ?? value.en ?? Object.values(value).find(item => typeof item === "string")) : ""

/**
 * Reads declarations that the widget code runs on and that are literal enough to read without running it:
 * `Settings(Base, {...})` from @webwriter/lit or `static settings`, and the instance fields or getters
 * `signals` and `effects`.
 * Objects may be given directly, as a constant of the same or an imported module (named, default,
 * re-exported or through a namespace), or as a field of another class. `...super.signals` and the
 * like are marked so that the plugin merges what the superclass declares. Texts that are functions are read
 * as the source text of their `msg("…")` call. A JSDoc comment on an entry describes it.
 */
function declarationReader(ts, root) {
  const parsed = new Map()
  const sourceFile = path => {
    if(!parsed.has(path)) parsed.set(path, ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true))
    return parsed.get(path)
  }
  const isFile = path => {
    try { return statSync(path).isFile() }
    catch { return false }
  }
  /** The module file a relative specifier names: the file itself, its TypeScript source, or a folder's index. */
  const moduleFile = (source, specifier) => {
    const base = resolve(root, dirname(source.fileName), specifier)
    const file = [base, base.replace(/\.[cm]?js$/, ".ts"), `${base}.ts`, `${base}.js`, resolve(base, "index.ts"), resolve(base, "index.js")].find(isFile)
    return file && sourceFile(file)
  }
  const unwrap = node => {
    while(node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)
      || ts.isSatisfiesExpression?.(node) || ts.isTypeAssertionExpression?.(node))) node = node.expression
    return node
  }
  const nameOf = name => name && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isPrivateIdentifier(name)) ? name.text : undefined
  const relative = statement => ts.isStringLiteral(statement.moduleSpecifier ?? {}) && statement.moduleSpecifier.text.startsWith(".")
  /** What a module exports under a name: a constant, a class, a default export, or a re-export. */
  function exported(name, source, depth = 0) {
    if(!source || depth > 6) return
    for(const statement of source.statements) {
      if(name === "default" && ts.isExportAssignment(statement)) return {node: statement.expression, source}
      if(ts.isExportDeclaration(statement)) {
        const clause = statement.exportClause
        if(clause && ts.isNamedExports(clause)) {
          const element = clause.elements.find(element => element.name.text === name)
          if(!element) continue
          const original = (element.propertyName ?? element.name).text
          return relative(statement) ? exported(original, moduleFile(source, statement.moduleSpecifier.text), depth + 1) : resolveName(original, source, depth + 1)
        }
        if(!clause && relative(statement)) {
          const found = exported(name, moduleFile(source, statement.moduleSpecifier.text), depth + 1)
          if(found) return found
        }
      }
    }
    return name === "default" ? undefined : resolveName(name, source, depth + 1, false)
  }
  /** The expression a name stands for: a constant or class of the module, or what a module it imports exports. */
  function resolveName(name, source, depth = 0, imports = true) {
    if(!source || depth > 6) return
    for(const statement of source.statements) {
      if(ts.isVariableStatement(statement)) for(const declaration of statement.declarationList.declarations) {
        if(nameOf(declaration.name) === name && declaration.initializer) return {node: declaration.initializer, source}
      }
      if(ts.isClassDeclaration(statement) && statement.name?.text === name) return {node: statement, source}
      if(!imports || !ts.isImportDeclaration(statement) || !relative(statement)) continue
      const clause = statement.importClause
      const file = () => moduleFile(source, statement.moduleSpecifier.text)
      if(clause?.name?.text === name) return exported("default", file(), depth + 1)
      const bindings = clause?.namedBindings
      if(bindings && ts.isNamespaceImport(bindings) && bindings.name.text === name) return {namespace: file()}
      const element = bindings && ts.isNamedImports(bindings) ? bindings.elements.find(element => element.name.text === name) : undefined
      if(element) return exported((element.propertyName ?? element.name).text, file(), depth + 1)
    }
  }
  /** The text of the first `msg("…")` call in a function, which is the source text of a translated label. */
  function messageText(node) {
    let found
    const visit = child => {
      if(found !== undefined) return
      if(ts.isCallExpression(child) && child.arguments[0] && ts.isStringLiteralLike(child.arguments[0])) {
        const callee = child.expression
        if(ts.isIdentifier(callee) && callee.text === "msg" || ts.isPropertyAccessExpression(callee) && callee.name.text === "msg") return void (found = child.arguments[0].text)
      }
      ts.forEachChild(child, visit)
    }
    visit(node)
    return found
  }
  /** A literal value, or undefined for what cannot be read without running the code. */
  function value(node, source, depth = 0) {
    node = unwrap(node)
    if(!node || depth > 8) return
    if(ts.isStringLiteralLike(node)) return node.text
    if(ts.isNumericLiteral(node)) return Number(node.text)
    if(ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(node.operand)) return -Number(node.operand.text)
    if(node.kind === ts.SyntaxKind.TrueKeyword) return true
    if(node.kind === ts.SyntaxKind.FalseKeyword) return false
    if(node.kind === ts.SyntaxKind.NullKeyword) return null
    if(ts.isArrayLiteralExpression(node)) return node.elements.map(element => value(element, source, depth + 1)).filter(item => item !== undefined)
    if(ts.isObjectLiteralExpression(node)) return Object.fromEntries(entries(node, source, depth).map(entry => [entry.name, entry.value]))
    if(ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return messageText(node)
    if(ts.isCallExpression(node) && (node.expression.text === "msg" || node.expression.name?.text === "msg")) return messageText(node)
    if(ts.isIdentifier(node)) {
      const target = resolveName(node.text, source)
      return target?.node ? value(target.node, target.source, depth + 1) : undefined
    }
    if(ts.isPropertyAccessExpression(node)) {
      const target = member(node, source, depth + 1)
      return target ? value(target.node, target.source, depth + 1) : undefined
    }
  }
  /** Follow a class field, a getter's returned literal, an imported name or an object property. */
  function member(node, source, depth) {
    if(depth > 8) return
    const expression = unwrap(node.expression)
    if(expression.kind === ts.SyntaxKind.ThisKeyword) {
      const owner = ts.findAncestor(node, ts.isClassDeclaration)
      const field = owner && classMember(ts, owner, node.name.text)
      return field ? {node: field, source} : undefined
    }
    const target = ts.isIdentifier(expression) ? resolveName(expression.text, source)
      : ts.isNewExpression(expression) ? {node: expression, source}
      : ts.isPropertyAccessExpression(expression) ? member(expression, source, depth + 1) : undefined
    if(!target) return
    if(target.namespace) return exported(node.name.text, target.namespace, depth + 1)
    const owner = unwrap(target.node)
    if(ts.isNewExpression(owner) && ts.isIdentifier(owner.expression)) {
      const type = resolveName(owner.expression.text, target.source)
      if(!type?.node || !ts.isClassDeclaration(type.node)) return
      const field = classMember(ts, type.node, node.name.text)
      return field ? {node: field, source: type.source} : undefined
    }
    if(ts.isClassDeclaration(owner)) {
      if(instanceDeclarations.has(node.name.text)) return
      const initializer = classMember(ts, owner, node.name.text, true)
      return initializer ? {node: initializer, source: target.source} : undefined
    }
    const found = object(owner, target.source, depth + 1)
    const property = found?.node.properties.find(property => ts.isPropertyAssignment(property) && nameOf(property.name) === node.name.text)
    return property ? {node: property.initializer, source: found.source} : undefined
  }
  /**
   * The entries of an object literal with their values and JSDoc text. Spread objects are merged in; a
   * spread of `super.x` marks the list with `inheritsSuper`, since only the plugin knows the superclass.
   */
  function entries(node, source, depth = 0) {
    const result = []
    for(const property of node.properties) {
      if(ts.isSpreadAssignment(property)) {
        const expression = unwrap(property.expression)
        if(ts.isPropertyAccessExpression(expression) && expression.expression.kind === ts.SyntaxKind.SuperKeyword) {
          result.inheritsSuper = true
          continue
        }
        const spread = object(expression, source, depth + 1)
        if(spread) {
          const inner = entries(spread.node, spread.source, depth + 1)
          result.push(...inner)
          if(inner.inheritsSuper) result.inheritsSuper = true
        }
        else result.unread = true
        continue
      }
      const name = nameOf(property.name)
      // Remember the presence of a method (in particular connect()) without evaluating its body.
      if(name !== undefined && ts.isMethodDeclaration(property)) {
        result.push({name})
        continue
      }
      if(name === undefined || !(ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property))) continue
      const item = ts.isPropertyAssignment(property) ? value(property.initializer, source, depth + 1) : value(property.name, source, depth + 1)
      const doc = ts.getJSDocCommentsAndTags(property).filter(ts.isJSDoc).map(jsdoc => ts.getTextOfJSDocComment(jsdoc.comment) ?? "").join("\n").trim()
      result.push({name, value: item, doc})
    }
    return result
  }
  /** The object literal an expression stands for, following constants, imports and class members. */
  function object(node, source, depth = 0) {
    node = unwrap(node)
    if(!node || depth > 6) return
    if(ts.isObjectLiteralExpression(node)) return {node, source}
    if(ts.isIdentifier(node)) {
      const target = resolveName(node.text, source)
      return target?.node ? object(target.node, target.source, depth + 1) : undefined
    }
    if(ts.isPropertyAccessExpression(node)) {
      const target = member(node, source, depth + 1)
      return target ? object(target.node, target.source, depth + 1) : undefined
    }
  }
  return {entries, object}
}

/** The call of a function named `name` in a class's `extends` expression, also inside other mixins. */
function findCall(ts, node, name) {
  if(!node) return
  if(ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) return node
  let found
  ts.forEachChild(node, child => { found ??= findCall(ts, child, name) })
  return found
}

const instanceDeclarations = new Set(["signals", "effects", "options"])

/** Never call a getter. Only a direct return can supply a declaration to the analyzer. */
function classMember(ts, node, name, isStatic = false) {
  const member = node.members.find(item => (ts.isPropertyDeclaration(item) || ts.isGetAccessorDeclaration(item))
    && Boolean(item.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.StaticKeyword)) === isStatic
    && item.name.text === name)
  return member?.initializer ?? member?.body?.statements.find(ts.isReturnStatement)?.expression
}

const choiceValues = options => Array.isArray(options) ? options.flatMap(choice => isRecord(choice)
  ? Array.isArray(choice.children) ? choiceValues(choice.children) : choice.value === undefined ? [] : [choice.value] : []) : []

const formats = {date: "YYYY-MM-DD", time: "HH:MM", "datetime-local": "YYYY-MM-DDTHH:MM", color: "#rrggbb"}

function settingKind({type, multiple}) {
  if(type === "checkbox" || type === "switch") return "boolean"
  if(type === "number" || type === "range" || type === "duration") return "number"
  return type === "tree" || type === "select" && multiple === true ? "list" : "string"
}

/** The attribute and property of a setting, as `Settings` from @webwriter/lit declares them. */
function settingApi(name, declaration, doc) {
  const kind = settingKind(declaration)
  // A boolean that defaults to true is stored by the presence of a negative attribute.
  const negative = kind === "boolean" && declaration.default === true
  const attribute = (typeof declaration.attribute === "string" ? declaration.attribute : negative ? `no-${kebab(name)}` : kebab(name)).toLowerCase()
  const choices = choiceValues(declaration.options)
  const union = choices.map(choice => JSON.stringify(choice)).join(" | ")
  const type = kind === "boolean" ? "boolean"
    : kind === "number" ? Array.isArray(declaration.steps) && declaration.steps.length ? declaration.steps.join(" | ") : "number"
    : kind === "list" ? choices.length ? `(${union})[]` : "string[]"
    : choices.length ? union
    : typeof declaration.type === "string" && !["text", "textarea", "radio", "segmented", "select"].includes(declaration.type) ? `string (${formats[declaration.type] ?? declaration.type})` : "string"
  const {min, max, step, unit, pattern} = declaration
  const notes = [
    typeof min === "number" && typeof max === "number" ? `From ${min} to ${max}${unit ? ` ${unit}` : ""}.` : typeof min === "number" ? `At least ${min}${unit ? ` ${unit}` : ""}.` : typeof max === "number" ? `At most ${max}${unit ? ` ${unit}` : ""}.` : unit ? `In ${unit}.` : "",
    typeof step === "number" ? `Steps of ${step}.` : "",
    typeof pattern === "string" ? `Matches \`${pattern}\`.` : "",
    kind === "list" ? "A JSON list." : "",
    negative ? "On unless this attribute is present." : "",
  ].filter(Boolean)
  const description = [sentence(doc || plain(declaration.description) || plain(declaration.label)), ...notes].filter(Boolean).join(" ")
  const defaultText = negative || declaration.default === undefined || kind === "boolean" && declaration.default === false ? undefined : JSON.stringify(declaration.default)
  return {attribute, type, description, default: defaultText, hasOwnDescription: Boolean(doc || plain(declaration.description))}
}

// What the settings helper of @webwriter/widget accepts as a value (settings.ts there). The checks below
// repeat its rules for defaults, so that a default the widget would change or keep although it is invalid
// is reported to the author; the documentation shows the declared default.
const DATE = String.raw`\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])`
const TIME = String.raw`([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,3})?)?`
const settingFormats = {date: new RegExp(`^${DATE}$`), time: new RegExp(`^${TIME}$`), "datetime-local": new RegExp(`^${DATE}T${TIME}$`), color: /^#[0-9a-f]{6}$/}

/** What is wrong with a setting's declared default, as a warning, or nothing when the widget uses it as declared. */
export function settingDefaultProblem(name, declaration) {
  const value = declaration.default
  if(value === undefined) return
  const declared = JSON.stringify(value)
  const changed = used => `the setting "${name}" declares the default ${declared}, but the widget uses ${JSON.stringify(used)}; declare that instead.`
  const invalid = reason => `the default ${declared} of the setting "${name}" ${reason}; the widget keeps it anyway, so declare a valid default.`
  const choices = choiceValues(declaration.options)
  const kind = settingKind(declaration)
  if(kind === "boolean") return typeof value === "boolean" ? undefined : invalid("is not true or false")
  if(kind === "number") {
    const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN
    if(!Number.isFinite(number)) return invalid("is not a number")
    const min = declaration.min ?? (declaration.type === "duration" ? 0 : -Infinity)
    const limited = Math.min(Math.max(number, min), declaration.max ?? Infinity)
    const steps = Array.isArray(declaration.steps) ? declaration.steps.filter(step => typeof step === "number") : []
    const used = steps.length ? steps.reduce((nearest, step) => Math.abs(step - limited) < Math.abs(nearest - limited) ? step : nearest) : limited
    return used === value ? undefined : changed(used)
  }
  if(kind === "list") {
    if(!Array.isArray(value) || !value.every(item => typeof item === "string")) return invalid("is not a list of texts")
    const unlisted = choices.length ? value.filter(item => !choices.includes(item)) : []
    return unlisted.length ? invalid(`lists ${unlisted.map(item => JSON.stringify(item)).join(", ")}, which ${unlisted.length === 1 ? "is not an option" : "are not options"}`) : undefined
  }
  if(typeof value !== "string" && typeof value !== "number") return invalid("is not a text")
  const text = declaration.type === "color" ? String(value).toLowerCase() : String(value)
  const format = typeof declaration.type === "string" ? settingFormats[declaration.type] : undefined
  if(format && !format.test(text)) return invalid(`does not have the ${declaration.type} format ${formats[declaration.type]}`)
  if(typeof declaration.minlength === "number" && text.length < declaration.minlength) return invalid(`is shorter than ${declaration.minlength} characters`)
  if(typeof declaration.maxlength === "number" && text.length > declaration.maxlength) return invalid(`is longer than ${declaration.maxlength} characters`)
  if(["select", "radio", "segmented"].includes(declaration.type) && choices.length && !choices.includes(text)) return invalid("is not one of its options")
  if(typeof declaration.pattern === "string") {
    try { if(!new RegExp(`^(?:${declaration.pattern})$`, "v").test(text)) return invalid(`does not match its pattern`) }
    catch { /* A pattern that does not compile limits nothing, as in the browser. */ }
  }
  return text === value ? undefined : changed(text)
}

/** `@data {schema} [selector] - description`: the schema is a package-relative file or the URL of a standard schema. */
export function parseDataTag(text) {
  const match = /^\{([^}]+)\}\s*([\s\S]*)$/.exec(text.trim())
  if(!match) return
  const [, schema, rest] = match
  let selector, description
  const dash = rest.search(/(^|\s)-\s/)
  if(dash >= 0) {
    selector = rest.slice(0, dash).trim() || undefined
    description = rest.slice(dash).replace(/^\s*-\s*/, "").trim()
  }
  else if(/^\S+$/.test(rest.trim())) selector = rest.trim()
  else description = rest.trim()
  return {schema: schema.trim(), ...selector ? {selector} : {}, description: (description ?? "").replaceAll(/\s*\n\s*/g, " ")}
}

/** An effect's attribute name as the editor accepts it (src/widget-effects.ts in the editor). */
const effectAttribute = /^[a-z_][a-z0-9_.-]*$/

/** Settings as attributes and properties of the declaration; called again after the analyzer's inheritance. */
function applySettings(declaration, settings, warn) {
  for(const {name, value, doc} of settings) {
    if(!isRecord(value)) {
      warn?.(`${declaration.name}: the setting "${name}" is computed; write it as an object literal so that it is documented.`)
      continue
    }
    const api = settingApi(name, value, doc)
    const problem = warn && settingDefaultProblem(name, value)
    if(problem) warn(`${declaration.name}: ${problem}`)
    declaration.attributes ??= []
    const existing = declaration.attributes.find(attribute => attribute.name?.toLowerCase() === api.attribute || attribute.fieldName === name)
    if(existing && !existing.fieldName) warn?.(`${declaration.name}: remove the @attr tag for "${api.attribute}"; the setting "${name}" declares it.`)
    const description = api.hasOwnDescription || !existing?.description ? api.description : existing.description
    const attribute = {name: api.attribute, fieldName: name, type: {text: api.type}, ...description ? {description} : {}, ...api.default ? {default: api.default} : {}}
    if(existing) {
      delete existing.default
      delete existing.inheritedFrom
      Object.assign(existing, attribute)
    }
    else declaration.attributes.push(attribute)
    declaration.members ??= []
    const member = declaration.members.find(item => item.kind === "field" && item.name === name && !item.static)
    const field = {kind: "field", name, type: {text: api.type}, ...description ? {description} : {}, ...api.default ? {default: api.default} : {}, attribute: api.attribute, reflects: true}
    if(member) {
      delete member.default
      delete member.inheritedFrom
      Object.assign(member, field)
    }
    else declaration.members.push(field)
  }
}

const effectAttributeOf = effect => ({name: effect.attribute, type: {text: "#id[signal]"},
  description: `${sentence(effect.description)}${effect.accepts?.length ? ` Reads a signal of shape ${effect.accepts.join(" or ")}.` : ""}`.trim()})

/**
 * Documents what the widget code declares: settings become attributes and properties, instance
 * signals and effects become the `signals` and `effects` of the declaration (effects are also
 * attributes), and `@data` tags become `dataBlocks` with their schema, copied in from the package's file.
 * A subclass can replace its inherited maps or spread a base getter with `...super.x`.
 * Attribute names are written as HTML reads them, in lowercase, and attributes of
 * private or protected properties are left out.
 */
export function declarationsPlugin({root = process.cwd(), warn = message => console.warn(message)} = {}) {
  let reader
  // What a class declares, applied once the analyzer has documented all of the module's members. The
  // entries also stand for classes that the analyzer drops later because their module does not export them.
  const pending = new Map()
  return {
    name: "webwriter-declarations",
    analyzePhase({ts, node, moduleDoc}) {
      if(!ts.isClassDeclaration(node) || !node.name) return
      const declaration = moduleDoc.declarations?.find(item => item.kind === "class" && item.name === node.name.text)
      if(!declaration) return
      reader ??= declarationReader(ts, root)
      const source = node.getSourceFile()
      const entriesOf = (expression, what) => {
        if(!expression) return
        const found = reader.object(expression, source)
        if(!found) {
          warn(`${declaration.name}: its ${what} cannot be read without running the code; write them as an object literal or a constant.`)
          return
        }
        const list = reader.entries(found.node, found.source)
        if(list.unread) warn(`${declaration.name}: part of its ${what} is spread in from something that cannot be read; those entries are not documented.`)
        return list
      }
      const settingsCall = findCall(ts, node.heritageClauses?.find(clause => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0]?.expression, "Settings")
      const settings = entriesOf(settingsCall?.arguments[1], "settings") ?? entriesOf(classMember(ts, node, "settings", true), "settings")
      const signals = entriesOf(classMember(ts, node, "signals"), "signals")
      const effects = entriesOf(classMember(ts, node, "effects"), "effects")
      const tags = ts.getJSDocTags(node)
      if(tags.some(tag => tag.tagName.text === "signal")) warn(`${declaration.name}: @signal tags are not read. Publish each signal in the instance's signals map.`)
      const dataBlocks = tags.filter(tag => tag.tagName.text === "data").flatMap(tag => {
        const parsed = parseDataTag(ts.getTextOfJSDocComment(tag.comment) ?? "")
        if(!parsed) {
          warn(`${declaration.name}: write @data as @data {schema} selector - description, where the selector is optional.`)
          return []
        }
        if(/^[a-z][a-z0-9+.-]*:/i.test(parsed.schema)) return [parsed]
        try {
          const schema = JSON.parse(readFileSync(resolve(root, parsed.schema.replace(/^\.\//, "")), "utf8"))
          if(!isRecord(schema)) throw new Error("it is not a JSON object")
          if(!schema.$schema) warn(`${declaration.name}: the schema ${parsed.schema} has no $schema.`)
          return [{...parsed, schema}]
        }
        catch(error) {
          warn(`${declaration.name}: could not read the schema ${parsed.schema} (${error.message}).`)
          return [parsed]
        }
      })
      pending.set(declaration, {path: moduleDoc.path, settings, signals, effects, dataBlocks})
    },
    moduleLinkPhase({moduleDoc}) {
      for(const declaration of moduleDoc.declarations ?? []) {
        const declared = pending.get(declaration)
        if(!declared) continue
        if(declared.settings) applySettings(declaration, declared.settings, warn)
        if(declared.signals) declaration.signals = declared.signals.filter(({value}) => isRecord(value) && Object.hasOwn(value, "signal")).map(({name, value, doc}) => ({name,
          ...plain(value.shape) ? {shape: plain(value.shape)} : {}, description: doc || plain(value.description) || plain(value.label)}))
        if(declared.effects) {
          declaration.effects = declared.effects.filter(({value}) => isRecord(value) && Object.hasOwn(value, "connect")).flatMap(({name, value, doc}) => {
            // The editor ignores effects under other names, so documenting them would mislead.
            if(!effectAttribute.test(name)) {
              warn(`${declaration.name}: the effect "${name}" is ignored by WebWriter; name effects in lowercase, such as "${kebab(name)}".`)
              return []
            }
            return [{attribute: name, ...Array.isArray(value.accepts) ? {accepts: value.accepts.filter(shape => typeof shape === "string")} : {},
              description: doc || plain(value.description) || plain(value.label)}]
          })
          declaration.attributes ??= []
          for(const effect of declaration.effects) {
            if(!declaration.attributes.some(attribute => attribute.name?.toLowerCase() === effect.attribute)) declaration.attributes.push(effectAttributeOf(effect))
          }
        }
        if(declared.dataBlocks.length) declaration.dataBlocks = declared.dataBlocks
        // A map already documented above should not also appear as a raw property.
        if(declaration.members) declaration.members = declaration.members.filter(member => {
          if(member.kind !== "field") return true
          if(member.static) return !instanceDeclarations.has(member.name) && !(member.name === "settings" && declared.settings)
          return member.name !== "conversions" && !(member.name === "signals" && declared.signals || member.name === "effects" && declared.effects)
        })
      }
    },
    packageLinkPhase({customElementsManifest}) {
      const exported = (customElementsManifest.modules ?? []).flatMap(mod => (mod.declarations ?? [])
        .filter(declaration => declaration.kind === "class").map(declaration => ({path: mod.path, declaration})))
      const classes = [...exported, ...[...pending].filter(([declaration]) => !exported.some(item => item.declaration === declaration))
        .map(([declaration, declared]) => ({path: declared.path, declaration}))]
      // The analyzer names a superclass's module as imported, with or without its extension.
      const modulePath = path => path.replace(/^\.?\//, "").replace(/\.[cm]?[jt]sx?$/, "")
      const find = reference => reference && classes.find(({path, declaration}) => declaration.name === reference.name
        && (!reference.module || modulePath(path) === modulePath(reference.module)))?.declaration
      const keyOf = item => item.name ?? item.attribute
      // What a class has of signals, effects or data blocks: its own, its own merged over its superclass's
      // where it spreads `super.x` in, or else its superclass's.
      const memo = new Map()
      const inherited = (declaration, key, depth = 0) => {
        const id = `${key}:${classes.findIndex(item => item.declaration === declaration)}`
        if(memo.has(id)) return memo.get(id)
        // A class without @data tags has no data blocks of its own. An empty map replaces its superclass's.
        const declared = key === "dataBlocks" ? pending.get(declaration)?.dataBlocks.length : pending.get(declaration)?.[key]
        const own = declared ? declaration[key] ?? [] : declaration[key]
        const parent = depth < 20 ? find(declaration.superclass) : undefined
        let result = own
        if(own === undefined) result = parent ? inherited(parent, key, depth + 1) : undefined
        else if(declared?.inheritsSuper && parent) {
          const names = new Set(own.map(keyOf))
          result = [...(inherited(parent, key, depth + 1) ?? []).filter(item => !names.has(keyOf(item))), ...own]
        }
        memo.set(id, result)
        return result
      }
      for(const {declaration} of classes) {
        for(const key of ["signals", "effects", "dataBlocks"]) {
          const result = inherited(declaration, key)
          if(result?.length) declaration[key] = result
          else delete declaration[key]
        }
        // Effects a class no longer has, because its own replace its superclass's, are not its attributes.
        if(pending.get(declaration)?.effects) {
          const names = new Set((declaration.effects ?? []).map(effect => effect.attribute))
          declaration.attributes = declaration.attributes?.filter(attribute => attribute.type?.text !== "#id[signal]" || names.has(attribute.name?.toLowerCase()))
          for(const effect of declaration.effects ?? []) {
            if(!declaration.attributes?.some(attribute => attribute.name?.toLowerCase() === effect.attribute)) (declaration.attributes ??= []).push(effectAttributeOf(effect))
          }
        }
        // The analyzer's inheritance merges a base's attribute types over a subclass's own settings.
        const settings = pending.get(declaration)?.settings
        if(settings) applySettings(declaration, settings)
        // The analyzer leaves the description empty when a class has only a summary.
        if(!declaration.description?.trim() && declaration.summary?.trim()) declaration.description = declaration.summary
        // HTML reads attribute names in lowercase, whatever case the property declares.
        const hidden = new Set((declaration.members ?? []).filter(member => member.privacy === "private" || member.privacy === "protected" || member.name?.startsWith("#")).map(member => member.name))
        // WebWriter sets contenteditable on a widget while editing; authors never write it.
        const seen = new Set(["contenteditable"])
        declaration.attributes = declaration.attributes?.filter(attribute => {
          attribute.name = attribute.name?.toLowerCase()
          if(!attribute.name || seen.has(attribute.name) || hidden.has(attribute.fieldName)) return false
          seen.add(attribute.name)
          return true
        })
        if(declaration.attributes && !declaration.attributes.length) delete declaration.attributes
        for(const member of declaration.members ?? []) if(typeof member.attribute === "string") member.attribute = member.attribute.toLowerCase()
        // Text after a block tag such as @slot belongs to that tag, which hides class prose there.
        if(!exported.some(item => item.declaration === declaration)) continue
        for(const [kind, items] of [["slot", declaration.slots], ["CSS part", declaration.cssParts], ["CSS property", declaration.cssProperties], ["event", declaration.events]]) {
          for(const item of items ?? []) if(/\n\s*\n/.test(item.description ?? "")) warn(`${declaration.name}: the ${kind} "${item.name}" has several paragraphs; text after a block tag belongs to it, so move class prose before the tags.`)
        }
      }
    },
  }
}
