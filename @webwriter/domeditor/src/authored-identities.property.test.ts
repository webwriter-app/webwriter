// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it} from "vitest"
import {ensureAuthoredElementIds, remapPastedAuthoredIds} from "./authored-identities"
import {propertyOptions} from "./property.test-utils"

const tag = fc.constantFrom("dialog", "figure", "div", "svg", "rect")

function target(tag: string, id: string) {
  const identity = id ? ` id="${id}"` : ""
  const reference = id ? ` aria-labelledby="label  ${id}"` : ""
  const children = tag === "figure" ? `<img alt=""><figcaption${reference}>Caption</figcaption>`
    : tag === "svg" || tag === "rect" ? `<desc${reference}>Description</desc>`
    : `<span${reference}>Content</span>`
  const html = `<${tag} data-target${tag === "div" ? " popover" : ""}${identity}>${children}</${tag}>`
  return tag === "rect" ? `<svg>${html}</svg>` : html
}

it("keeps the first owner of an ID and repairs missing and duplicate targets with their local references", () => {
  const entry = fc.record({tag, id: fc.constantFrom("", "reserved", "panel", "a:b", "ä")})
  fc.assert(fc.property(fc.array(entry, {minLength: 1, maxLength: 8}), fc.boolean(), (entries, outsideFirst) => {
    const doc = document.implementation.createHTMLDocument("")
    const outside = '<aside id="reserved"><a href="#panel">Outside</a></aside>'
    const inside = `<main>${entries.map(({tag, id}) => target(tag, id)).join("")}</main>`
    doc.body.innerHTML = outsideFirst ? outside + inside : inside + outside
    const main = doc.querySelector("main")!
    const targets = main.querySelectorAll("[data-target]")
    ensureAuthoredElementIds(main)

    const owners = new Set(["reserved"])
    entries.forEach(({id}, index) => {
      const current = targets[index]
      if(id) expect(current.id === id).toBe(!owners.has(id))
      owners.add(id)
      expect(current.id).not.toBe("")
      expect(doc.getElementById(current.id)).toBe(current)
      if(id) expect(current.querySelector("[aria-labelledby]")!.getAttribute("aria-labelledby")).toBe(`label  ${current.id}`)
    })
    expect(doc.querySelector("aside")!.outerHTML).toBe(outside)
    const settled = main.innerHTML
    ensureAuthoredElementIds(main)
    expect(main.innerHTML).toBe(settled)
  }), propertyOptions(60))
})

it("rebases pasted references together, preserving external links, replaced IDs and opaque widget contents", () => {
  const entry = fc.record({
    tag, location: fc.constantFrom("new", "outside", "replaced"),
    suffix: fc.string({unit: fc.constantFrom("a", "1", ":", "Ω", "漢", "."), maxLength: 5}),
  })
  fc.assert(fc.property(fc.array(entry, {minLength: 1, maxLength: 5}), entries => {
    const original = entries.map(({suffix}, i) => `part-${i}-${suffix}`)
    const doc = document.implementation.createHTMLDocument("")
    const existing = (location: string) => entries.map((entry, i) =>
      entry.location === location ? `<span id="${original[i]}"></span>` : "").join("")
    const privateIds = entries.map((_, i) => `<span id="private-${i}"></span>`).join("")
    doc.body.innerHTML = `<aside>${existing("outside")}${privateIds}</aside><article>${existing("replaced")}</article>`
    const destination = doc.body.innerHTML
    const replacing = doc.querySelector("article")!

    // Derive the entire expected fragment from the resulting target IDs.
    // External and widget-private references always use their original text.
    const render = (ids: string[]) => {
      const template = doc.createElement("template")
      template.innerHTML = `<button aria-controls="outside  ${ids.join("  ")}">Open</button>`
        + ids.map((id, i) => target(entries[i].tag, id)
          + `<a href="#${encodeURIComponent(id)}">Local</a><a href="/other#${original[i]}">Elsewhere</a>`
          + `<svg><use xlink:href="#${id}"></use><path fill="url('#${id}')"></path></svg>`
          + `<x-card aria-describedby="${id}"><button commandfor="${original[i]}"></button><dialog id="private-${i}"></dialog></x-card>`
        ).join("")
      return template
    }
    const paste = render(original)
    remapPastedAuthoredIds(paste.content, doc, replacing)
    const targets = Array.from(paste.content.querySelectorAll("[data-target]"))
    const ids = targets.map(element => element.id)
    entries.forEach(({location}, i) => {
      if(location === "outside") expect(doc.getElementById(ids[i])).toBeNull()
      else expect(ids[i]).toBe(original[i])
    })
    expect(doc.body.innerHTML).toBe(destination)
    expect(paste.innerHTML).toBe(render(ids).innerHTML)
    const widgets = Array.from(paste.content.querySelectorAll("x-card"), widget => widget.outerHTML)
    replacing.replaceWith(paste.content)
    targets.forEach(element => expect(doc.getElementById(element.id)).toBe(element))
    ensureAuthoredElementIds(doc.body)
    expect(targets.map(element => element.id)).toEqual(ids)
    expect(Array.from(doc.querySelectorAll("x-card"), widget => widget.outerHTML)).toEqual(widgets)
  }), propertyOptions(50))
})
