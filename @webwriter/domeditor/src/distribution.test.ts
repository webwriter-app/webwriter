import { describe, expect, it } from "vitest"
import {
  distributionMarks,
  distributionPermissions,
  distributionTarget,
  decodeDistributionConfig,
  encodeDistributionConfig,
  emptyDistributionConfig,
  isDistributionPermission,
  validateDistributionConfig,
} from "./distribution.js"
import type { DistributionConfig } from "./distribution.js"

const config = (overrides: Record<string, unknown> = {}): DistributionConfig => ({
  version: 1,
  scope: "group",
  permissions: ["edit", "move"],
  add: ["element:section"],
  items: [{ id: "element:section", label: "Section", html: "<section>ok ?> <!-- keep --> </section>" }],
  ...overrides,
}) as DistributionConfig

describe("distribution config", () => {
  it("exports the stable target and known permissions", () => {
    expect(distributionTarget).toBe("ww-distribute")
    expect(distributionPermissions).toEqual(["edit", "move", "delete", "duplicate", "style", "insert"])
    expect(isDistributionPermission("style")).toBe(true)
    expect(isDistributionPermission("unknown")).toBe(false)
    for (const permission of ["text", "resize", "attributes"]) {
      expect(isDistributionPermission(permission)).toBe(false)
      expect(() => validateDistributionConfig(config({ permissions: [permission] }))).toThrow(TypeError)
    }
  })

  it("canonicalizes and round trips strings containing ?> and comments", () => {
    const input = config({ permissions: ["style", "edit"] })
    const canonical = validateDistributionConfig(input)
    expect(canonical).not.toBe(input)
    expect(canonical.items).not.toBe(input.items)
    expect(decodeDistributionConfig(encodeDistributionConfig(input))).toEqual(canonical)
  })

  it("round trips plain text and limited mark sets without changing insertion grants", () => {
    for(const marks of [[], ["b", "citation", "math"]]) {
      const policy = config({marks})
      expect(decodeDistributionConfig(encodeDistributionConfig(policy))).toEqual(policy)
    }
    expect(validateDistributionConfig(config({marks: [...distributionMarks]}))).toEqual(config())
    for(const marks of ["b", ["b", "b"], ["script"], [null]]) {
      expect(() => validateDistributionConfig(config({marks}))).toThrow(TypeError)
    }
  })

  it("keeps an explicit empty permissions override", () => {
    expect(validateDistributionConfig(config({ permissions: [] })).permissions).toEqual([])
    expect(emptyDistributionConfig()).toEqual({
      version: 1, scope: "individual", permissions: [], add: [], items: [],
    })
  })

  it("persists only an explicit View denial without discarding other permissions", () => {
    expect(validateDistributionConfig(config({view: true}))).toEqual(config())
    expect(decodeDistributionConfig(encodeDistributionConfig(config({view: false})))).toEqual(config({view: false}))
    expect(() => validateDistributionConfig(config({view: "false"}))).toThrow(TypeError)
  })

  it("preserves dormant add lists when insertion permission is disabled", () => {
    const dormant = config({permissions: [], add: ["element:section"]})
    expect(validateDistributionConfig(dormant).add).toEqual(["element:section"])
    expect(decodeDistributionConfig(encodeDistributionConfig(dormant))?.add).toEqual(["element:section"])
  })

  it.each(["individually", "none", "", null])("rejects invalid scope %s", (scope) => {
    expect(() => validateDistributionConfig(config({ scope }))).toThrow(TypeError)
  })

  it("round trips explicit group sizes and keeps legacy session-defined groups valid", () => {
    expect(decodeDistributionConfig(encodeDistributionConfig(config({groupSize: 4})))?.groupSize).toBe(4)
    expect(validateDistributionConfig(config()).groupSize).toBeUndefined()
    expect(validateDistributionConfig(config({scope: "all", groupSize: 4})).groupSize).toBeUndefined()
  })

  it.each([0, 1, -1, 2.5, 1000, "2", null])("rejects invalid group size %s", groupSize => {
    expect(() => validateDistributionConfig(config({groupSize}))).toThrow(TypeError)
  })

  it.each(["package:*", "package-member:*", "user-snippet:*", "insert-math:*", "element:**", "widget:*", "snippet:*"])("rejects wildcard add entry %s", (entry) => {
    expect(() => validateDistributionConfig(config({ add: [entry], items: [] }))).toThrow(TypeError)
  })

  it("allows the sole element wildcard only for element item ids", () => {
    expect(validateDistributionConfig(config({ add: ["element:*"] })).items[0].id).toBe("element:section")
    expect(() => validateDistributionConfig(config({ add: ["element:*"], items: [{ id: "package:foo", label: "Foo", html: "<x></x>" }] }))).toThrow(TypeError)
  })

  it("accepts known exact add prefixes and rejects unknown prefixes", () => {
    const add = ["insert-graphic-shape:circle", "insert-math:frac", "list-style:disc", "package-member:pkg/path", "user-snippet:hello", "package:pkg"]
    expect(validateDistributionConfig(config({ add, items: [] })).add).toEqual(add)
    expect(() => validateDistributionConfig(config({ add: ["widget:chart"], items: [] }))).toThrow(TypeError)
  })

  it("rejects duplicate values and unknown fields", () => {
    expect(() => validateDistributionConfig(config({ permissions: ["edit", "edit"] }))).toThrow(TypeError)
    expect(() => validateDistributionConfig(config({ add: ["element:section", "element:section"] }))).toThrow(TypeError)
    expect(() => validateDistributionConfig(config({ items: [config().items[0], config().items[0]] }))).toThrow(TypeError)
    expect(() => validateDistributionConfig({ ...config(), extra: true })).toThrow(TypeError)
    expect(() => validateDistributionConfig(config({ items: [{ ...config().items[0], extra: true }] }))).toThrow(TypeError)
  })

  it("rejects prototype keys, non-plain objects, and malformed encodings", () => {
    const parsed = JSON.parse("{\"version\":1,\"target\":\"x\",\"scope\":\"all\",\"permissions\":[],\"add\":[],\"items\":[],\"__proto__\":{}}")
    expect(() => validateDistributionConfig(parsed)).toThrow(TypeError)
    expect(() => validateDistributionConfig(Object.assign(Object.create({ inherited: true }), config()))).toThrow(TypeError)
    expect(decodeDistributionConfig("%")).toBeNull()
    expect(decodeDistributionConfig(encodeURIComponent("{\"__proto__\":{}}"))).toBeNull()
    expect(decodeDistributionConfig(encodeURIComponent("{\"version\":2}"))).toBeNull()
  })

  it("enforces item count and per-item and aggregate HTML limits", () => {
    expect(() => validateDistributionConfig(config({ items: Array.from({ length: 257 }, (_, i) => ({ id: `element:${i}`, label: "x", html: "<x>" })), add: ["element:*"] }))).toThrow(TypeError)
    expect(() => validateDistributionConfig(config({ items: [{ id: "element:large", label: "Large", html: "x".repeat(1_000_001) }], add: ["element:*"] }))).toThrow(TypeError)
    const items = Array.from({ length: 5 }, (_, i) => ({ id: `element:${i}`, label: "x", html: "x".repeat(900_000) }))
    expect(() => validateDistributionConfig(config({ items, add: ["element:*"] }))).toThrow(TypeError)
    expect(() => validateDistributionConfig(config({ items: [{ id: "element:empty", label: "Empty", html: "" }], add: ["element:*"] }))).toThrow(TypeError)
  })
})
