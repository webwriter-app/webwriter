// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import {commonsLicense, isMediaSearchResult, mediaSearchAttribution, openverseLicense, searchMedia} from "./media-search"

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {status, headers: {"content-type": "application/json"}})

const openverseImage = {
  id: "d92f", title: "Leaf", foreign_landing_url: "https://www.flickr.com/photos/81044406@N06/15181212289",
  url: "https://live.staticflickr.com/3901/15181212289_37a94cc5b1_b.jpg", creator: "f0rm_and_v0id", creator_url: "https://www.flickr.com/photos/81044406@N06",
  license: "by-nc", license_version: "2.0", license_url: "https://creativecommons.org/licenses/by-nc/2.0/", width: 1024, height: 683,
  thumbnail: "https://api.openverse.org/v1/images/d92f/thumb/",
}

describe("media search", () => {
  it("reads Openverse images with their credit and asks for the right page and license", async () => {
    const fetch = vi.fn().mockResolvedValue(json({result_count: 240, page_count: 12, results: [openverseImage, {id: "bad", url: "javascript:alert(1)"}]}))
    const page = await searchMedia({query: " leaf ", kind: "image", page: 2, license: "modify"}, fetch)
    const url = new URL(fetch.mock.calls[0][0])
    expect(url.origin + url.pathname).toBe("https://api.openverse.org/v1/images/")
    expect(Object.fromEntries(url.searchParams)).toEqual({q: "leaf", page: "2", page_size: "20", license_type: "modification"})
    expect(page).toEqual({page: 2, hasNext: true, total: 240, results: [{
      id: "openverse:d92f", kind: "image", title: "Leaf", url: openverseImage.url, thumbnail: openverseImage.thumbnail, width: 1024, height: 683,
      creator: "f0rm_and_v0id", creatorUrl: openverseImage.creator_url, license: "CC-BY-NC-2.0", licenseUrl: openverseImage.license_url,
      sourceUrl: openverseImage.foreign_landing_url, provider: "Openverse", attribution: "“Leaf” by f0rm_and_v0id, CC-BY-NC-2.0",
    }]})
  })

  it("reads Openverse audio with its duration in seconds", async () => {
    const fetch = vi.fn().mockResolvedValue(json({result_count: 1, page_count: 1, results: [{...openverseImage, id: "a1", url: "https://cdn.freesound.org/previews/157/157536_649468-hq.mp3", duration: 300267, license: "by", license_version: "4.0", thumbnail: null}]}))
    const page = await searchMedia({query: "birdsong", kind: "audio", license: "public-domain"}, fetch)
    expect(new URL(fetch.mock.calls[0][0]).pathname).toBe("/v1/audio/")
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get("license")).toBe("cc0,pdm")
    expect(page.results[0]).toMatchObject({kind: "audio", duration: 300.267, license: "CC-BY-4.0"})
    expect(page.hasNext).toBe(false)
  })

  it("finds video on Wikimedia Commons and picks a WebM transcode browsers play", async () => {
    const fetch = vi.fn().mockResolvedValue(json({continue: {gsroffset: 20}, query: {pages: [{
      pageid: 7, index: 1, title: "File:Volcan CM1.mpg",
      imageinfo: [{url: "https://upload.wikimedia.org/x/Volcan_CM1.mpg?utm_source=commons", mime: "video/mpeg", duration: 98.76, width: 1920, height: 1080,
        thumburl: "https://thumb.wikimedia.org/x/330px-Volcan_CM1.mpg.jpg?utm_source=commons", descriptionurl: "https://commons.wikimedia.org/wiki/File:Volcan_CM1.mpg",
        extmetadata: {ObjectName: {value: "Volcan CM1"}, Artist: {value: "<a href=\"//commons.wikimedia.org/wiki/User:Someone\">Some&amp;one</a>"},
          LicenseShortName: {value: "CC BY-SA 4.0"}, LicenseUrl: {value: "https://creativecommons.org/licenses/by-sa/4.0"}}}],
      videoinfo: [{derivatives: [{type: "video/webm; codecs=\"vp9, opus\"", src: "https://upload.wikimedia.org/t/Volcan_CM1.mpg.240p.vp9.webm"},
        {type: "video/webm; codecs=\"vp9, opus\"", src: "https://upload.wikimedia.org/t/Volcan_CM1.mpg.480p.vp9.webm"}]}],
    }]}}))
    const page = await searchMedia({query: "volcano", kind: "video", page: 3}, fetch)
    const url = new URL(fetch.mock.calls[0][0])
    expect(url.origin).toBe("https://commons.wikimedia.org")
    expect(url.searchParams.get("gsrsearch")).toBe("filetype:video volcano")
    expect(url.searchParams.get("gsroffset")).toBe("40")
    expect(page).toEqual({page: 3, hasNext: true, results: [{
      id: "commons:7", kind: "video", title: "Volcan CM1", url: "https://upload.wikimedia.org/t/Volcan_CM1.mpg.480p.vp9.webm",
      thumbnail: "https://thumb.wikimedia.org/x/330px-Volcan_CM1.mpg.jpg", width: 1920, height: 1080, duration: 98.76,
      creator: "Some&one", creatorUrl: "https://commons.wikimedia.org/wiki/User:Someone", license: "CC-BY-SA-4.0",
      licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0", sourceUrl: "https://commons.wikimedia.org/wiki/File:Volcan_CM1.mpg",
      provider: "Wikimedia Commons", attribution: "“Volcan CM1” by Some&one, CC-BY-SA-4.0",
    }]})
  })

  it("explains rate limits and rejects empty queries", async () => {
    await expect(searchMedia({query: "x", kind: "image"}, vi.fn().mockResolvedValue(json({}, 429)))).rejects.toThrow(/too many searches/)
    await expect(searchMedia({query: "  ", kind: "image"}, vi.fn())).rejects.toThrow(/Enter what to search for/)
  })

  it("maps licenses and credits a result with WebWriter's attribution attributes", () => {
    expect([openverseLicense("cc0", "1.0"), openverseLicense("pdm", "1.0"), openverseLicense("by-nc-sa", "3.0"), openverseLicense("sampling+", "1.0")])
      .toEqual(["CC0-1.0", "Public Domain Mark 1.0", "CC-BY-NC-SA-3.0", "CC sampling+ 1.0"])
    expect([commonsLicense("CC BY 4.0"), commonsLicense("CC0"), commonsLicense("Public domain")]).toEqual(["CC-BY-4.0", "CC0-1.0", "Public domain"])
    const result = {id: "x", kind: "image" as const, title: "Leaf", url: "https://a.example/leaf.jpg", license: "CC-BY-4.0", sourceUrl: "https://a.example/leaf",
      creator: "Ann", provider: "Openverse" as const, attribution: "“Leaf” by Ann, CC-BY-4.0"}
    expect(isMediaSearchResult(result)).toBe(true)
    expect(isMediaSearchResult({...result, url: "javascript:alert(1)"})).toBe(false)
    expect(mediaSearchAttribution(result)).toEqual({"data-ww-attribution-type": "attribution", "data-ww-attribution-name": "Ann",
      "data-ww-license": "CC-BY-4.0", "data-ww-attribution-contact": "https://a.example/leaf"})
  })
})
