import type {AIEffort} from "../ai-client"
import {graphicShapeSections} from "../graphic"
import {mathStructureOptions} from "../math"
import {
  headingInsertionTags,
  insertionMenuItems,
  sectionInsertionTags,
} from "./insertion-menu"
import {type RibbonMenuButton, type RibbonMenuGroup} from "./ribbon-menu"
import {elementStyleCategories} from "../element-styles"

export type RibbonMenuName = "File" | "Start" | "Edit" | "Style" | "History"

export const menuTabs: RibbonMenuName[] = ["File"]
export const dropdownMenus: RibbonMenuName[] = ["File"]

export const aiEfforts: {label: string, value: AIEffort}[] = [
  {label: "Low", value: "low"},
  {label: "Medium", value: "medium"},
  {label: "High", value: "high"},
]

/** Prompts that apply to the whole document, offered in the AI chat. */
export const aiStockPrompts: {label: string, prompt: string}[] = [
  {label: "Suggest a design", prompt: "Suggest a design for the whole document and apply it: choose a fitting document theme on the body (font, text, link and accent colors, background) and give headings, notes, figures and widgets a calm, consistent look with WebWriter's style options. Keep the content as it is."},
  {label: "Add media", prompt: "Add media where they help learners understand this document: graphics, formulas, tables and fitting widgets such as charts, maps or timelines. Embed images, audio, video or websites only from addresses in the document or my attachments, never invented ones."},
  {label: "Make it interactive", prompt: "Make this document interactive: turn content that suits it into widgets, and after each part add tasks that let learners check their understanding, with correct answers and helpful feedback. Keep the existing text."},
  {label: "Improve the structure", prompt: "Improve the structure of this document: a clear title, a short introduction with learning goals, headings in order, short paragraphs, lists where they help, and a summary at the end. Keep the content and widgets."},
  {label: "Simplify the language", prompt: "Rewrite the text of this document in clear, simple language for the learners: short sentences, and popups that explain key terms. Keep the facts and the structure, and leave the widgets unchanged."},
  {label: "Add a summary", prompt: "Add a short summary of the key points at the end of this document, and a details block with further background for learners who want more."},
]

export const storageLocations = [
  {label: "Local", value: "local", icon: "Local"},
  {label: "Development server", value: "development-server", icon: "Cloud"},
] as const
export type StorageLocation = typeof storageLocations[number]["value"]

type InsertionSection = "Text" | "Lists" | "Media"

const groupedGraphicShapeButtons: RibbonMenuButton[] = graphicShapeSections.flatMap(section => section.rows.flatMap((row, rowIndex) => [
  ...row.map((option, column) => ({
    label: option.label,
    action: `insert-graphic-shape:${option.type}`,
    icon: option.icon,
    category: section.label,
    path: option.path,
    pathFill: option.pathFill,
    galleryRowStart: column === 0,
  })),
  ...(section.label === "Basic" && rowIndex === 0
    ? [{label: "Import graphic", action: "import-graphic", icon: "Upload", category: section.label, galleryColumns: 3}]
    : []),
]))

export const insertMathStructureButtons: RibbonMenuButton[] = mathStructureOptions.map(option => ({
  label: option.title,
  action: `insert-math:${option.command.slice("structure:".length)}`,
  iconText: option.label,
}))

export const graphicAlignButtons: RibbonMenuButton[] = [
  {label: "Align left", action: "arrange-graphic:align-left", icon: "Graphic align left"},
  {label: "Align center", action: "arrange-graphic:align-center", icon: "Graphic align center"},
  {label: "Align right", action: "arrange-graphic:align-right", icon: "Graphic align right"},
  {label: "Align top", action: "arrange-graphic:align-top", icon: "Graphic align top"},
  {label: "Align middle", action: "arrange-graphic:align-middle", icon: "Graphic align middle"},
  {label: "Align bottom", action: "arrange-graphic:align-bottom", icon: "Graphic align bottom"},
]

export const graphicDistributeButtons: RibbonMenuButton[] = [
  {label: "Distribute horizontally", action: "arrange-graphic:distribute-horizontal", icon: "Distribute horizontally"},
  {label: "Distribute vertically", action: "arrange-graphic:distribute-vertical", icon: "Distribute vertically"},
]

export const graphicOrderButtons: RibbonMenuButton[] = [
  {label: "Bring forward", action: "arrange-graphic:bring-forward", icon: "Bring forward"},
  {label: "Send backward", action: "arrange-graphic:send-backward", icon: "Send backward"},
  {label: "Bring to front", action: "arrange-graphic:bring-front", icon: "Bring to front"},
  {label: "Send to back", action: "arrange-graphic:send-back", icon: "Send to back"},
]

const insertionButtonForTag = (tag: string): RibbonMenuButton => {
  const item = insertionMenuItems.find(candidate => candidate.tag === tag)
  if(!item) throw new TypeError(`Missing insertion menu item for <${tag}>`)
  return {label: item.name, action: `element:${tag}`, icon: item.icon ?? item.name}
}

const insertionSubmenuForTags = (tags: readonly string[]) => tags.map(insertionButtonForTag)

export const orderedListStyles: RibbonMenuButton[] = [
  {label: "1, 2, 3", action: "list-style:ol:decimal", icon: "Enumeration"},
  {label: "01, 02, 03", action: "list-style:ol:decimal-leading-zero", icon: "ListLeadingZero"},
  {label: "a, b, c", action: "list-style:ol:lower-alpha", icon: "ListLowerAlpha"},
  {label: "A, B, C", action: "list-style:ol:upper-alpha", icon: "ListUpperAlpha"},
  {label: "i, ii, iii", action: "list-style:ol:lower-roman", icon: "ListLowerRoman"},
  {label: "I, II, III", action: "list-style:ol:upper-roman", icon: "ListUpperRoman"},
  {label: "No marker", action: "list-style:ol:none", icon: "ListNoMarker"},
]

export const listInsertionOptions: RibbonMenuButton[] = [
  {
    label: "Enumeration",
    action: "element:ol",
    icon: "Enumeration",
    submenu: orderedListStyles,
  },
  {label: "Disc", action: "list-style:ul:disc", icon: "ListDisc"},
  {label: "Circle", action: "list-style:ul:circle", icon: "ListCircle"},
  {label: "Square", action: "list-style:ul:square", icon: "ListSquare"},
  {label: "No marker", action: "list-style:ul:none", icon: "ListNoMarker"},
]

const groupedMediaInsertionTags = new Set<string>([
  ...sectionInsertionTags,
])

const insertionMenuButtons = (sections: readonly InsertionSection[]) => insertionMenuItems
  .filter(item => (sections as readonly string[]).includes(item.section))
  .flatMap<RibbonMenuButton>(item => {
    if(!item.tag) return [{label: item.name, action: item.name, icon: item.icon ?? item.name}]
    if(item.section === "Lists") {
      if(item.tag === "ul") {
        return [{
          label: item.name,
          action: "element:ul",
          icon: "List",
          submenu: listInsertionOptions,
        }]
      }
      if(item.tag === "ol") return []
      return [{
        label: item.name,
        action: `element:${item.tag}`,
        icon: item.icon ?? item.name,
      } satisfies RibbonMenuButton]
    }
    if(item.section === "Text" && item.tag === "pre") return []
    if(item.section === "Text" && item.tag === "h1") {
      return [{
        label: "Heading",
        action: `element:${item.tag}`,
        submenu: insertionSubmenuForTags(["h1", ...headingInsertionTags]),
      } satisfies RibbonMenuButton]
    }
    if(item.section === "Text" && headingInsertionTags.includes(item.tag as typeof headingInsertionTags[number])) return []
    if(item.section === "Media" && item.tag === "section") {
      return [{label: item.name, action: `element:${item.tag}`, icon: item.icon ?? item.name}]
    }
    if(item.section === "Media" && groupedMediaInsertionTags.has(item.tag)) return []
    if(item.section === "Media" && item.tag === "svg") {
      return [{label: item.name, action: `element:${item.tag}`, icon: "Graphic", submenu: groupedGraphicShapeButtons}]
    }
    if(item.section === "Media" && item.tag === "math") {
      return [{label: item.name, action: item.name, icon: "Formula", submenu: insertMathStructureButtons}]
    }
    return [{label: item.name, action: `element:${item.tag}`, icon: item.icon ?? item.name}]
  })

const insertionButtonLabel = (button: RibbonMenuButton) => typeof button === "string" ? button : button.label

const groupedInsertionMenuGroup = (
  label: string,
  buttonLabels: readonly string[],
): RibbonMenuGroup => {
  const buttons = insertionMenuButtons(["Text", "Lists", "Media"])
  return {
    label,
    buttons: buttonLabels.map(buttonLabel => {
      const button = buttons.find(candidate => insertionButtonLabel(candidate) === buttonLabel)
      if(!button) throw new TypeError(`Missing insertion button ${buttonLabel}`)
      return button
    }),
  }
}

export const insertionMenuGroups: RibbonMenuGroup[] = [
  groupedInsertionMenuGroup("Text", ["Paragraph", "Heading", "List"]),
  groupedInsertionMenuGroup("Lists", ["Details", "Table"]),
  groupedInsertionMenuGroup("Media", ["Image", "Graphic", "Audio", "Website", "Video"]),
]

const elementInsertionMenuGroup: RibbonMenuGroup = {
  label: "Elements",
  buttons: insertionMenuGroups.flatMap(group => group.buttons),
}

export const fileFormatButtons = (action: "save" | "save-as" | "download"): RibbonMenuButton[] => [
  {label: "HTML (.html)", action: `${action}:html`, icon: "HTML"},
  {label: "Offline HTML (.offline.html)", action: `${action}:offline`, icon: "OfflineHTML"},
]

export const menuGroups: Record<RibbonMenuName, RibbonMenuGroup[]> = {
  File: [
    {
      label: "File",
      buttons: [
        {
          label: "New",
          submenu: [
            {label: "Document", action: "new:document", icon: "Document"},
            {label: "Canvas", action: "new:canvas", icon: "Canvas"},
            {label: "Slides", action: "new:slides", icon: "Presentation"},
            {label: "Board", action: "new:board", icon: "Columns"},
          ],
        },
        "Open",
        {label: "Save", submenu: fileFormatButtons("save")},
        {label: "Save as", submenu: fileFormatButtons("save-as")},
        "Print",
      ],
    },
  ],
  Start: [
    {label: "Marks", buttons: []},
    elementInsertionMenuGroup,
  ],
  Edit: [
    {label: "Marks", buttons: []},
    {
      label: "Document",
      buttons: [],
    },
    {label: "Section", buttons: []},
    {label: "Heading group", buttons: []},
    {label: "List", buttons: []},
    {label: "Media", buttons: []},
    {label: "Dialog", buttons: []},
    {label: "Layout", buttons: []},
    {label: "Graphic", buttons: []},
    {label: "Widget", buttons: []},
    {label: "Comments", buttons: []},
    {
      label: "Review",
      buttons: [
        "Spelling", "Grammar", "Translate",
        "Track Changes", "Accept", "Reject",
      ],
    },
    {label: "View", buttons: ["Zoom", "Guides", "Fullscreen"]},
  ],
  Style: elementStyleCategories.map(category => ({label: category.label, buttons: []})),
  History: [
    {label: "Versions", buttons: []},
  ],
}

export type ContextDrawerPolicy = {
  menu: RibbonMenuName
  surface: "ribbon" | "toolbox"
  activeTool?: "Edit" | "Style" | "Review"
  documentSelected?: boolean
  paragraphSelected?: boolean
  sectionSelected?: boolean
  layout?: "grid" | "flex" | "columns"
  layoutItem?: boolean
  headingGroup?: boolean
  orderedList?: boolean
  media?: boolean
  dialog?: boolean
  table?: boolean
  graphic?: boolean
  disclosure?: boolean
  figure?: boolean
  math?: boolean
  widget?: boolean
  startPackages?: RibbonMenuGroup
}

const contextDrawerLabels = {
  documentSelected: "Document",
  paragraphSelected: "Paragraph",
  sectionSelected: "Section",
  headingGroup: "Heading group",
  orderedList: "List",
  disclosure: "Disclosure",
  graphic: "Graphic",
  table: "Layout",
  media: "Media",
  dialog: "Dialog",
  figure: "Section",
  widget: "Widget",
} as const

// The ribbon and toolbox intentionally prioritize overlapping selections differently.
const ribbonContextPriority = [
  "paragraphSelected", "widget", "media", "dialog", "graphic", "headingGroup", "orderedList", "disclosure", "figure",
] as const satisfies readonly (keyof typeof contextDrawerLabels)[]
const toolboxContextPriority = [
  "documentSelected", "paragraphSelected", "widget", "sectionSelected", "headingGroup", "orderedList", "disclosure",
  "graphic", "table", "media", "dialog", "figure",
] as const satisfies readonly (keyof typeof contextDrawerLabels)[]

/** Selects specialized edit drawers in their established priority order. */
export function contextDrawerPolicy(context: ContextDrawerPolicy): RibbonMenuGroup[] {
  if(context.surface === "toolbox" && context.activeTool === "Style") return menuGroups.Style
  if(context.surface === "toolbox" && context.activeTool === "Review") {
    return menuGroups.Edit.filter(group => group.label === "Comments")
  }
  if(context.surface === "toolbox" && context.activeTool !== "Edit") return []
  if(context.menu !== "Edit") {
    const groups = menuGroups[context.menu]
    return context.menu === "Start" && context.startPackages ? [...groups, context.startPackages] : groups
  }
  const priority = context.surface === "ribbon" ? ribbonContextPriority : toolboxContextPriority
  const selected = priority.find(key => context[key] && menuGroups.Edit.some(group => group.label === contextDrawerLabels[key]))
  if(selected) {
    const label = contextDrawerLabels[selected]
    return menuGroups.Edit.filter(group => group.label === label)
  }
  return context.surface === "toolbox"
    ? []
    : menuGroups.Edit
}
