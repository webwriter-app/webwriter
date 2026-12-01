// @vitest-environment node
import {readFileSync} from "node:fs"
import {expect, it} from "vitest"

// WebWriter's AI composes its prompt from this file, and Edumix's mixing service embeds a copy of it at a
// pinned version: both read plain lists of sentences, so its shape is the contract.
const guidance = JSON.parse(readFileSync(new URL("./ai-guidance.json", import.meta.url), "utf8"))
const manifest = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"))

it("holds lists of complete sentences and nothing else", () => {
  expect(Object.keys(guidance).sort()).toEqual(["learningMaterial", "review"])
  for(const rules of Object.values(guidance)) {
    expect(Array.isArray(rules) && rules.length).toBeTruthy()
    for(const rule of rules as unknown[]) expect(rule).toMatch(/^[A-Z][^\n]*[.!?]$/)
  }
})

it("is published with the package", () => {
  expect(manifest.files).toContain("ai-guidance.json")
})
