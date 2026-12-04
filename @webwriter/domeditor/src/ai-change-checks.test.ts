// @vitest-environment happy-dom
import {afterEach, describe, expect, it} from "vitest"
import {aiChangeFindings, aiDocumentReviewFacts} from "./ai-change-checks"

const $ = (selector: string) => document.body.querySelector(selector)!

afterEach(() => { document.body.innerHTML = ""; document.body.removeAttribute("class") })

describe("AI final review facts", () => {
  it("counts the cards in each native Board column, including grouped columns", () => {
    document.body.className = "ww-board"
    document.body.innerHTML = `<section class="ww-board-column"><h2>Observe</h2><article class="ww-board-card">First</article></section>
      <section class="ww-board-group"><h2>Rain garden</h2><section class="ww-board-column"><h2>Compare</h2>
        <article class="ww-board-card">Second</article><article class="ww-board-card">Third</article>
      </section></section>`
    expect(aiDocumentReviewFacts(document.body)).toEqual({
      boardGroupTitles: ["Rain garden"], boardColumns: [{title: "Observe", cards: 1}, {title: "Compare", cards: 2}],
    })
  })

  it("counts authored slide lines without treating headings, SVG labels or navigation as body text", () => {
    document.body.className = "ww-slides"
    document.body.innerHTML = `<div class="ww-slides-viewport"><section class="ww-slide"><h2>Geometry</h2>
      <p>One</p><p>Two<br>Three</p><ul><li>Four</li></ul>
      <svg><text>Label</text></svg><nav class="ww-slide-directions">Next</nav>
    </section><section class="ww-slide"><h2>Check</h2><p></p></section></div>`
    expect(aiDocumentReviewFacts(document.body)).toEqual({
      slides: [{title: "Geometry", authoredBodyLines: 4}, {title: "Check", authoredBodyLines: 0}],
    })
  })
})

describe("AI change findings", () => {
  it("reports headings, addresses and widgets that a replacement drops", () => {
    document.body.innerHTML = '<section class="ww-slide"><h2>Tides</h2><img src="images/tides.jpg" alt="Tides"><x-quiz></x-quiz></section><p>Summary</p>'
    expect(aiChangeFindings(document.body, [{type: "replace_html", target: $("section"), html: '<section class="ww-slide"><h2>Eclipses</h2></section>'}])).toEqual([
      "Removes the heading “Tides”.", "Removes the image images/tides.jpg.", "Removes a <x-quiz>.",
    ])
  })

  it("keeps quiet about rewording, changed heading levels, explicit removals and content moved elsewhere", () => {
    document.body.innerHTML = '<h3 id="intro">Intro</h3><p id="p1">Old wording.</p><section><h2>Moved</h2></section><aside><h2>Gone</h2></aside><figure id="f1"><img src="a.png" alt=""></figure>'
    expect(aiChangeFindings(document.body, [
      {type: "replace_html", target: $("h3"), html: '<h2 id="intro">Intro</h2>'},
      {type: "replace_html", target: $("#p1"), html: '<p id="p1">New wording.</p>'},
      {type: "replace_html", target: $("section"), html: "<p>Nothing here now.</p>"},
      {type: "insert_html", target: $("#f1"), html: "<h2>Moved</h2>"},
      {type: "remove", target: $("aside")},
    ])).toEqual([])
  })

  it("treats widgets as one item each, without looking into them", () => {
    document.body.innerHTML = '<div><x-quiz id="q1"><x-item id="a"></x-item></x-quiz><x-chart></x-chart><x-chart></x-chart></div>'
    expect(aiChangeFindings(document.body, [{type: "replace_html", target: $("#q1"), html: '<x-quiz id="q1"><x-item id="b"></x-item></x-quiz>'}])).toEqual([])
    expect(aiChangeFindings(document.body, [{type: "replace_html", target: $("div"), html: '<div><x-quiz id="q1"></x-quiz><x-chart></x-chart></div>'}]))
      .toEqual(["Removes 1 of 2 <x-chart> widgets."])
  })

  it("names IDs repeated among the parts of one widget, but not across widgets or outside them", () => {
    document.body.innerHTML = "<p>Keep</p>"
    expect(aiChangeFindings(document.body, [{type: "insert_html", target: $("p"), html: '<h3 id="s">One</h3><h3 id="s">Two</h3>'
      + '<x-quiz><x-item id="a"></x-item><x-item id="a"></x-item><x-item id="b"></x-item></x-quiz><x-quiz><x-item id="b"></x-item></x-quiz>'}]))
      .toEqual(["Gives 2 parts of a <x-quiz> the ID “a”. A widget tells its parts apart by ID, so give each its own and check what refers to them, such as a solution."])
  })

  it("names renamed headings and changed addresses and IDs", () => {
    document.body.innerHTML = '<h1>Lesson</h1><h2>Old <em>title</em></h2><img id="photo" src="images/wind-farm.jpg" alt="Wind farm">'
    expect(aiChangeFindings(document.body, [
      {type: "replace_html", target: $("h1"), html: "<h1>Volcanoes</h1>"},
      {type: "set_text", target: $("h2").firstChild!, text: "New "},
      {type: "set_attributes", target: $("img"), attributes: {src: "photos/wind-farm.jpg", id: null, alt: "A wind farm"}},
    ])).toEqual([
      "Renames the heading “Lesson” to “Volcanoes”.",
      "Renames the heading “Old title” to “New title”.",
      "Changes src of <img> from “images/wind-farm.jpg” to “photos/wind-farm.jpg”.",
      'Removes id="photo" from <img>.',
    ])
  })

  it("counts everything in a rewritten document, and what the new document keeps", () => {
    document.body.innerHTML = "<h1>Lesson</h1><h2>Plants</h2><p>Text</p>"
    expect(aiChangeFindings(document.body, [{type: "replace_document", target: document.body, html: "<h1>Lesson</h1><p>New</p>"}])).toEqual(["Removes the heading “Plants”."])
  })

  describe("with selected text", () => {
    const select = (text: string) => {
      const node = $("p").firstChild as Text, start = node.data.indexOf(text)
      const range = document.createRange()
      range.setStart(node, start)
      range.setEnd(node, start + text.length)
      return range
    }

    it("accepts a paragraph rewritten only where the selection is", () => {
      document.body.innerHTML = "<h2>Heart</h2><p>The heart has four chambers. Special cells start each beat. Blood flows on.</p>"
      const selection = select("Special cells start each beat.")
      expect(aiChangeFindings(document.body, [{type: "replace_html", target: $("p"), html: "<p>The heart has four chambers. Some cells give the signal for each beat. Blood flows on.</p>"}], selection)).toEqual([])
      expect(aiChangeFindings(document.body, [{type: "insert_html", target: $("p"), html: "<p>Example</p>"}], selection)).toEqual([])
      expect(aiChangeFindings(document.body, [{type: "set_text", target: $("p").firstChild!, text: "The heart has four chambers. A pacemaker starts each beat. Blood flows on."}], selection)).toEqual([])
    })

    it("reports text changed around the selection and elements beside it", () => {
      document.body.innerHTML = "<h2>Heart</h2><p>The heart has four chambers. Special cells start each beat. Blood flows on.</p>"
      const selection = select("Special cells start each beat.")
      expect(aiChangeFindings(document.body, [
        {type: "replace_html", target: $("p"), html: "<p>The heart is a pump. Some cells give the signal for each beat.</p>"},
        {type: "set_styles", target: $("h2")},
      ], selection)).toEqual([
        "Changes the text around the selected text in <p> “The heart has four chambers. Special cells start each beat.…”: what comes before or after the selection is not kept as it was.",
        "Changes <h2> “Heart”, which lies outside the selected text.",
      ])
    })

    it("ignores a collapsed selection", () => {
      document.body.innerHTML = "<h2>Heart</h2><p>Text</p>"
      const caret = document.createRange()
      caret.setStart($("p").firstChild!, 1)
      expect(aiChangeFindings(document.body, [{type: "set_styles", target: $("h2")}], caret)).toEqual([])
    })
  })
})
