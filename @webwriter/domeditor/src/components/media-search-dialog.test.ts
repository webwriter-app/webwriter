// @vitest-environment happy-dom
import {afterEach, describe, expect, it, vi} from "vitest"
import {MediaSearchDialog} from "./media-search-dialog"

afterEach(() => document.body.replaceChildren())

const image = (id: string) => ({id, title: `Leaf ${id}`, url: `https://images.example/${id}.jpg`, foreign_landing_url: `https://images.example/${id}`,
  creator: "Ann", license: "by", license_version: "4.0", thumbnail: `https://api.example/${id}/thumb/`})
const page = (ids: string[], pageCount = 2) => new Response(JSON.stringify({result_count: 40, page_count: pageCount, results: ids.map(image)}), {headers: {"content-type": "application/json"}})

const mount = async () => {
  const dialog = new MediaSearchDialog()
  document.body.append(dialog)
  await dialog.updateComplete
  return dialog
}

describe("media search dialog", () => {
  it("searches, pages, previews a result with its credit and resolves with the choice", async () => {
    const dialog = await mount()
    dialog.fetch = vi.fn().mockResolvedValueOnce(page(["a", "b"])).mockResolvedValueOnce(page(["c"]))
    const chosen = dialog.open("image")
    await dialog.updateComplete
    const root = dialog.shadowRoot!
    expect(root.querySelector("dialog")!.open).toBe(true)
    const input = root.querySelector<HTMLInputElement>("input[type=search]")!
    input.value = "leaf"
    input.dispatchEvent(new Event("input"))
    await dialog.updateComplete
    root.querySelector<HTMLFormElement>("form")!.requestSubmit()
    await vi.waitFor(() => expect(root.querySelectorAll(".result")).toHaveLength(2))
    expect(root.querySelector(".status")!.textContent).toBe("40 results from Openverse")
    expect(root.querySelector<HTMLButtonElement>(".insert")!.disabled).toBe(true)

    root.querySelector<HTMLButtonElement>(".pages button:last-child")!.click()
    await vi.waitFor(() => expect(root.querySelectorAll(".result")).toHaveLength(1))
    expect(new URL((dialog.fetch as any).mock.calls[1][0]).searchParams.get("page")).toBe("2")
    expect(root.querySelector(".pages span")!.textContent).toBe("Page 2")

    root.querySelector<HTMLButtonElement>(".result")!.click()
    await dialog.updateComplete
    expect(root.querySelector(".credit")!.textContent).toContain("“Leaf c” by Ann, CC-BY-4.0")
    expect(root.querySelector<HTMLAnchorElement>(".credit a")!.href).toBe("https://images.example/c")
    root.querySelector<HTMLButtonElement>(".insert")!.click()
    await expect(chosen).resolves.toMatchObject({id: "openverse:c", url: "https://images.example/c.jpg", license: "CC-BY-4.0"})
    expect(root.querySelector("dialog")!.open).toBe(false)
  })

  it("sends only the origin to Openverse and shares image fallbacks between the grid and preview", async () => {
    const dialog = await mount()
    const thumbnail = "https://api.openverse.org/v1/images/a/thumb/"
    dialog.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({results: [{...image("a"), thumbnail}]})))
    void dialog.open("image", "birds")
    const root = dialog.shadowRoot!
    await vi.waitFor(() => expect(root.querySelector(".thumb img")).toBeTruthy())
    root.querySelector<HTMLButtonElement>(".result")!.click()
    await dialog.updateComplete
    for(const img of root.querySelectorAll("img")) {
      expect(img.src).toBe(thumbnail)
      expect(img.getAttribute("referrerpolicy")).toBe("strict-origin")
    }
    root.querySelector(".thumb img")!.dispatchEvent(new Event("error"))
    await dialog.updateComplete
    expect(root.querySelectorAll("img")).toHaveLength(2)
    for(const img of root.querySelectorAll("img")) {
      expect(img.src).toBe(image("a").url)
      expect(img.getAttribute("referrerpolicy")).toBe("no-referrer")
    }
    root.querySelector(".preview img")!.dispatchEvent(new Event("error"))
    await dialog.updateComplete
    expect(root.querySelector("img")).toBeNull()
    expect(root.querySelector(".thumb .icon")).toBeTruthy()
    expect(root.querySelector(".credit")!.textContent).toContain("Leaf a")
  })

  it("returns the selected result from the new media tab", async () => {
    const dialog = await mount()
    dialog.fetch = vi.fn().mockResolvedValueOnce(page(["a"], 1)).mockResolvedValueOnce(page(["b"], 1))
    const chosen = dialog.open("image", "birds")
    await vi.waitFor(() => expect(dialog.shadowRoot!.querySelectorAll(".result")).toHaveLength(1))
    dialog.shadowRoot!.querySelector<HTMLButtonElement>(".kinds button:nth-child(2)")!.click()
    await vi.waitFor(() => expect((dialog.fetch as any).mock.calls).toHaveLength(2))
    expect(new URL((dialog.fetch as any).mock.calls[1][0]).pathname).toBe("/v1/audio/")
    await vi.waitFor(() => expect(dialog.shadowRoot!.querySelector(".result")?.textContent).toContain("Leaf b"))
    dialog.shadowRoot!.querySelector<HTMLButtonElement>(".result")!.click()
    await dialog.updateComplete
    dialog.shadowRoot!.querySelector<HTMLButtonElement>(".insert")!.click()
    await expect(chosen).resolves.toMatchObject({kind: "audio", id: "openverse:b"})
  })

  it("cancels the old search even when the new tab has no query", async () => {
    const dialog = await mount()
    const fetch = dialog.fetch = vi.fn().mockReturnValue(new Promise(() => {}))
    const chosen = dialog.open("image", "leaves")
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const root = dialog.shadowRoot!
    const input = root.querySelector<HTMLInputElement>("input[type=search]")!
    input.value = ""
    input.dispatchEvent(new Event("input"))
    root.querySelector<HTMLButtonElement>(".kinds button:nth-child(2)")!.click()
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true)
    root.querySelector<HTMLButtonElement>(".close")!.click()
    await expect(chosen).resolves.toBeNull()
  })

  it("settles a superseded open even when the dialog has not rendered again", async () => {
    const dialog = await mount()
    const first = dialog.open("image", "forest")
    const fetch = dialog.fetch = vi.fn().mockResolvedValue(page(["a"], 1))
    const next = dialog.open("audio", "rain")

    await expect(first).resolves.toBeNull()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const request = new URL(fetch.mock.calls[0][0])
    expect(request.pathname).toBe("/v1/audio/")
    expect(request.searchParams.get("q")).toBe("rain")
    dialog.shadowRoot!.querySelector("dialog")!.close()
    await expect(next).resolves.toBeNull()
  })

  it("cancels a pending open when detached before rendering", async () => {
    const dialog = await mount()
    const fetch = dialog.fetch = vi.fn()
    const chosen = dialog.open("image", "forest")
    dialog.remove()

    await expect(chosen).resolves.toBeNull()
    await dialog.updateComplete
    expect(dialog.shadowRoot!.querySelector("dialog")!.open).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("aborts an in-flight search and ignores its response when reopened", async () => {
    const dialog = await mount()
    let finishFirst!: (response: Response) => void
    const fetch = dialog.fetch = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finishFirst = resolve }))
      .mockResolvedValueOnce(page(["new"], 1))
    const first = dialog.open("image", "forest")
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    const firstSignal: AbortSignal = fetch.mock.calls[0][1].signal

    const next = dialog.open("image", "river")

    await expect(first).resolves.toBeNull()
    expect(firstSignal.aborted).toBe(true)
    const root = dialog.shadowRoot!
    await vi.waitFor(() => expect(root.querySelector(".result")?.textContent).toContain("Leaf new"))
    finishFirst(page(["old"], 1))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(root.querySelector(".result")?.textContent).toContain("Leaf new")
    dialog.close()
    await expect(next).resolves.toBeNull()
  })
})
