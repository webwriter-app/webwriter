import {describe, expect, it} from "vitest"
import {documentLanguageName, orderedLanguageOptions} from "./language-suggestions"

const supported = `
  en-US en-GB en-CA en-AU en-IN fr es de-DE de-AT de-CH pt-PT pt-BR ru it pl
  zh-Hans zh-Hant hi ar bn ur id fa ja te tr vi ko bg hr cs da nl et fi el hu ga lv lt mt
  ro sk sl sv nb nn is uk sr sq mk bs cnr lb be ca gl ms he
`.trim().split(/\s+/).sort()

describe("language suggestions", () => {
  it("offers exactly the supported tags, sorted by name", () => {
    const options = orderedLanguageOptions([])
    expect(options.map(option => option.value).sort()).toEqual(supported)
    expect(options.map(option => option.label)).toEqual(
      options.map(option => option.label).sort((a, b) => a.localeCompare(b, "en", {sensitivity: "base"})),
    )
    expect(options.every(option => option.description === option.value && !option.dividerBefore)).toBe(true)
    expect(documentLanguageName("cnr")).toBe("Montenegrin")
  })

  it("places preferred language families in an alphabetical section above the divider", () => {
    const options = orderedLanguageOptions(["fr-CA", "de-DE", "en-GB", "en-US", "xx"])
    const divider = options.findIndex(option => option.dividerBefore)
    expect(options.slice(0, divider).map(option => option.value)).toEqual([
      "en-AU", "en-CA", "en-IN", "en-GB", "en-US",
      "fr", "de-AT", "de-DE", "de-CH",
    ])
    expect(options.slice(divider).map(option => option.value)).toEqual(
      orderedLanguageOptions([]).filter(option => !options.slice(0, divider).some(item => item.value === option.value))
        .map(option => option.value),
    )
    expect(options.filter(option => option.dividerBefore)).toHaveLength(1)
  })

  it("names existing languages while preserving an unrecognized custom tag for display", () => {
    expect(documentLanguageName("en")).toBe("English")
    expect(documentLanguageName("fr-CA")).toContain("French")
    expect(documentLanguageName("ZH-hant")).toContain("Chinese (Traditional)")
    expect(documentLanguageName("x-custom")).toBe("x-custom")
    expect(documentLanguageName("")).toBe("")
  })
})
