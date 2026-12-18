import {test} from "node:test"
import assert from "node:assert/strict"
import "./dom.js"
import {orderingAggregate, spatialAggregate, distanceMapAggregate, structuralDistance, distanceEmbedding} from "../aggregate.js"

const items = [{id: "a", label: "Alpha"}, {id: "b", label: "Beta"}]
const context = (values, reference) => ({
  widget: {id: "quiz", attributes: {}, html: "<ww-quiz></ww-quiz>"},
  participants: values.map((_, i) => ({id: String(i), name: `Learner ${i + 1}`})),
  samples: values.map((value, i) => ({
    id: String(i), learners: [String(i)], value,
    data: {status: "ready", format: "json", mode: "individual", text: JSON.stringify(value)},
  })),
  missing: 0,
  reference,
})

let serial = 0
function render(constructor, values, reference) {
  const name = `test-summary-${++serial}`
  customElements.define(name, constructor)
  const host = document.createElement(name)
  host.aggregate = context(values, reference)
  return host
}

test("an ordering renderer counts positions, marks the reference and can receive another snapshot", () => {
  const host = render(orderingAggregate(({widget}) => ({items: widget.id === "quiz" ? items : []})), [["b", "a"], ["a", "b"], ["b", "a"]], ["b", "a"])
  const root = host.shadowRoot
  assert.equal(root.querySelectorAll("table tr").length, 3)
  assert.deepEqual([...root.querySelectorAll("table tr:nth-child(2) td")].map(cell => cell.textContent), ["1", "2"])
  assert.equal(root.querySelectorAll("td.reference").length, 2)
  host.aggregate = context([])
  assert.equal(root.querySelector("table"), null)
  assert.match(root.textContent, /Waiting for ready widget data/)
  assert.equal(host.childNodes.length, 0)
})

test("bad orderings fail before connection for the editor's thumbnail fallback", () => {
  for(const order of [["a", "a"], ["a", "unknown"], "a"]) {
    assert.throws(() => render(orderingAggregate({items}), [order]), /unique item IDs/)
  }
  assert.throws(() => render(orderingAggregate({items: [...items, items[0]]}), [["a"]]), /Invalid aggregate items/)
})

test("the spatial grid counts each sample once per cell and marks the reference", () => {
  const options = {bounds: {width: 10, height: 10}, columns: 2, rows: 2}
  const host = render(spatialAggregate(options), [{x: 1, y: 1}, [{x: 1, y: 1}, {x: 2, y: 1}, {x: 9, y: 9}], {x: 10, y: 10}], {x: 1, y: 1})
  const cells = [...host.shadowRoot.querySelectorAll(".density span")]
  assert.equal(cells.length, 4)
  assert.match(cells[0].title, /: 2 responses/)
  assert.match(cells[3].title, /: 2 responses/)
  assert.equal(cells[0].className, "target")
  assert.throws(() => render(spatialAggregate(options), [{x: -1, y: 0}]), /outside spatial bounds/)
  assert.throws(() => render(spatialAggregate({bounds: {width: 0, height: 1}}), [{x: 0, y: 0}]), /Invalid spatial bounds/)
})

test("distance maps plot one point per sample and compare to an explicit reference", () => {
  const host = render(distanceMapAggregate(), [[0], [1], [3]], [0])
  const points = [...host.shadowRoot.querySelectorAll("svg circle")]
  assert.equal(points.length, 3)
  assert.ok(points.every(point => Number.isFinite(Number(point.getAttribute("cx"))) && Number.isFinite(Number(point.getAttribute("cy")))))
  assert.deepEqual(points.map(point => point.querySelector("title").textContent), ["Learner 1", "Learner 2", "Learner 3"])
  assert.deepEqual([...host.shadowRoot.querySelectorAll(".row strong")].map(node => node.textContent), ["0", "1", "3"])
})

test("distance maps support per-view matrices and custom metrics, and reject mismatches or too many samples", () => {
  const host = render(distanceMapAggregate(({samples}) => ({
    distances: samples.map((_, i) => samples.map((_, j) => Math.abs(i - j))),
    distance: (a, b) => Math.abs(a - b),
  })), [1, 3], 2)
  assert.deepEqual([...host.shadowRoot.querySelectorAll(".row strong")].map(node => node.textContent), ["1", "1"])
  assert.throws(() => render(distanceMapAggregate({distances: [[0]]}), [1, 2]), /must match/)
  assert.throws(() => render(distanceMapAggregate(), Array(301).fill(1)), /300 independent/)
})

test("structural distance ignores object key order", () => {
  assert.equal(structuralDistance({a: 1, b: {c: true}}, {b: {c: true}, a: 1}), 0)
  assert.equal(structuralDistance({a: 1, b: 2}, {a: 1, b: 3}), .5)
  assert.equal(structuralDistance(null, null), 0)
})

test("metric embedding preserves pairwise distances on a line", () => {
  const distances = [[0, 1, 3], [1, 0, 2], [3, 2, 0]]
  const points = distanceEmbedding(distances)
  assert.equal(points.length, 3)
  assert.ok(points.every(point => Number.isFinite(point.x) && Number.isFinite(point.y)))
  for(let i = 0; i < points.length; i++) for(let j = i + 1; j < points.length; j++) {
    assert.ok(Math.abs(Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y) - distances[i][j]) < 1e-4)
  }
  for(const matrix of [[[]], [[0, 1], [2, 0]], [[1]], [[0, -1], [-1, 0]]]) assert.throws(() => distanceEmbedding(matrix))
})
