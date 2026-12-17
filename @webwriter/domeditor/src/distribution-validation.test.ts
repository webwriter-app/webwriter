// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {emptyDistributionConfig} from "./distribution.js"
import type {DistributionConfig} from "./distribution.js"
import {validateDistributionChange, type DistributionNode} from "./distribution-validation.js"

const htmlNamespace = "http://www.w3.org/1999/xhtml"

type PolicyFixture = {target: string; config: DistributionConfig}
function snapshot(node: Node, policies: Map<string, DistributionConfig> = new Map()): DistributionNode {
  if(node.nodeType === Node.ELEMENT_NODE) {
    const element = node as Element
    const attrs = Object.fromEntries(Array.from(element.attributes)
      .sort((a, b) => a.name.localeCompare(b.name)).map(attribute => [attribute.name, attribute.value]))
    const id = element.id || element.localName
    return {name: element.localName, namespace: element.namespaceURI ?? undefined, attrs,
      ...(policies.has(id) ? {policy: policies.get(id)} : {}),
      children: Array.from(element.childNodes, child => snapshot(child, policies))}
  }
  if(node.nodeType === Node.TEXT_NODE) return {name: "#text", value: node.nodeValue ?? ""}
  if(node.nodeType === Node.COMMENT_NODE) return {name: "#comment", value: node.nodeValue ?? ""}
  if(node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) {
    const instruction = node as ProcessingInstruction
    return {name: instruction.target, value: instruction.data}
  }
  return {name: `#node-${node.nodeType}`, value: node.nodeValue ?? ""}
}

function parseDocument(markup: string): Document {
  return new DOMParser().parseFromString(markup, "text/html")
}

function parseFragment(html: string): DistributionNode[] {
  const template = document.createElement("template")
  template.innerHTML = html
  return Array.from(template.content.childNodes, node => snapshot(node))
}

function validate(beforeMarkup: string, afterMarkup: string, fixtures: PolicyFixture[] = []) {
  const policies = new Map(fixtures.map(({target, config}) => [target, config]))
  return validateDistributionChange(snapshot(parseDocument(beforeMarkup).documentElement, policies), snapshot(parseDocument(afterMarkup).documentElement, policies), parseFragment)
}

function rootConfig(permissions: DistributionConfig["permissions"] = [], add: string[] = [], items: DistributionConfig["items"] = []): PolicyFixture {
  return {target: "body", config: {...emptyDistributionConfig(), permissions, add, items}}
}

const fixture = (target: string, config: DistributionConfig): PolicyFixture => ({target, config})

const emptyRoot = '<html id="root"><head></head><body></body></html>'

describe("validateDistributionChange", () => {
  it("allows specific native options under Edit and keeps appearance, identity and embedding separate", () => {
    const edit = [rootConfig(["edit"])]
    for(const [tag, attribute] of [
      ["ol", 'start="-3" reversed type="i"'], ["li", 'value="23"'], ["blockquote", 'cite="https://example.org"'],
      ["audio", 'muted loop aria-label="Track"'], ["video", 'poster="./cover.jpg"'], ["iframe", 'aria-label="Map"'],
      ["svg", 'aria-label="Chart"'], ["details", "open"],
    ]) {
      const before = `<${tag}></${tag}>`, after = `<${tag} ${attribute}></${tag}>`
      expect(validate(before, after, edit), tag).toBe(true)
      expect(validate(after, before, edit), tag).toBe(true)
      expect(validate(before, after, [rootConfig(["style", "move"])]), tag).toBe(false)
    }
    for(const [tag, attribute] of [
      ["blockquote", 'cite="javascript:alert(1)"'], ["ol", 'type="disc"'], ["ol", 'start="1.2"'],
      ["li", 'value="many"'], ["iframe", 'src="https://example.org"'], ["iframe", 'allow="camera"'],
      ["video", 'poster="data:fake"'], ["svg", 'id="replacement"'], ["p", 'style="color:red"'],
    ]) expect(validate(`<${tag}></${tag}>`, `<${tag} ${attribute}></${tag}>`, edit), attribute).toBe(false)
  })

  it("limits heading and list conversions to native siblings within one inherited edit policy", () => {
    for(const [before, after] of [
      ['<h1 id="kept">Heading</h1>', '<h3 id="kept">Heading</h3>'],
      ['<ul id="kept"><li>Item</li></ul>', '<ol id="kept"><li>Item</li></ol>'],
    ]) {
      const edit = rootConfig(["edit"])
      expect(validate(before, after, [edit])).toBe(true)
      expect(validate(before, after, [rootConfig(["style"])])).toBe(false)
      expect(validate(before, after, [edit, fixture("kept", edit.config)])).toBe(false)
      expect(validate(before, after.replace("kept", "other"), [edit])).toBe(false)
      expect(validate(before, after.replace('id="kept"', 'id="kept" is="custom-element"'), [edit])).toBe(false)
      expect(validate(before, '<div id="kept"></div>', [edit])).toBe(false)
    }
  })

  it("allows drawing inside an editable SVG without granting arbitrary markup, IDs or document insertion", () => {
    const policies = [fixture("drawing", {...emptyDistributionConfig(), permissions: ["edit"]})]
    const drawing = (content = "") => `<svg id="drawing">${content}</svg><p>Locked</p>`
    const path = '<path d="M1 1L4 5" stroke="#334155" fill="none"></path>'
    expect(validate(drawing(), drawing(path), policies)).toBe(true)
    expect(validate(drawing(path), drawing(path.replace("4 5", "6 7")), policies)).toBe(true)
    expect(validate(drawing(), drawing(path), [rootConfig(["move"])])).toBe(false)
    expect(validate(drawing(), drawing(path) + "<svg></svg>", policies)).toBe(false)
    for(const extra of ['<script></script>', '<foreignObject><p>HTML</p></foreignObject>',
      '<g><path onclick="run()"></path></g>', '<path fill="url(https://other.example/paint)"></path>',
      '<path style="display:none"></path>', '<path id="chosen"></path>', '<use href="#external"></use>']) {
      expect(validate(drawing(), drawing(extra), policies), extra).toBe(false)
    }
    const restricted = [...policies, fixture("locked", emptyDistributionConfig())]
    expect(validate(drawing('<g id="locked"></g>'), drawing(`<g id="locked">${path}</g>`), restricted)).toBe(false)
  })

  it("accepts a widget submission in a view-only region and limits it to the boolean attribute", () => {
    const draft = '<x-quiz id="quiz" answer="true"></x-quiz><p>Text</p>'
    const submitted = draft.replace('answer="true"', 'answer="true" submitted=""')
    const configs = [rootConfig()]
    expect(validate(draft, submitted, configs)).toBe(true)
    expect(validate(submitted, draft, configs)).toBe(true)
    expect(validate(draft, submitted.replace('submitted=""', 'submitted="answer"'), configs)).toBe(false)
    expect(validate(draft, submitted.replace('answer="true"', 'answer="false"'), configs)).toBe(false)
    expect(validate(draft, draft.replace("<p>", "<p submitted>"), configs)).toBe(false)
  })

  it("denies edits by default and permits inherited text changes where configured", () => {
    const before = '<html id="root"><head></head><body><p>Hello</p></body></html>'
    const after = '<html id="root"><head></head><body><p>Goodbye</p></body></html>'
    expect(validate(before, after)).toBe(false)
    expect(validate(before, after, [rootConfig(["edit"])])).toBe(true)
  })

  it("uses the nearest complete override, including an empty policy that denies inherited text", () => {
    const before = '<html id="root"><head></head><body><section id="restricted"><p>Before</p></section></body></html>'
    const after = '<html id="root"><head></head><body><section id="restricted"><p>After</p></section></body></html>'
    const configs = [rootConfig(["edit"]), fixture("restricted", emptyDistributionConfig())]
    expect(validate(before, after, configs)).toBe(false)
  })

  it("allows presentation styles while denying executable URL values", () => {
    const before = '<html id="root"><head></head><body><div style="width: 100px; color: red"></div></body></html>'
    const resized = '<html id="root"><head></head><body><div style="width: 200px; color: red"></div></body></html>'
    const recolored = '<html id="root"><head></head><body><div style="width: 100px; color: blue"></div></body></html>'
    const repositioned = '<html id="root"><head></head><body><div style="width: 100px; color: red; position: fixed"></div></body></html>'
    const executableStyle = '<html id="root"><head></head><body><div style="width: 100px; background-image: url(javascript:alert(1))"></div></body></html>'
    const configs = [rootConfig(["style"])]
    expect(validate(before, resized, configs)).toBe(true)
    expect(validate(before, recolored, configs)).toBe(true)
    expect(validate(before, repositioned, configs)).toBe(true)
    expect(validate(before, executableStyle, configs)).toBe(false)
  })

  it("protects HTML attributes, head resources, and distribution processing instructions", () => {
    const before = '<html id="root"><head></head><body><p>Text</p></body></html>'
    const eventHandler = '<html id="root"><head></head><body><p onclick="alert(1)">Text</p></body></html>'
    const editable = '<html id="root"><head></head><body><p contenteditable="true">Text</p></body></html>'
    const rootAttribute = '<html id="root" lang="en"><head></head><body><p>Text</p></body></html>'
    expect(validate(before, eventHandler, [rootConfig(["edit", "style"])] )).toBe(false)
    expect(validate(before, editable, [rootConfig(["edit", "style"])] )).toBe(false)
    expect(validate(before, rootAttribute, [rootConfig(["edit", "style"])] )).toBe(false)

    const piBefore = parseDocument(before)
    const piAfter = parseDocument(before)
    piBefore.head.append(piBefore.createProcessingInstruction("ww-distribute", "before"))
    piAfter.head.append(piAfter.createProcessingInstruction("ww-distribute", "after"))
    expect(validateDistributionChange(snapshot(piBefore.documentElement), snapshot(piAfter.documentElement), parseFragment)).toBe(false)
  })

  it("allows wrapping one unchanged element only with an approved built-in Figure in its parent", () => {
    const item = {id: "element:figure", label: "Figure", html: "<figure></figure>"}
    const grant = rootConfig(["edit", "style", "insert"], [item.id], [item])
    const source = '<p id="kept" class="ww-float-left custom" style="color: red">Original</p>'
    const wrapped = '<figure class="ww-float-left" style="color: red"><p id="kept" class="custom">Original</p>'
      + '<figcaption style="text-align: left"></figcaption></figure>'
    expect(validate(source, wrapped, [grant])).toBe(true)
    expect(validate(source, wrapped, [rootConfig(grant.config.permissions, ["element:*"], [item])])).toBe(true)
    for(const policy of [
      rootConfig(["edit", "style", "duplicate"], [item.id], [item]),
      rootConfig(["insert", "style"], [item.id], [item]),
      rootConfig(["edit", "insert"], [item.id], [item]),
      rootConfig(grant.config.permissions, ["element:*"]),
      rootConfig(grant.config.permissions, [item.id], [{...item, html: "<figure><p>Preset</p></figure>"}]),
    ]) expect(validate(source, wrapped, [policy])).toBe(false)
    expect(validate(source, wrapped, [grant, fixture("kept", grant.config)])).toBe(false)
    for(const forged of [
      wrapped.replace("Original", "Replaced"), wrapped.replace("kept", "other"),
      wrapped.replace("ww-float-left", "custom"), wrapped.replace("color: red", "background: url(test)"),
      wrapped.replace("<figure ", '<figure onclick="test()" '), wrapped.replace("</figure>", "<p></p></figure>"),
      wrapped.replace("</figcaption>", "<img></figcaption>"), wrapped.replace("text-align: left", "background: url(test)"),
    ]) expect(validate(source, forged, [grant]), forged).toBe(false)
    expect(validate(source + "<hr>", "<hr>" + wrapped, [grant])).toBe(false)
    expect(validate("<div>" + source + "</div>", "<div>" + wrapped + "</div>", [grant, fixture("div", emptyDistributionConfig())])).toBe(false)
  })

  it("requires exact approved templates for widget insertion, even with an element wildcard", () => {
    const before = emptyRoot
    const forgedWidget = '<html id="root"><head></head><body><x-forged></x-forged></body></html>'
    const exactWidget = '<html id="root"><head></head><body><x-safe data-approved="yes"></x-safe></body></html>'
    const approved = rootConfig(["insert"], ["element:*"] , [{id: "element:x-safe", label: "Safe", html: '<x-safe data-approved="yes"></x-safe>'}])
    expect(validate(before, forgedWidget, [rootConfig([], ["element:*"])])).toBe(false)
    expect(validate(before, forgedWidget, [approved])).toBe(false)
    expect(validate(before, exactWidget, [approved])).toBe(true)
  })

  it("allows exact widget and user snippet templates but rejects forged payloads inside them", () => {
    const widget = '<x-safe><span>Original</span></x-safe>'
    const snippet = '<em>Approved snippet</em>'
    const config = rootConfig(["insert"], ["element:x-safe", "user-snippet:one"], [
      {id: "element:x-safe", label: "Safe", html: widget},
      {id: "user-snippet:one", label: "Snippet", html: snippet},
    ])
    const exact = `<html id="root"><head></head><body>${widget}${snippet}</body></html>`
    const forged = '<html id="root"><head></head><body><x-safe><script>alert(1)</script></x-safe><em>Approved snippet</em></body></html>'
    expect(validate(emptyRoot, exact, [config])).toBe(true)
    expect(validate(emptyRoot, forged, [config])).toBe(false)
  })

  it("accepts rebased native and SVG template references while rejecting retargeted references", () => {
    const template = '<button popovertarget="help" aria-controls="external">Show</button><span id="help" popover>Help</span>'
      + '<svg><use xlink:href="#help" fill="url(#help)"></use></svg>'
    const config = rootConfig(["insert"], ["user-snippet:help"], [{id: "user-snippet:help", label: "Help", html: template}])
    const before = '<html id="root"><head></head><body><p id="external">External</p></body></html>'
    const copy = template.replaceAll("help", "copied-help")
    const withCopy = (html: string) => before.replace("</body>", html + "</body>")
    expect(validate(before, withCopy(copy), [config])).toBe(true)
    expect(validate(before, withCopy(copy.replace('popovertarget="copied-help"', 'popovertarget="external"')), [config])).toBe(false)
    expect(validate(before, withCopy(copy.replace("url(#copied-help)", "url(#external)")), [config])).toBe(false)
  })

  it("requires insert permission and an exact listed template for every insertion", () => {
    const item = {id: "element:x-safe", label: "Safe", html: '<x-safe data-approved="yes"></x-safe>'}
    const dormant = rootConfig([], [item.id], [item])
    const insertion = '<html id="root"><head></head><body><x-safe data-approved="yes"></x-safe></body></html>'
    expect(validate(emptyRoot, insertion, [dormant])).toBe(false)
    expect(validate(emptyRoot, insertion, [rootConfig(["insert"], [item.id], [item])])).toBe(true)
    expect(validate(emptyRoot, insertion, [rootConfig(["insert"])])).toBe(false)
  })

  it("denies insertion under a nearest override without insert permission", () => {
    const before = '<html id="root"><head></head><body><section id="outer"><div id="inner"></div></section></body></html>'
    const after = '<html id="root"><head></head><body><section id="outer"><div id="inner"><x-safe data-approved="yes"></x-safe></div></section></body></html>'
    const item = {id: "element:x-safe", label: "Safe", html: '<x-safe data-approved="yes"></x-safe>'}
    const parent = rootConfig(["insert"], [item.id], [item])
    const child = fixture("inner", {...emptyDistributionConfig(), add: [item.id], items: [item]})
    expect(validate(before, after, [parent, child])).toBe(false)
  })

  it("protects nested configured content from deletion and cross-policy movement", () => {
    const beforeDelete = '<html id="root"><head></head><body><section id="outer"><article id="protected"><p>Keep</p></article></section></body></html>'
    const afterDelete = '<html id="root"><head></head><body><section id="outer"></section></body></html>'
    expect(validate(beforeDelete, afterDelete, [
      fixture("outer", {...emptyDistributionConfig(), permissions: ["delete"]}),
      fixture("protected", emptyDistributionConfig()),
    ])).toBe(false)

    const beforeMove = '<html id="root"><head></head><body><section id="source"><p id="moving">Move</p></section><section id="destination"></section></body></html>'
    const afterMove = '<html id="root"><head></head><body><section id="source"></section><section id="destination"><p id="moving">Move</p></section></body></html>'
    expect(validate(beforeMove, afterMove, [
      fixture("source", {...emptyDistributionConfig(), permissions: ["move"]}),
      fixture("destination", {...emptyDistributionConfig(), permissions: ["move"]}),
    ])).toBe(false)
    expect(validate(beforeMove, afterMove, [rootConfig(["move"])] )).toBe(true)
  })

  it("preserves comments and namespace identity, rejects comment edits and duplicate IDs", () => {
    const before = '<html id="root"><head></head><body><p><!--keep--><span>Text</span></p><svg xmlns="http://www.w3.org/2000/svg"><circle cx="1"></circle></svg></body></html>'
    const unchanged = '<html id="root"><head></head><body><p><!--keep--><span>Text</span></p><svg xmlns="http://www.w3.org/2000/svg"><circle cx="1"></circle></svg></body></html>'
    const commentChanged = '<html id="root"><head></head><body><p><!--changed--><span>Text</span></p><svg xmlns="http://www.w3.org/2000/svg"><circle cx="1"></circle></svg></body></html>'
    const duplicateIds = '<html id="root"><head></head><body><p id="same">One</p><p id="same">Two</p></body></html>'
    expect(validate(before, unchanged, [rootConfig(["edit"])])).toBe(true)
    expect(validate(before, commentChanged, [rootConfig(["edit"])])).toBe(false)
    expect(validate(emptyRoot, duplicateIds, [rootConfig(["edit"])])).toBe(false)
    expect(snapshot(parseDocument(before).documentElement).children?.[1].children?.some(node => node.namespace === "http://www.w3.org/2000/svg")).toBe(true)
  })

  it("does not allow changing an inserted input's kind outside its approved template", () => {
    const inputConfig = rootConfig(["insert"], ["element:input"], [{
      id: "element:input", label: "Text input", html: '<input type="text" aria-label="Name">',
    }])
    const approved = '<html id="root"><head></head><body><input type="text" aria-label="Name"></body></html>'
    const forgedKind = '<html id="root"><head></head><body><input type="password" aria-label="Name"></body></html>'
    expect(validate(emptyRoot, approved, [inputConfig])).toBe(true)
    expect(validate(approved, forgedKind, [inputConfig])).toBe(false)
  })
  it("accepts native paragraph splits and inline text edits without allowing unapproved widgets or executable markup", () => {
    const before = '<html id="root"><head></head><body><p id="text">Before <b>nested</b></p></body></html>'
    const split = '<html id="root"><head></head><body><p id="text">Bef</p><p>ore <b>nested</b></p></body></html>'
    expect(validate(before, split, [rootConfig(["edit"])])).toBe(true)
    expect(validate(before, split.replace("<p>ore", '<p onclick="alert(1)">ore'), [rootConfig(["edit"])])).toBe(false)
    expect(validate(before, split.replace("<b>nested</b>", "<x-forged>nested</x-forged>"), [rootConfig(["edit"])])).toBe(false)
    expect(validate(before, split.replace("<b>nested</b>", '<img src="https://example.org/unapproved.png">'), [rootConfig(["edit"])])).toBe(false)
  })

  it("allows inline marks around text without enabling other attributes or insertions", () => {
    const text = (value: string) => `<p>First ${value} last <a href="https://existing.example">link</a> end</p>`
    const before = text("word")
    const edit = [rootConfig(["edit"])]
    const style = [rootConfig(["edit", "style"])]
    const formatted = text('<b><span style="font-size: 24px; color: red">word</span></b>')
    expect(validate(before, text("<s>word</s>"), edit)).toBe(true)
    expect(validate(before, formatted, edit)).toBe(false)
    expect(validate(before, formatted, style)).toBe(true)
    expect(validate(formatted, before, style)).toBe(true)
    expect(validate(before, text('<a href="https://new.example" target="_blank" rel="noopener noreferrer">word</a>'), edit)).toBe(true)
    for(const markup of ['<a href="javascript:alert(1)">word</a>', '<a href="#" download>word</a>',
      '<span style="color: red; position: fixed">word</span>', '<span style="color: url(https://example.org)">word</span>',
      '<span style="color: red" onclick="alert(1)">word</span>']) {
      expect(validate(before, text(markup), style), markup).toBe(false)
    }
  })

  it("checks each inline mark against the closest text policy, including links and style changes", () => {
    const paragraph = (value: string) => '<p id="local">' + value + '</p>'
    const check = (before: string, after: string, marks?: string[]) => validate(paragraph(before), paragraph(after),
      [rootConfig(["edit", "style"]), fixture("local", {...emptyDistributionConfig(), permissions: ["edit", "style"], marks})])
    for(const [key, markup] of [
      ["b", "<strong>word</strong>"], ["i", "<em>word</em>"], ["kbd", "<kbd>word</kbd>"],
      ["color", '<span style="color:red">word</span>'], ["link", '<a href="https://example.org">word</a>'],
      ["cross-reference", '<a href="#local">word</a>'],
      ["citation", `<a href="#ref-1" data-reference='{"title":"Test","type":"book"}'>word</a>`],
      ["attachment", '<a download="file" href="data:application/octet-stream;base64,QQ==">word</a>'],
      ["attachment", '<a data-ww-attachment="">word</a>'],
    ]) {
      expect(check("word", markup), markup).toBe(true)
      expect(check("word", markup, [key]), markup).toBe(true)
      expect(check("word", markup, []), markup).toBe(false)
    }
    expect(check("word", "typed", [])).toBe(true)
    expect(check('<span>word</span>', '<span style="font-weight:bold">word</span>', ["color"])).toBe(false)
    expect(check("word", '<a href="https://example.com" data-ww-attachment>word</a>', ["attachment"])).toBe(false)
    expect(check('<span style="color:red">word</span>', '<span style="color:blue">word</span>', ["b"])).toBe(false)
    expect(check('<a href="https://example.org">word</a>', '<a href="#local">word</a>', ["link"])).toBe(false)
    for(const bad of ['<a href="data:text/html;base64,QQ==" download="x">word</a>',
      '<a href="javascript:evil()" data-ww-attachment>word</a>', '<a href="#ref" data-reference="{}">word</a>']) {
      expect(check("word", bad)).toBe(false)
    }
  })

  it("keeps both halves of a reader popup in the same text policy", () => {
    const id = "popup-" + crypto.randomUUID()
    const before = "<p>text</p>"
    const popup = `<p><span class="ww-popup"><button type="button" popovertarget="${id}" style="anchor-name: --${id};">text</button><span id="${id}" popover="auto" role="dialog" style="position-anchor: --${id};">Hint</span></span></p>`
    const check = (markup: string, marks: string[]) => validate(before, markup, [
      fixture("p", {...emptyDistributionConfig(), permissions: ["edit"], marks}),
    ])
    expect(check(popup, ["popup"])).toBe(true)
    expect(check(popup, ["link"])).toBe(false)
    expect(check(popup.replace("Hint", "<b>Hint</b>"), ["popup"])).toBe(false)
    expect(check(popup.replace("Hint", "<script>evil()</script>"), ["popup"])).toBe(false)
    expect(check(popup.replace(id, "external"), ["popup"])).toBe(false)
    expect(check(popup.replace("<button ", "<button onclick='evil()' "), ["popup"])).toBe(false)
  })

  it("permits only inline math with a safe token tree inside editable text", () => {
    const before = parseDocument("<p>Text</p>")
    const after = parseDocument("<p>Text</p>")
    const math = after.createElementNS("http://www.w3.org/1998/Math/MathML", "math")
    math.append(after.createElementNS(math.namespaceURI, "mrow"))
    after.querySelector("p")!.append(math)
    const check = (allowed: boolean, marks?: string[]) => {
      const policies = new Map([["p", {...emptyDistributionConfig(), permissions: ["edit"] as DistributionConfig["permissions"], marks}]])
      const plain = snapshot(before.documentElement, policies)
      const formula = snapshot(after.documentElement, policies)
      expect(validateDistributionChange(plain, formula, parseFragment)).toBe(allowed)
      expect(validateDistributionChange(formula, plain, parseFragment)).toBe(allowed)
    }
    check(true)
    check(true, ["math"])
    check(false, [])
    math.setAttribute("display", "block")
    check(false)
    math.removeAttribute("display")
    math.firstElementChild!.setAttribute("onclick", "evil()")
    check(false)
  })

  it("keeps identical formulas in their own regions when the first is removed", () => {
    const doc = parseDocument('<p id="first">Before</p><p id="second">After</p>')
    const policies = new Map<string, DistributionConfig>()
    for(const paragraph of doc.querySelectorAll("p")) {
      const math = doc.createElementNS("http://www.w3.org/1998/Math/MathML", "math")
      math.append(doc.createElementNS(math.namespaceURI, "mrow"))
      paragraph.append(math)
      policies.set(paragraph.id, {...emptyDistributionConfig(), permissions: paragraph.id === "first" ? ["edit"] : []})
    }
    const before = snapshot(doc.documentElement, policies)
    const [first, second] = doc.querySelectorAll("math")
    first.remove()
    expect(validateDistributionChange(before, snapshot(doc.documentElement, policies), parseFragment)).toBe(true)
    doc.querySelector("#first")!.append(first)
    second.remove()
    expect(validateDistributionChange(before, snapshot(doc.documentElement, policies), parseFragment)).toBe(false)
  })

  it("moves an explicitly permitted item past fixed siblings without granting movement to those siblings", () => {
    const before = '<html id="root"><head></head><body><p id="fixed-a">A</p><p id="moving">Move</p><p id="fixed-b">B</p></body></html>'
    const after = '<html id="root"><head></head><body><p id="moving">Move</p><p id="fixed-a">A</p><p id="fixed-b">B</p></body></html>'
    const forbidden = '<html id="root"><head></head><body><p id="moving">Move</p><p id="fixed-b">B</p><p id="fixed-a">A</p></body></html>'
    const configs = [fixture("body", emptyDistributionConfig()), fixture("moving", {...emptyDistributionConfig(), permissions: ["move"] as DistributionConfig["permissions"]})]
    expect(validate(before, after, configs)).toBe(true)
    expect(validate(before, forbidden, configs)).toBe(false)
  })

  it("preserves comments through native paragraph splitting without permitting their removal, duplication or alteration", () => {
    const before = '<html id="root"><head></head><body><p id="text">Be<!--keep-->fore</p></body></html>'
    const after = '<html id="root"><head></head><body><p id="text">Be</p><p><!--keep-->fore</p></body></html>'
    const configs = [rootConfig(["edit"])]
    expect(validate(before, after, configs)).toBe(true)
    expect(validate(before, after.replace("<!--keep-->", ""), configs)).toBe(false)
    expect(validate(before, after.replace("<!--keep-->", "<!--keep--><!--keep-->"), configs)).toBe(false)
    expect(validate(before, after.replace("<!--keep-->", "<!--changed-->"), configs)).toBe(false)
  })

  it("splits preformatted text without allowing a new preformatted block elsewhere", () => {
    const edit = [rootConfig(["edit"])]
    const before = '<pre id="code">Alpha</pre>'
    const split = '<pre id="code">Al</pre><pre>pha</pre>'
    expect(validate(before, split, edit)).toBe(true)
    expect(validate(split, before, edit)).toBe(true)
    expect(validate(before, split, [...edit, fixture("code", emptyDistributionConfig())])).toBe(false)
    expect(validate(before, split.replace("pha", "Changed"), edit)).toBe(false)
    expect(validate(before, before + "<pre>New</pre>", edit)).toBe(false)
    expect(validate("", before, edit)).toBe(false)
  })

  it.each(["ul", "ol", "menu"])("edits items in an existing %s without granting insertion or deletion of the list", tag => {
    const list = (items: string) => `<${tag}>${items}</${tag}>`
    const edit = [rootConfig(["edit"])]
    const before = list('<li id="first">Al<!--keep--><b>pha</b></li><li>Beta</li>')
    const split = list('<li id="first">Al</li><li><!--keep--><b>pha</b></li><li>Beta</li>')
    expect(validate(list(""), list("<li>First</li>"), edit)).toBe(true)
    expect(validate(before, split, edit)).toBe(true)
    expect(validate(split, before, edit)).toBe(true)
    expect(validate(before, before.replace("<li>Beta", "<li></li><li>Beta"), edit)).toBe(true)
    expect(validate(before, split, [rootConfig(["move", "insert"])])).toBe(false)
    expect(validate("", list("<li>First</li>"), edit)).toBe(false)
    expect(validate(before, "", edit)).toBe(false)
    expect(validate(before, list('<li id="first">Al<!--keep--><b>pha</b></li>'), edit)).toBe(false)
    expect(validate(before, split.replace(' id="first"', ""), edit)).toBe(false)
    expect(validate(before, split.replace("<!--keep-->", ""), edit)).toBe(false)
    expect(validate(before, split.replace("<li><!--keep-->", '<li onclick="run()"><!--keep-->'), edit)).toBe(false)
    expect(validate(before, split.replace("<b>pha</b>", '<img src="https://example.org/pha.png">'), edit)).toBe(false)
    const restricted = [...edit, fixture("first", emptyDistributionConfig())]
    expect(validate(before, split, restricted)).toBe(false)
    expect(validate(before, before.replace("<li>Beta", "<li>Be</li><li>ta"), restricted)).toBe(true)
  })

  it("changes list-item depth while keeping list boundaries, content and nested policies intact", () => {
    const before = '<ol class="steps"><li>First</li>\n<!--keep--><li id="second"><b>Second</b></li><li>Third</li></ol>'
    const indented = '<ol class="steps"><li>First<ol class="steps"><li id="second"><b>Second</b></li></ol></li>\n<!--keep--><li>Third</li></ol>'
    const edit = [rootConfig(["edit"])]
    expect(validate(before, indented, edit)).toBe(true)
    expect(validate(indented, before, edit)).toBe(true)
    expect(validate(before, indented.replace("<!--keep-->", ""), edit)).toBe(false)
    expect(validate(before, indented.replace('<ol class="steps"><li id=', '<ol id="forged"><li id='), edit)).toBe(false)
    expect(validate(indented, indented.replace('<ol class="steps"><li id=', '<ol><li id='), edit)).toBe(false)
    expect(validate(before, indented.replace('<b>Second</b>', '<img src="https://example.org/second.png">'), edit)).toBe(false)
    expect(validate(before, indented, [...edit, fixture("second", emptyDistributionConfig())])).toBe(false)
    expect(validate(before, indented, [...edit, fixture("second", {...emptyDistributionConfig(), permissions: ["edit"]})])).toBe(false)
    expect(validate(before, '<ol class="steps"><li>First</li>\n<!--keep--><li>Third</li></ol><ol><li id="second"><b>Second</b></li></ol>', edit)).toBe(false)
    expect(validate(before, before.replace('<li id="second"><b>Second</b></li><li>Third</li>', '<li>Third</li><li id="second"><b>Second</b></li>'), edit)).toBe(false)
  })

  it.each([["tbody", "td"], ["thead", "th"]])("splits an editable %s cell in place", (group, cell) => {
    const part = (text: string, attrs = "") => `<${cell}${attrs}>${text}</${cell}>`
    const table = (contents: string) => `<table id="table"><${group}><tr>${contents}</tr></${group}></table>`
    const before = table(part("Al<!--keep--><b>pha</b>", ' id="cell"') + part("Beta"))
    const after = table(part("Al", ' id="cell"') + part("<!--keep--><b>pha</b>") + part("Beta"))
    const edit = [fixture("table", {...emptyDistributionConfig(), permissions: ["edit"]})]
    expect(validate(before, after, edit)).toBe(true)
    expect(validate(before, after.replace("<!--keep-->", ""), edit)).toBe(false)
    expect(validate(before, after.replace("<b>pha</b>", "<b>different</b>"), edit)).toBe(false)
    expect(validate(before, after.replace(`><${cell}><!--keep-->`, `><${cell} id="forged"><!--keep-->`), edit)).toBe(false)
    expect(validate(before, after, [...edit, fixture("cell", emptyDistributionConfig())])).toBe(false)
  })

  it("grows an editable table with blank cells and rows while preserving existing cells and policies", () => {
    const table = (rows: string) => `<table id="table"><tbody>${rows}</tbody></table>`
    const first = '<tr><td class="name">First</td><td>Second</td></tr>'
    const last = '<tr id="last"><td>Third</td><td>Fourth</td></tr>'
    const before = table(first + last)
    const edit = [fixture("table", {...emptyDistributionConfig(), permissions: ["edit"]})]
    const row = table(first + '<tr><td class="name"></td><td></td></tr>' + last)
    const column = table(first.replace("<td>Second", '<td class="name"></td><td>Second') + last.replace("<td>Fourth", "<td></td><td>Fourth"))
    expect(validate(before, row, edit)).toBe(true)
    expect(validate(before, column, edit)).toBe(true)
    expect(validate(before, row, [])).toBe(false)
    expect(validate("", before, [rootConfig(["edit"])])).toBe(false)
    expect(validate(before, row.replace('<td class="name"></td>', '<td class="other"></td>'), edit)).toBe(false)
    expect(validate(before, row.replace('<td class="name"></td>', '<td class="name">Injected</td>'), edit)).toBe(false)
    expect(validate(before, row.replace('<td class="name"></td>', '<td class="name"><x-widget></x-widget></td>'), edit)).toBe(false)
    expect(validate(before, column, [...edit, fixture("last", emptyDistributionConfig())])).toBe(false)
    expect(validate(before, row, [...edit, fixture("last", emptyDistributionConfig())])).toBe(true)
    const merged = table('<tr><td rowspan="2">First</td><td>Second</td></tr><tr><td>Third</td></tr>')
    const expanded = table('<tr><td rowspan="3">First</td><td>Second</td></tr><tr><td></td></tr><tr><td>Third</td></tr>')
    expect(validate(merged, expanded, edit)).toBe(true)
    expect(validate(merged, merged.replace('rowspan="2"', 'rowspan="3"'), edit)).toBe(false)
    const spanningColumn = table('<tr><td colspan="2">First</td></tr><tr><td>Second</td><td>Third</td></tr>')
    const widened = spanningColumn.replace('colspan="2"', 'colspan="3"')
    expect(validate(spanningColumn, widened.replace("<td>Third", "<td></td><td>Third"), edit)).toBe(true)
    expect(validate(spanningColumn, widened, edit)).toBe(false)
  })

  it("moves elements without authored IDs, within and between valid containers", () => {
    const before = '<html id="root"><head></head><body><section><p>First</p><p>Second</p></section><section><p>Third</p></section></body></html>'
    const reordered = '<html id="root"><head></head><body><section><p>Second</p><p>First</p></section><section><p>Third</p></section></body></html>'
    const reparented = '<html id="root"><head></head><body><section><p>Second</p></section><section><p>Third</p><p>First</p></section></body></html>'
    expect(validate(before, reordered, [rootConfig(["move"])])).toBe(true)
    expect(validate(before, reparented, [rootConfig(["move"])])).toBe(true)
    expect(validate(before, reordered, [rootConfig([])])).toBe(false)
    expect(validate(before, reparented, [rootConfig([])])).toBe(false)
  })

  it("permits the stacking update performed when the shared canvas move gesture begins", () => {
    const before = '<html id="root"><head></head><body class="ww-canvas"><p style="position: absolute; left: 10px; top: 20px">Move</p></body></html>'
    const moved = '<html id="root"><head></head><body class="ww-canvas"><p style="position: absolute; left: 30px; top: 40px; z-index: 1">Move</p></body></html>'
    expect(validate(before, moved, [rootConfig(["move"])])).toBe(true)
    expect(validate(before, moved.replace("left: 30px", "width: 300px"), [rootConfig(["move"])])).toBe(false)
  })

  it("accepts the browser's inset shorthand during movement and preserves unrelated function and URL styles", () => {
    const before = '<html id="root"><head></head><body><p style="position: absolute; left: 10px; top: 20px; width: calc(100% - 10px); background-image: url(&quot;https://example.org/a;b.png&quot;)">Move</p></body></html>'
    const moved = '<html id="root"><head></head><body><p style="position: absolute; inset: 40px auto auto 30px; width: calc(100% - 10px); background-image: url(&quot;https://example.org/a;b.png&quot;)">Move</p></body></html>'
    expect(validate(before, moved, [rootConfig(["move"])])).toBe(true)
    expect(validate(before.replace("&quot;https://example.org/a;b.png&quot;", "'https://example.org/a;b.png'"), moved, [rootConfig(["move"])])).toBe(true)
    expect(validate(before, moved.replace("100% - 10px", "100% - 20px"), [rootConfig(["move"])])).toBe(false)
    expect(validate(before, moved.replace("a;b.png", "forged.png"), [rootConfig(["style"])])).toBe(false)
  })

})
