// @vitest-environment node
import {expect, it} from "vitest"
import {syncLayoutExamples} from "./layout-examples.mjs"

it("reproduces the checked-in standalone HTML for every layout recording", async () => {
  const recordings = Object.keys(import.meta.glob("../src/assets/layouts/**/*.mp4"))
  const expected = recordings.map(path => path.slice("../src/assets/layouts/".length).replace(/\.mp4$/, ".html"))
  expect((await syncLayoutExamples({check: true})).toSorted()).toEqual(expected.toSorted())
})
