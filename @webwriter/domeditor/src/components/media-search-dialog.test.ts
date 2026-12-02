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

  it("resolves with null when closed and searches again when the media type changes", async () => {
    const dialog = await mount()
    dialog.fetch = vi.fn().mockResolvedValue(page(["a"], 1))
    const chosen = dialog.open("image", "birds")
    await vi.waitFor(() => expect(dialog.shadowRoot!.querySelectorAll(".result")).toHaveLength(1))
    dialog.shadowRoot!.querySelector<HTMLButtonElement>(".kinds button:nth-child(2)")!.click()
    await vi.waitFor(() => expect((dialog.fetch as any).mock.calls).toHaveLength(2))
    expect(new URL((dialog.fetch as any).mock.calls[1][0]).pathname).toBe("/v1/audio/")
    dialog.shadowRoot!.querySelector<HTMLButtonElement>(".close")!.click()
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
