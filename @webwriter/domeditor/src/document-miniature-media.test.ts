// @vitest-environment happy-dom
import {afterEach, expect, it, vi} from "vitest"
import {flatness, wikimediaAddresses} from "./document-miniature-media"

afterEach(() => { vi.unstubAllGlobals() })

const pixels = (paint: (index: number) => [number, number, number]) => Uint8ClampedArray.from({length: 48 * 27 * 4}, (_, offset) => offset % 4 === 3 ? 255 : paint(Math.floor(offset / 4))[offset % 4])

it("tells title cards and fades from footage", () => {
  // A blue card with a lighter panel and a little white lettering, like a video's opening title.
  const card = pixels(index => index % 48 > 16 && index % 48 < 32 && index > 300 && index < 1000 ? [70, 120, 230] : index % 97 === 0 ? [255, 255, 255] : [10, 40, 140])
  expect(flatness(card)).toBeGreaterThan(.45)
  expect(flatness(pixels(() => [0, 0, 0]))).toBe(1)
  const footage = pixels(index => [(index * 37) % 256, (index * 91) % 256, (index * 53) % 256])
  expect(flatness(footage)).toBeLessThan(.45)
})

it("finds the copyable address of pictures linked through Wikimedia's Special:FilePath", async () => {
  const fetch = vi.fn(async (_request: string) => new Response(JSON.stringify({query: {
    normalized: [{from: "File:Gutenberg bible.jpg", to: "File:Gutenberg bible.jpg"}, {from: "File:textiles; a spinning jenny.jpg", to: "File:Textiles; a spinning jenny.jpg"}],
    pages: [
      {title: "File:Gutenberg bible.jpg", imageinfo: [{thumburl: "https://upload.wikimedia.org/wikipedia/commons/c/cd/Gutenberg_bible.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo"}]},
      {title: "File:Textiles; a spinning jenny.jpg", imageinfo: [{thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/4/4a/Textiles.jpg/850px-Textiles.jpg"}]},
      {title: "File:Missing.jpg", missing: true},
    ],
  }})))
  vi.stubGlobal("fetch", fetch)
  const sources = [
    "https://commons.wikimedia.org/wiki/Special:FilePath/Gutenberg_bible.jpg?width=850",
    "https://commons.wikimedia.org/wiki/Special:FilePath/textiles%3B_a_spinning_jenny.jpg?width=850",
    "https://commons.wikimedia.org/wiki/Special:FilePath/Missing.jpg?width=850",
    "https://upload.wikimedia.org/wikipedia/commons/a/a0/Direct.png",
    "local.png",
  ]
  const addresses = await wikimediaAddresses(sources)
  expect(Object.fromEntries(addresses)).toEqual({
    [sources[0]]: "https://upload.wikimedia.org/wikipedia/commons/c/cd/Gutenberg_bible.jpg",
    [sources[1]]: "https://upload.wikimedia.org/wikipedia/commons/thumb/4/4a/Textiles.jpg/850px-Textiles.jpg",
  })
  // One request for the three files of the same width, which Wikimedia answers to any site.
  expect(fetch).toHaveBeenCalledTimes(1)
  const request = new URL(fetch.mock.calls[0][0])
  expect([request.host, request.pathname, request.searchParams.get("origin"), request.searchParams.get("iiurlwidth")]).toEqual(["commons.wikimedia.org", "/w/api.php", "*", "850"])
  expect(request.searchParams.get("titles")).toBe("File:Gutenberg bible.jpg|File:textiles; a spinning jenny.jpg|File:Missing.jpg")
  fetch.mockClear()
  expect((await wikimediaAddresses(["local.png", "https://example.org/wiki/Special:FilePath/A.jpg"])).size).toBe(0)
  expect(fetch).not.toHaveBeenCalled()
})
