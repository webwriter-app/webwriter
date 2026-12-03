// @vitest-environment happy-dom
import {expect, it} from "vitest"
import {digestDocument} from "./document-miniature"
import {mainBand, miniatureWidgets, snapshotReaderCopies} from "./document-miniature-widgets"

it("keeps the main drawing and leaves out a toolbar or hint separated by whitespace", () => {
  const hint = [3, 3, 0, 0, 0, 0], drawing = [20, 40, 60, 40, 20], toolbar = [0, 0, 0, 0, 2]
  expect(mainBand([0, ...hint, ...drawing, ...toolbar])).toEqual([7, 11])
  // Comparable parts, such as two staves of a score, both stay.
  expect(mainBand([30, 30, 0, 0, 0, 0, 0, 30, 30])).toEqual([0, 8])
  expect(mainBand([0, 0, 0])).toEqual([-1, -1])
})

it("snapshots widgets marked important first, then those without authored text", () => {
  const digest = digestDocument(new DOMParser().parseFromString(`<!doctype html><body>
    <x-text id="a"><p>Authored words</p></x-text><x-chart id="b"></x-chart><x-map id="c" style="--ww-miniature: important"></x-map></body>`, "text/html"))
  expect(miniatureWidgets(digest).map(block => block.key)).toEqual(["#c", "#b", "#a"])
})

it("draws a widget copy with its miniature state inside the appendix", async () => {
  class StatefulWidget extends HTMLElement {
    readonly selectionStates = new Set<string>()
    get offsetWidth() { return 200 }
    get offsetHeight() { return 100 }
  }
  customElements.define("x-stateful", StatefulWidget)
  const widget = document.createElement("x-stateful") as StatefulWidget
  widget.innerHTML = '<button onclick="doSomething()">Reader control</button><script type="application/json" slot="data">{}</script>'
  const host = document.createElement("div")
  const appendix = host.attachShadow({mode: "open"})
  document.body.append(host, widget)
  let captured: StatefulWidget | undefined
  let captureRoot: Node | undefined
  let inMiniatureState = false
  const snapdom = (async (element: StatefulWidget) => {
    captured = element
    captureRoot = element.getRootNode()
    inMiniatureState = element.selectionStates.has("ww-miniature")
    throw new Error("No layout")
  }) as never
  try {
    const result = await snapshotReaderCopies([{key: "x", element: widget, width: 200}], appendix, snapdom, new AbortController().signal, 0)
    expect(captured).toBeDefined()
    expect(captured).not.toBe(widget)
    expect(captureRoot).toBe(appendix)
    expect(inMiniatureState).toBe(true)
    expect(captured?.querySelector("button")?.hasAttribute("onclick")).toBe(false)
    expect(captured?.querySelector('script[slot="data"]')?.textContent).toBe("{}")
    expect(widget.querySelector("button")?.hasAttribute("onclick")).toBe(true)
    expect(captured?.selectionStates.has("ww-miniature")).toBe(false)
    expect(widget.selectionStates.has("ww-miniature")).toBe(false)
    expect(result.snapshots).toEqual({})
    expect(appendix.childElementCount).toBe(0)
  }
  finally { host.remove(); widget.remove() }
})
