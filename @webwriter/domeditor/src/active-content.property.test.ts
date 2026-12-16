// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it} from "vitest"
import {stripActiveContent} from "./active-content"
import {propertyOptions} from "./property.test-utils"

// Generate spellings that the HTML and URL parsers interpret as the same
// scheme, including character references split by ignored URL whitespace.
const scriptURL = fc.tuple(...Array.from("javascript:", char =>
  fc.tuple(fc.constantFrom("", "\t", "&#10;", "&#xD;", "&Tab;"),
    fc.constantFrom(char, char.toUpperCase(), `&#${char.charCodeAt(0)};`, `&#x${char.charCodeAt(0).toString(16)};`))
)).map(parts => parts.flat().join("") + "void(0)")

const snippet = fc.record({
  wrappers: fc.array(fc.constantFrom("div", "article", "template", "x-slot"), {maxLength: 6}),
  url: scriptURL,
  target: fc.constantFrom<[string, string]>(["a", "href"], ["button", "formaction"], ["form", "action"],
    ["video", "poster"], ["blockquote", "cite"], ["a", "xlink:href"], ["img", "src"]),
  handler: fc.mixedCase(fc.constantFrom("onclick", "onload", "onerror", "onfocus", "onpointerdown")),
  script: fc.oneof(
    fc.mixedCase(fc.constantFrom("module", "text/javascript", "application/ecmascript", "text/javascript;charset=utf-8"))
      .map(type => `<script type="${type}">void(0)</script>`),
    fc.constantFrom('<script>void(0)</script>', '<script type="application/json" src="external.json"></script>'),
  ),
})

it("removes active URLs, event attributes and scripts throughout templates while retaining inert widget data", () => {
  fc.assert(fc.property(snippet, ({wrappers, url, target: [tag, attribute], handler, script}) => {
    const render = (active: boolean) => {
      const attributes = active ? ` ${attribute}="${url}" ${handler}="void(0)"` : ""
      const target = `<${tag} data-keep="yes"${attributes}>` + (tag === "img" ? "" : `keep</${tag}>`)
      const content = (attribute === "xlink:href" ? `<svg>${target}</svg>` : target)
        + '<x-card><!--keep--><a href="#topic">Topic</a><script type="application/json">{"ok":true}</script>'
        + (active ? script : "") + "</x-card>"
      const template = document.createElement("template")
      template.innerHTML = wrappers.reduce((html, name) => `<${name}>${html}</${name}>`, content)
      return template
    }

    const input = render(true)
    expect(stripActiveContent(input.content)).toBe(3)
    expect(input.innerHTML).toBe(render(false).innerHTML)
    const reparsed = document.createElement("template")
    reparsed.innerHTML = input.innerHTML
    expect(stripActiveContent(reparsed.content)).toBe(0)
    expect(reparsed.innerHTML).toBe(input.innerHTML)
  }), propertyOptions(100))
})
