import {expect, it} from "vitest"
import {aiAuthoringReferenceVersion, readAIAuthoringReference} from "./ai-authoring-reference"
import {layoutPrimitiveParents, layoutPrimitives} from "./document-layout"

it("returns a versioned, paged reference derived from layout and schema rules", () => {
  const board = readAIAuthoringReference({query: "layout:column"})
  expect(board.version).toBe(aiAuthoringReferenceVersion)
  expect(board.entries).toEqual([expect.objectContaining({kind: "layout", name: "column",
    tag: layoutPrimitives.column[0], className: layoutPrimitives.column[1], parents: layoutPrimitiveParents.column})])
  const table = readAIAuthoringReference({query: "element:table"})
  expect(table.entries).toEqual([expect.objectContaining({kind: "element", namespace: "html", name: "table",
    content: expect.objectContaining({terms: expect.arrayContaining([expect.objectContaining({selector: "tbody", max: "unbounded"})])})})])
  expect(JSON.stringify(table)).not.toContain('"max":null')
  const first = readAIAuthoringReference({limit: 2})
  expect(first.entries).toHaveLength(2)
  expect(readAIAuthoringReference({offset: first.nextOffset, limit: 2}).entries[0]).not.toEqual(first.entries[0])
})

it("derives native parent suggestions and omits editor presentation metadata", () => {
  const li = readAIAuthoringReference({query: "element:li"}).entries[0]
  expect(li).toMatchObject({kind: "element", name: "li", possibleParents: {
    direct: expect.arrayContaining(["ul", "ol", "menu"]), viaGroup: expect.any(Array),
  }})
  const paragraph = readAIAuthoringReference({query: "element:p"}).entries[0]
  expect(paragraph).toMatchObject({possibleParents: {viaGroup: expect.arrayContaining(["body"])}})
  expect(JSON.stringify(paragraph)).not.toMatch(/emptyStyle|placeholderStyle|emptySelector|placeholder/)
  expect(readAIAuthoringReference({query: "element:li"}).guidance).toContain("conditional rules need check_document_change")
})
