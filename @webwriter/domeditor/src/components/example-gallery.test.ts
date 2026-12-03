// @vitest-environment happy-dom
import {afterEach, expect, it, vi} from "vitest"
vi.mock("./example-document", () => ({}))
import {ExampleGallery} from "./example-gallery"
import {exampleDocuments} from "../example-documents"
import {t} from "../site-language"

const initialURL = location.href
afterEach(() => {document.body.replaceChildren(); history.replaceState(null, "", initialURL)})

it("lists every example, keeps a shareable example URL, and closes its learner view", async () => {
  history.replaceState(null, "", "/examples/?keep=yes#section")
  const gallery = new ExampleGallery()
  const heading = document.createElement("h1")
  heading.slot = "heading"
  heading.textContent = "Examples"
  gallery.append(heading)
  document.body.append(gallery)
  await gallery.updateComplete
  const root = gallery.shadowRoot!
  const dialogRoot = root.querySelector("example-dialog")!.shadowRoot!
  expect(root.querySelectorAll("li")).toHaveLength(exampleDocuments.length)
  expect(root.querySelector<HTMLSlotElement>(".gallery-heading slot[name=heading]")?.assignedElements()).toContain(heading)
  expect([...root.querySelectorAll("a.thumbnail")].map(card => card.getAttribute("href"))).toEqual(exampleDocuments.map(example => `?example=${example.id}`))
  expect([...root.querySelectorAll("a.thumbnail")].every(card => card.getAttribute("data-card-overlay") === "Show example")).toBe(true)
  expect([...root.querySelectorAll("a.thumbnail")].map(card => [...card.querySelectorAll(".metadata .pill")].map(pill => pill.textContent))).toEqual(exampleDocuments.map(example => [{canvas: "Canvas", board: "Board", document: "Document"}[example.layout], example.subject, example.duration]))
  expect([...root.querySelectorAll("example-preview")].map(preview => preview.getAttribute("example-id"))).toEqual(exampleDocuments.map(example => example.id))
  expect(root.querySelector("h2, .description, .actions")).toBeNull()
  expect(root.querySelectorAll("a")).toHaveLength(exampleDocuments.length)
  const [, second] = exampleDocuments
  root.querySelector<HTMLAnchorElement>(`a[href="?example=${second.id}"]`)!.click()
  await vi.waitFor(() => expect(dialogRoot.querySelector("dialog")?.open).toBe(true))
  expect(dialogRoot.querySelector("example-document")?.getAttribute("example-id")).toBe(second.id)
  expect(dialogRoot.querySelector("dialog")?.getAttribute("aria-label")).toBe(t(second.title))
  expect(new URL(location.href).searchParams.get("example")).toBe(second.id)
  dialogRoot.querySelector("example-document")!.dispatchEvent(new CustomEvent("close-example"))
  await gallery.updateComplete
  expect(dialogRoot.querySelector("example-document")).toBeNull()
  expect(location.search).toBe("?keep=yes")
  expect(location.hash).toBe("#section")
})

it("shows each example in its authored layout without layout switches", async () => {
  const gallery = new ExampleGallery()
  document.body.append(gallery)
  await gallery.updateComplete
  const root = gallery.shadowRoot!
  expect(root.querySelector('[role="tablist"], [role="tab"], [role="tabpanel"]')).toBeNull()
  expect([...root.querySelectorAll("example-preview")].some(preview => preview.hasAttribute("layout"))).toBe(false)
  const open = vi.spyOn(root.querySelector("example-dialog") as any, "open").mockResolvedValue(undefined)
  root.querySelector<HTMLAnchorElement>("a.thumbnail")!.click()
  expect(open).toHaveBeenCalledWith(exampleDocuments[0].id)
})

it("shows a Slides badge for an example authored in Slides", async ({onTestFinished}) => {
  const example = exampleDocuments[0]
  const previousLayout = example.layout
  onTestFinished(() => { example.layout = previousLayout })
  example.layout = "slides"
  const gallery = new ExampleGallery()
  document.body.append(gallery)
  await gallery.updateComplete
  const badge = gallery.shadowRoot!.querySelector(`a[href="?example=${example.id}"] .pill.layout`)
  expect(badge?.textContent).toBe("Slides")
  expect(badge?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
})

it("opens a direct example link on arrival", async () => {
  history.replaceState(null, "", `/examples/?example=${exampleDocuments[0].id}`)
  const gallery = new ExampleGallery()
  document.body.append(gallery)
  await vi.waitFor(() => expect(gallery.shadowRoot?.querySelector("example-dialog")?.shadowRoot?.querySelector("dialog")?.open).toBe(true))
  expect(gallery.shadowRoot?.querySelector("example-dialog")?.shadowRoot?.querySelector("example-document")?.getAttribute("example-id")).toBe(exampleDocuments[0].id)
})
