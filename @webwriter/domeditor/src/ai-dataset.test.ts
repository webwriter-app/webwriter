import {describe, expect, it, vi} from "vitest"
import {createDatasetLookup} from "./ai-dataset"
import {createAIProvider, normalizeAIProvider} from "./ai-provider"

const api = "https://school.example/api"
const endpoint = `${api}/dataset/lookup`
const provider = normalizeAIProvider({
  ...createAIProvider("mistral"), managed: "backend", inferenceUrl: `${api}/inference`, datasetLookupUrl: endpoint,
})
const ref = "curriculum:11111111-1111-4111-8111-111111111111"
const reply = (value: unknown) => new Response(JSON.stringify(value), {headers: {"Content-Type": "application/json"}})

describe("Edumix dataset lookup", () => {
  it("only starts for a managed provider and a teacher request that calls for catalog context", () => {
    const fetch = vi.fn()
    for(const text of ["Please fix this heading", "Use no Edumix", "Do not search Edumix", "Edumix nicht verwenden"]) {
      expect(createDatasetLookup(provider, fetch, text)).toBeUndefined()
    }
    expect(createDatasetLookup(provider, undefined, "Find my materials")).toBeUndefined()
    expect(createDatasetLookup({...provider, managed: undefined}, fetch, "Search Edumix")).toBeUndefined()
    expect(createDatasetLookup(provider, fetch, "Find my teaching materials")?.tools().map(tool => tool.function.name))
      .toEqual(["search_edumix"])
    expect(fetch).not.toHaveBeenCalled()
  })

  it("exposes only verified short handles and translates them into canonical API arguments", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply({items: [
        {ref, kind: "curriculum", title: "Optics", source_url: "javascript:alert(1)", internal: "SKIP-ME"},
        {ref: "material:11111111-1111-4111-8111-111111111111", kind: "lesson", title: "Invalid kind"},
      ]}))
      .mockResolvedValueOnce(reply({ref, kind: "curriculum", title: "Optics", content: "Trace rays through a lens."}))
    const lookup = createDatasetLookup(provider, fetch, "Search Edumix for optics")!
    await expect(lookup.run("inspect_edumix", {handle: ref})).rejects.toThrow("source handle returned")
    const first = await lookup.run("search_edumix", {query: " optics ", kinds: ["curriculum"]})
    expect(first.items).toMatchObject([{handle: "source1", kind: "curriculum", title: "Optics"}])
    expect(JSON.stringify(first)).not.toContain(ref)
    expect(JSON.stringify(first)).not.toContain("javascript:")
    expect(JSON.stringify(first)).not.toContain("SKIP-ME")
    expect(lookup.tools().map(tool => tool.function.name)).toEqual(["search_edumix", "inspect_edumix"])
    await expect(lookup.run("inspect_edumix", {handle: "source1", section: "overview"})).resolves.toMatchObject({
      items: [{handle: "source1", content: "Trace rays through a lens."}],
    })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([endpoint, endpoint])
    expect(fetch.mock.calls[0][1]).toMatchObject({method: "POST", redirect: "error", credentials: "omit", cache: "no-store"})
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      tool: "read_source", arguments: {ref, section: "overview"},
    })
  })

  it("carries bounded excerpts after exhaustion without retaining them across lookup objects", async () => {
    const excerpt = 'Measure "the same distance". '.repeat(60)
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply({items: [{ref, kind: "curriculum", title: "Optics"}]}))
      .mockResolvedValueOnce(reply({ref, kind: "curriculum", content: excerpt}))
      .mockImplementation(async () => reply({items: [
        {ref, kind: "curriculum", title: "Optics"},
        ...Array.from({length: 4}, (_, i) => ({
          ref: `curriculum:99999999-9999-4999-8999-${String(i).padStart(12, "0")}`, kind: "curriculum",
          title: "Related source", snippet: "Additional search context.",
        })),
      ]}))
    const lookup = createDatasetLookup(provider, fetch, "Search Edumix")!
    await lookup.run("search_edumix", {query: "lenses", kinds: ["curriculum"]})
    await lookup.run("inspect_edumix", {handle: "source1"})
    await lookup.run("search_edumix", {query: "optics", kinds: ["curriculum"]})
    await lookup.run("search_edumix", {query: "prism", kinds: ["curriculum"]})
    expect(lookup.tools()).toEqual([])
    const carried = lookup.earlierEvidence()!
    expect(carried.remaining).toBe(0)
    expect(carried.sources).toHaveLength(5)
    expect(carried.sources[0]).toMatchObject({handle: "source1", title: "Optics", content: excerpt.slice(0, 650)})
    expect(JSON.stringify(carried.sources).length).toBeLessThanOrEqual(4_500)
    expect(JSON.stringify(lookup.earlierEvidence())).not.toContain(ref)
    expect(createDatasetLookup(provider, fetch, "Search Edumix")?.earlierEvidence()).toBeUndefined()
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it("rejects a repeated query without spending another slot and stops after four attempts", async () => {
    const fetch = vi.fn(async () => reply({items: []}))
    const lookup = createDatasetLookup(provider, fetch, "Search Edumix")!
    await lookup.run("search_edumix", {query: " lenses ", kinds: ["material", "expectation"]})
    await expect(lookup.run("search_edumix", {query: "lenses", kinds: ["expectation", "material"]})).rejects.toThrow("already attempted")
    for(const query of ["light", "reflection", "prism"]) await lookup.run("search_edumix", {query, kinds: ["material"]})
    expect(lookup.tools()).toEqual([])
    await expect(lookup.run("search_edumix", {query: "ray tracing", kinds: ["material"]})).rejects.toThrow("budget")
    expect(fetch).toHaveBeenCalledTimes(4)
  })
})
