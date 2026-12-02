// @vitest-environment node
import {expect, it} from "vitest"
import {documentLayoutModes} from "../src/document-template"
import {siteLanguages} from "../src/site-language"
import {syncLayoutExamples} from "./layout-examples.mjs"

it("reproduces the checked-in standalone HTML for every layout and site language", async () => {
  const expected = Object.keys(siteLanguages).flatMap(locale => documentLayoutModes.map(layout =>
    `${locale === "en" ? "" : `${locale}/`}${layout}.html`))
  expect((await syncLayoutExamples({check: true})).toSorted()).toEqual(expected.toSorted())
})
