import {describe, expect, it} from "vitest"
import {contextDrawerPolicy, menuGroups} from "./ribbon-menu-config"

it("keeps the New menu labels, actions, and icons in layout order", () => {
  const command = menuGroups.File.flatMap(group => group.buttons)
    .find(button => typeof button !== "string" && button.label === "New")
  expect(typeof command === "object" && command.submenu).toEqual([
    {label: "Document", action: "new:document", icon: "Document"},
    {label: "Canvas", action: "new:canvas", icon: "Canvas"},
    {label: "Slides", action: "new:slides", icon: "Presentation"},
    {label: "Board", action: "new:board", icon: "Columns"},
  ])
})

const labels = (surface: "ribbon" | "toolbox", context: Record<string, boolean> = {}) =>
  contextDrawerPolicy({menu: "Edit", surface, ...(surface === "toolbox" ? {activeTool: "Edit" as const} : {}), ...context}).map(group => group.label)

describe("context drawer policy", () => {
  it("keeps existing contextual controls without creating Section or quote drawers", () => {
    expect(labels("ribbon", {paragraphSelected: true, media: true})).toEqual(["Media"])
    expect(labels("toolbox", {headingGroup: true, table: true})).toEqual(["Heading group"])
    expect(labels("ribbon")).not.toContain("Quote")
  })

  it("keeps specialized media, dialog, table, list, and disclosure drawers distinct", () => {
    expect(labels("ribbon", {media: true, dialog: true})).toEqual(["Media"])
    expect(labels("toolbox", {dialog: true, table: true})).toEqual(["Layout"])
    expect(labels("toolbox", {table: true})).toEqual(["Layout"])
    expect(labels("ribbon", {orderedList: true, disclosure: true})).toEqual(["List"])
    expect(labels("toolbox", {disclosure: true})).toEqual([])
  })

  it("retains media controls without a separate Figure drawer", () => {
    expect(labels("ribbon", {media: true})).toEqual(["Media"])
    expect(labels("toolbox", {media: true})).toEqual(["Media"])
    expect(labels("ribbon")).not.toContain("Figure")
  })

  it("has no generic Attributes drawer", () => {
    expect(labels("toolbox")).toEqual([])
    expect(labels("ribbon")).not.toContain("Attributes")
    expect(labels("ribbon")).not.toContain("Section")
  })

  it("keeps Comments in Review while Versions use the bottom pane", () => {
    expect(contextDrawerPolicy({menu: "Edit", surface: "toolbox", activeTool: "Review"}).map(group => group.label))
      .toEqual(["Comments"])
  })

  it("shows widget options without a separate Attributes drawer", () => {
    expect(labels("toolbox", {widget: true})).toEqual(["Widget"])
    expect(labels("ribbon", {widget: true, media: true})).toEqual(["Widget"])
    expect(labels("toolbox", {paragraphSelected: true, widget: true})).toEqual(["Widget"])
  })
})
