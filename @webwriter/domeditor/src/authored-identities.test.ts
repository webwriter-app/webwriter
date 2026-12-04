// @vitest-environment happy-dom
import {beforeEach, describe, expect, it} from "vitest"
import {ensureAuthoredElementIds, remapPastedAuthoredIds, remapProposedAuthoredIds} from "./authored-identities"

describe("authored element identities", () => {
  beforeEach(() => { document.body.innerHTML = "" })

  it("assigns stable IDs only to flow figures, dialogs, popovers and SVG content", () => {
    document.body.innerHTML = `<figure><img><figcaption>caption</figcaption></figure>
      <figure><img><figcaption>caption</figcaption><span>extra</span></figure>
      <dialog></dialog><div popover></div><svg><defs><path></path></defs><g><rect></rect></g></svg>
      <x-widget><dialog></dialog></x-widget>`
    ensureAuthoredElementIds(document.body)
    const ids = Array.from(document.body.querySelectorAll("[id]"))
    expect(ids).toHaveLength(6)
    expect(ids.every(element => element.id.startsWith("ww-"))).toBe(true)
    const before = ids.map(element => element.id)
    ensureAuthoredElementIds(document.body)
    expect(ids.map(element => element.id)).toEqual(before)
  })

  it("keeps unique authored IDs and repairs duplicate target IDs with local references", () => {
    document.body.innerHTML = `<dialog id="authored"><span aria-labelledby="authored">x</span></dialog>
      <dialog id="authored"><span aria-labelledby="authored">y</span></dialog>`
    const dialogs = Array.from(document.querySelectorAll("dialog"))
    ensureAuthoredElementIds(document.body)
    expect(dialogs[0].id).toBe("authored")
    expect(dialogs[1].id).not.toBe("authored")
    expect(dialogs[1].querySelector("span")?.getAttribute("aria-labelledby")).toBe(dialogs[1].id)
  })

  it("does not replace IDs on targets whose ID is already unique", () => {
    document.body.innerHTML = `<figure id="section-figure"><img><figcaption>caption</figcaption></figure>`
    ensureAuthoredElementIds(document.body)
    expect(document.querySelector("figure")?.id).toBe("section-figure")
  })

  it("rebases pasted dialog and SVG IDs together with local references", () => {
    document.body.innerHTML = '<dialog id="panel"></dialog><svg><rect id="shape"/></svg>'
    const template = document.createElement("template")
    template.innerHTML = '<button commandfor="panel">Open</button><dialog id="panel"></dialog><svg><rect id="shape"/><use href="#shape"/></svg>'
    remapPastedAuthoredIds(template.content, document)
    const copiedDialog = template.content.querySelector("dialog")!
    const copiedShape = template.content.querySelector("rect")!
    expect(copiedDialog.id).not.toBe("panel")
    expect(template.content.querySelector("button")?.getAttribute("commandfor")).toBe(copiedDialog.id)
    expect(copiedShape.id).not.toBe("shape")
    expect(template.content.querySelector("use")?.getAttribute("href")).toBe(`#${copiedShape.id}`)
  })

  it("can rebase every authored ID and encoded local links in a copied root", () => {
    document.body.innerHTML = '<article id="slide"><div id="ordinary"></div><svg><defs><clipPath id="crop"></clipPath></defs></svg></article><aside id="some id"></aside>'
    const copy = document.querySelector("article")!.cloneNode(true) as HTMLElement
    const link = document.createElement("a")
    link.href = "#ordinary"
    copy.append(link)
    const encodedLink = document.createElement("a")
    encodedLink.setAttribute("href", "#some%20id")
    copy.append(encodedLink)
    const target = document.createElement("div")
    target.id = "some id"
    copy.append(target)
    const external = document.createElement("a")
    external.setAttribute("href", "/other#ordinary")
    copy.append(external)

    remapPastedAuthoredIds(copy, document, undefined, undefined, {allAuthoredIds: true})

    expect(copy.id).not.toBe("slide")
    expect(copy.querySelector("div")!.id).not.toBe("ordinary")
    expect(copy.querySelector("clipPath")!.id).not.toBe("crop")
    expect(link.getAttribute("href")).toBe(`#${copy.querySelector("div")!.id}`)
    expect(encodedLink.getAttribute("href")).toBe(`#${encodeURIComponent(target.id)}`)
    expect(external.getAttribute("href")).toBe("/other#ordinary")
  })

  it("rebases an inline popup's target and CSS anchor together on repeated copies", () => {
    const id = "popup-00000000-0000-4000-8000-000000000001"
    const html = `<button popovertarget="${id}" aria-controls="${id}" style="color: red; anchor-name: --${id};">Open</button>`
      + `<div id="${id}" popover style="position-anchor: --${id}">Content</div>`
      + `<lesson-widget><button popovertarget="${id}" style="anchor-name: --${id};">Private</button></lesson-widget>`
    document.body.innerHTML = html
    for(let copy = 0; copy < 2; copy++) {
      const template = document.createElement("template")
      template.innerHTML = html
      remapPastedAuthoredIds(template.content, document)
      const popup = template.content.querySelector<HTMLElement>("[popover]")!
      const invoker = template.content.firstElementChild as HTMLButtonElement
      expect(popup.id).toMatch(/^popup-/)
      expect(document.getElementById(popup.id)).toBeNull()
      expect(invoker.getAttribute("popovertarget")).toBe(popup.id)
      expect(invoker.getAttribute("aria-controls")).toBe(popup.id)
      expect(invoker.style.color).toBe("red")
      expect(invoker.style.getPropertyValue("anchor-name")).toBe(`--${popup.id}`)
      expect(popup.style.getPropertyValue("position-anchor")).toBe(`--${popup.id}`)
      expect(template.content.querySelector("lesson-widget button")?.getAttribute("popovertarget")).toBe(id)
      document.body.append(template.content)
    }
  })

  it("preserves an SVG subtree's authored IDs when replacing that subtree", () => {
    document.body.innerHTML = '<svg id="graphic"><path id="shape" d="old"/><use href="#shape"/></svg>'
    const original = document.querySelector("svg")!
    const replacement = original.cloneNode(true) as SVGSVGElement
    replacement.querySelector("path")!.setAttribute("d", "new")

    remapPastedAuthoredIds(replacement, document, original)
    original.replaceWith(replacement)

    expect(replacement.id).toBe("graphic")
    expect(replacement.querySelector("path")?.id).toBe("shape")
    expect(replacement.querySelector("use")?.getAttribute("href")).toBe("#shape")
    expect(document.querySelectorAll("#graphic")).toHaveLength(1)
  })

  it("settles repeated authored IDs of an AI proposal and leaves widget parts alone", () => {
    document.body.innerHTML = '<h2 id="intro">Intro</h2><h3 id="step-2">Earlier</h3><x-quiz><x-item id="a"></x-item></x-quiz>'
    const template = document.createElement("template")
    template.innerHTML = '<h2 id="intro">Again</h2><a href="#intro">Back</a><h3 id="step">One</h3><h3 id="step">Two</h3><a href="#step">First</a>'
      + '<x-quiz><x-item id="a"></x-item><x-item id="a"></x-item></x-quiz><x-quiz><x-item id="a"></x-item></x-quiz>'

    remapProposedAuthoredIds(template.content, document)

    const [heading, ...steps] = Array.from(template.content.querySelectorAll("h2, h3"))
    const [back, first] = Array.from(template.content.querySelectorAll("a"))
    expect(heading.id).not.toBe("intro")
    expect(back.getAttribute("href")).toBe(`#${heading.id}`)
    expect(steps.map(step => step.id)).toEqual(["step", "step-3"])
    expect(first.getAttribute("href")).toBe("#step")
    expect(Array.from(template.content.querySelectorAll("x-item"), item => item.id)).toEqual(["a", "a", "a"])
  })

  it("rewrites references inside a target when its ID collides with an outside ID", () => {
    document.body.innerHTML = '<dialog id="shared"></dialog><button aria-controls="shared">Open</button><svg id="shared"><use href="#shared"/></svg>'
    const dialog = document.querySelector("dialog")!
    const control = document.querySelector("button")!
    const graphic = document.querySelector("svg")!

    ensureAuthoredElementIds(graphic)

    expect(dialog.id).toBe("shared")
    expect(control.getAttribute("aria-controls")).toBe("shared")
    expect(graphic.id).not.toBe("shared")
    expect(graphic.querySelector("use")?.getAttribute("href")).toBe(`#${graphic.id}`)
  })

  it("preserves references inside a widget while repairing a duplicate figure ID", () => {
    document.body.innerHTML = '<dialog id="shared"></dialog><figure id="shared">'
      + '<lesson-widget aria-describedby="shared"><button type="button" aria-controls="shared">Open</button></lesson-widget>'
      + '<figcaption aria-labelledby="shared">Caption</figcaption></figure>'
    const figure = document.querySelector("figure")!

    ensureAuthoredElementIds(figure)

    expect(figure.id).not.toBe("shared")
    expect(figure.querySelector("figcaption")?.getAttribute("aria-labelledby")).toBe(figure.id)
    expect(figure.querySelector("lesson-widget")?.getAttribute("aria-describedby")).toBe(figure.id)
    expect(figure.querySelector("button")?.getAttribute("aria-controls")).toBe("shared")
  })

  it("rebases copied signal links only for declared effect attributes and sources in the fragment", () => {
    customElements.define("copy-effect-target", class extends HTMLElement {
      static effects = {effect: {connect() {}}, secondary: {connect() {}}}
    })
    document.body.innerHTML = '<copy-effect-source id="sensor:one"></copy-effect-source><copy-effect-source id="outside"></copy-effect-source>'
    const template = document.createElement("template")
    template.innerHTML = '<copy-effect-source id="sensor:one"></copy-effect-source>'
      + '<copy-effect-target effect=" #sensor\\:one[ celsius ] " secondary="#outside[celsius]" title="#sensor\\:one[celsius]"></copy-effect-target>'
    remapPastedAuthoredIds(template.content, document, undefined, element => element.localName.startsWith("copy-effect-"))
    const source = template.content.firstElementChild!
    const target = source.nextElementSibling!
    expect(source.id).not.toBe("sensor:one")
    expect(target.getAttribute("effect")).toBe(` #${source.id}[ celsius ] `)
    expect(target.getAttribute("secondary")).toBe("#outside[celsius]")
    expect(target.getAttribute("title")).toBe("#sensor\\:one[celsius]")
  })
})
