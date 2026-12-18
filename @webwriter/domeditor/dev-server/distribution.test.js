// @vitest-environment happy-dom
import {describe, expect, it} from "vitest"
import {encodeDistributionConfig, emptyDistributionConfig} from "../src/distribution.js"
import {createBrowserDistributionValidator} from "../src/distribution-snapshot.ts"
import {createDistributionValidator} from "./distribution.mjs"

const config = (target, permissions = [], add = [], items = []) => ({
  target, policy: {...emptyDistributionConfig(), permissions, add, items},
})
const carrier = value => `<!--?ww-distribute ${encodeDistributionConfig(value.policy ?? value)}?-->`
const page = (body, policies = [], extraHead = "") => {
  for(const value of policies) {
    const match = new RegExp(`(<([a-z][\\w-]*)\\b[^>]*\\bid=[\"']${value.target}[\"'][^>]*>)([\\s\\S]*)(<\\/\\2>)`, "i")
    body = body.replace(match, `$1$3${carrier(value)}$4`)
  }
  return `<!doctype html><html><head>${extraHead}</head><body>${body}</body></html>`
}

describe("host distribution validator", () => {
  it("accepts undo of an approved reader conversion without permitting removal of an authored figure", () => {
    const item = {id: "element:figure", label: "Figure", html: "<figure></figure>"}
    const policy = config("box", ["edit", "style", "insert"], [item.id], [item])
    const content = '<p id="text">Text</p>'
    const before = page(`<div id="box">${content}</div>`, [policy])
    const after = page(`<div id="box"><figure id="ww${crypto.randomUUID()}">${content}<figcaption></figcaption></figure></div>`, [policy])
    for(const create of [createDistributionValidator, createBrowserDistributionValidator]) {
      const reader = create(before)
      expect(reader.validate(undefined, after)).toBe(true)
      expect(reader.validate(after, before)).toBe(true)
      expect(reader.validate(after.replace("<figcaption>", "<figcaption>Keep"), before)).toBe(false)
      expect(reader.validate(after, before.replace("Text", "Changed"))).toBe(false)
      expect(create(after).validate(undefined, before)).toBe(false)
    }
  })

  it("uses the same inline formatting allowlist in the browser and server", () => {
    const sample = (text, marks) => page(`<p id="text">${text}</p>`, [
      {target: "text", policy: {...emptyDistributionConfig(), permissions: ["edit"], marks}},
    ])
    for(const create of [createDistributionValidator, createBrowserDistributionValidator]) {
      for(const marks of [undefined, [], ["b", "cross-reference"]]) {
        const reader = create(sample("Text", marks))
        for(const [key, html] of [["b", "<b>Text</b>"], ["i", "<i>Text</i>"], ["link", '<a href="https://example.org">Text</a>'],
          ["cross-reference", '<a href="#text">Text</a>'], ["attachment", '<a download="file.txt" href="data:application/octet-stream;base64,QQ==">Text</a>']]) {
          expect(reader.validate(undefined, sample(html, marks)), key).toBe(!marks || marks.includes(key))
        }
        expect(reader.validate(undefined, sample("Changed", marks))).toBe(true)
        expect(reader.validate(undefined, sample("<video></video>", marks))).toBe(false)
      }
    }
  })

  it("allows formula keyboard structures only within an editable MathML expression", () => {
    const formula = (body, permissions = ["edit"]) => page(`<math id="formula">${body}</math>`, [config("formula", permissions)])
    const start = "<mi>x</mi>"
    const fraction = "<mfrac><mi>x</mi><mn>7</mn></mfrac>"
    const validator = createDistributionValidator(formula(start))
    expect(validator.validate(undefined, formula(fraction))).toBe(true)
    expect(validator.validate(formula(fraction), formula(start))).toBe(true)
    expect(createDistributionValidator(formula(start, [])).validate(undefined, formula(fraction, []))).toBe(false)
    for(const content of ['<mi href="#other">x</mi>', '<mrow onclick="run()"></mrow>',
      '<annotation-xml encoding="text/html"><input></annotation-xml>', '<mtext><img src="a.png"></mtext>']) {
      expect(validator.validate(undefined, formula(content)), content).toBe(false)
    }
  })

  it("agrees with the browser on authored policies and legacy class markers", () => {
    const policy = config("box", ["edit"])
    const before = page('<div id="box"><p class="original">before</p></div>', [policy])
    const after = page('<div id="box"><p class="◆selected original ◆">after</p></div>', [policy])
    for(const createValidator of [createDistributionValidator, createBrowserDistributionValidator]) {
      const validator = createValidator(before)
      expect(validator.configured).toBe(true)
      expect(validator.validate(undefined, after)).toBe(true)
      expect(validator.validate(undefined, after.replace("original", "changed"))).toBe(false)
      expect(validator.validate(undefined, after.replace("original", "original ww-beforeprint"))).toBe(false)
      expect(validator.validate(undefined, after.replace(carrier(policy), carrier(config("box", ["edit", "delete"]))))).toBe(false)
    }
  })

  it("uses host inline policy authority and rejects learner policy changes", () => {
    const policy = config("box", ["edit"])
    const validator = createDistributionValidator(page('<demo-box id="box">before</demo-box>', [policy]))
    const after = page('<demo-box id="box">after</demo-box>', [policy])
    expect(validator.configured).toBe(true)
    expect(validator.validate(undefined, after)).toBe(true)

    const forged = config("box", ["edit", "delete"])
    expect(validator.validate(undefined, page('<demo-box id="box">after</demo-box>', [forged]))).toBe(false)
    expect(validator.validate(undefined, page('<demo-box id="box">after</demo-box>', [policy], "<script src=\"/reader.js\"></script>"))).toBe(false)
  })

  it("applies the complete nearest override instead of inheriting parent permissions", () => {
    const inherited = config("outer", ["edit"])
    const override = config("inner", [])
    const validator = createDistributionValidator(page(
      '<section id="outer"><div id="inner">before</div><p>sibling</p></section>', [inherited, override],
    ))
    expect(validator.validate(undefined, page(
      '<section id="outer"><div id="inner">after</div><p>sibling changed</p></section>', [inherited, override],
    ))).toBe(false)
    expect(validator.validate(undefined, page(
      '<section id="outer"><div id="inner">before</div><p>sibling changed</p></section>', [inherited, override],
    ))).toBe(true)
  })

  it("denies runtime script injection in body and any head script injection", () => {
    const policy = config("box", ["edit", "move", "delete", "duplicate", "style"])
    const validator = createDistributionValidator(page('<demo-box id="box">before</demo-box>', [policy]))
    expect(validator.validate(undefined, page('<demo-box id="box">before<script>alert(1)</script></demo-box>', [policy]))).toBe(false)
    expect(validator.validate(undefined, page('<demo-box id="box">before</demo-box>', [policy], "<script>alert(1)</script>"))).toBe(false)
  })

  it("allows document edits after editor-only preview artifacts are stripped", () => {
    const policy = config("box", ["edit"])
    const before = page('<div class="◆editor-only">preview chrome</div><demo-box id="box" contenteditable="false"><p class="original">before</p></demo-box>', [policy])
    const after = page('<div class="◆editor-only">different preview chrome</div><demo-box id="box" contenteditable="false"><p class="◆selected original  ◆">after</p></demo-box>', [policy])
    const validator = createDistributionValidator(before)
    expect(validator.validate(before, after)).toBe(true)
    expect(validator.validate(before, after.replace("original", "changed"))).toBe(false)
    expect(validator.validate(before, after.replace('contenteditable="false"', 'contenteditable=""'))).toBe(false)
  })

  it("validates runtime-looking attributes in submitted HTML as authored content", () => {
    const policy = config("box", ["edit"])
    const before = page('<div id="box"><iframe srcdoc="<p>Host notes</p>"></iframe><p inputmode="text">before</p></div>',
      [policy], '<style nonce="host">p { color: black }</style>')
    const validator = createDistributionValidator(before)
    const changed = before.replace(">before</p>", ">after</p>")
    expect(validator.validate(undefined, changed)).toBe(true)
    expect(validator.validate(undefined, changed.replace('srcdoc="<p>Host notes</p>"',
      'srcdoc="<p>Different notes</p>" data-webwriter-original-srcdoc=""'))).toBe(false)
    expect(validator.validate(undefined, changed.replace('inputmode="text"', 'inputmode="none"'))).toBe(false)
    expect(validator.validate(undefined, changed.replace('nonce="host"', 'nonce="other"'))).toBe(false)
  })

  it("allows exact configured widget templates and rejects forged lookalikes", () => {
    const item = {id: "element:demo-leaf", label: "Approved widget", html: "<demo-leaf>Approved</demo-leaf>"}
    const policy = {...config("box", ["insert"], [item.id], [item])}
    const validator = createDistributionValidator(page('<demo-box id="box"></demo-box>', [policy]))
    expect(validator.validate(undefined, page('<demo-box id="box"><demo-leaf>Approved</demo-leaf></demo-box>', [policy]))).toBe(true)
    expect(validator.validate(undefined, page('<demo-box id="box"><demo-leaf>Forged</demo-leaf></demo-box>', [policy]))).toBe(false)
  })

  it("rejects malformed or duplicate host policies and reports no-policy documents unconfigured", () => {
    expect(() => createDistributionValidator(page(`<div><!--?ww-distribute bad?--></div>`))).toThrow()
    const duplicate = config("box", ["edit"])
    expect(() => createDistributionValidator(page('<demo-box id="box">text</demo-box>', [duplicate, duplicate]))).toThrow()

    const validator = createDistributionValidator(page('<p>before</p>'))
    expect(validator.configured).toBe(false)
    expect(validator.validate(undefined, page('<p>after</p>'))).toBe(false)
  })
})
