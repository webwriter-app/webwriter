// @vitest-environment node
import {expect, it} from "vitest"
import {readFile} from "node:fs/promises"
import {readPdfTextInNode} from "./pdf-node"

it("reads a PDF's text page by page with the editor's extraction", async () => {
  const data = `data:application/pdf;base64,${(await readFile("evals/cases/files/percentages-worksheet.pdf")).toString("base64")}`
  const {text, pages} = await readPdfTextInNode(data)
  expect(pages).toBe(1)
  expect(text).toMatch(/^Page 1\nPercentages: warm-up/)
  expect(text).toContain("Work out 10% of 250.")
})
