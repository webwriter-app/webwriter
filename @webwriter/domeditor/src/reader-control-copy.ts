import {boxStylePresets} from "./css-color"
import {elementStyleCategories, specializedElementStyle, specializedStyleDefinitions} from "./element-styles"
import {markOptions} from "./marks"

// These controls are shared with the editing view. The build also needs
// their labels without importing a DOM editor or any custom elements.
const readerMarkCopy = [
  "Formatting", "More formatting", "Remove formatting", "Increase font size", "Decrease font size", "Formula",
  "Font family", "Font size", "Font", "Size", "Default font", "Standard fonts", "Default", "No matches",
  "Text color", "Text background color", "Default text color", "No background color",
  "Automatic", "Custom", "Custom…", "Custom {label}", "Color {color}", "Recent custom colors", "{label} options",
  "Link type", "Popup", "Attachment", "Select {name}", "Remove {label}", ...markOptions.map(option => option.label),
]

const readerKeyboardCopy = [
  "Show shape keyboard", "Show formula keyboard", "Show link keyboard", "Shapes", "Shape pages", "Drawing modes",
  "Delete selected shapes", "Hide shape keyboard", "Brush presets by color and size", "Custom brushes", "Add brush",
  "Drawing opacity", "Formula keyboard", "Keyboard layout", "Keyboard controls", "Hide formula keyboard",
  "Hold key and click to insert", "Custom brush color", "Custom brush width", "Brush preview", "Color", "Width", "Opacity", "Cancel", "More shapes",
  "Link", "Web address", "Close link keyboard", "Apply link", "Apply web link", "Search or enter a web address",
  "No matching recent addresses", "Cross Reference", "Cross reference", "Search cross references", "Search document targets",
  "Apply cross reference", "No matching targets", "Citation", "Search citations", "Add citation", "No matching citations",
  "Link options", "Open in new tab", "Attachment keyboard", "Close attachment keyboard", "Preparing attachment…",
  "Attached file", "Local file", "Media in this document", "Preview", "Attach media", "No media sources available",
  "Attach large files?", "Title", "Authors", "Year", "Link (optional)", "Page or location", "Source type", "Book",
  "Journal article", "Article", "Book chapter", "Web page", "Report", "Thesis", "Conference paper", "Other",
  "Publisher", "Container source", "More details",
  "Close cross reference keyboard", "Close citation keyboard", "{label} keyboard", "{label} suggestions",
] as const

const toolboxProperties = new Set(["p", "h1", "ul", "picture", "video", "iframe", "summary", "table", "td", "svg", "figure", "math"]
  .flatMap(tag => {
    const profile = specializedElementStyle(tag)!
    return [...profile.primary, ...profile.advanced]
  }))
const toolboxDefinitions = [...specializedStyleDefinitions, ...elementStyleCategories.flatMap(category =>
  [...category.basic, ...category.advanced])].filter(definition => toolboxProperties.has(definition.name))

const readerToolboxCopy = [
  "Edit", "Elements", "Close", "Style", "Reset styles", "Options", "More options", "Level", "Heading {level}",
  "Open by default", "Type", "List", "Enumeration", "Indent", "Dedent", "List indentation", "Citation", "Start at",
  "Automatic", "Numbering", "Count backwards", "Item number", "Continue sequence", "Alternative text",
  "Table structure", "Column left", "Row above", "Column right", "Row below", "Enter a valid address.", "Enter a valid CSS shadow",
  "Previous style presets", "Next style presets", "Style presets, page {page} of {total}", "{label} style preset",
  "Color", "Background", "Rounding", "Default", "Accent {number}",
  "Paragraph", "Heading 1", "Heading 2", "Heading 3", "Heading 4", "Heading 5", "Heading 6", "Divider",
  "Quote", "Figure", "Caption", "List Item", "Details", "Summary", "Table", "Table Cell", "Table Header Cell",
  "Image", "Graphic", "Audio", "Video", "Website", "Formula", "Source URL", "Loop", "Muted", "Cover image",
  "Describe the audio", "Describe the video", "Describe the website", "Describe the image",
  "Margin", "Padding", "Height", "Width", "Border", "Text color", "Background color", "Opacity", "Filter", "Shadow",
  "More markers", "Top", "Bottom", "Left", "Right", "Done", "Crop edges in percent", "Crop {edge} (%)",
  "Clear {label}", "{label} presets", "{label} palette", "Border color", "{label} line style", "Automatic {label} line style",
  "Directional styles", "Close directional styles", "{label}: individual corners", "{label}: individual sides",
  "{side} border", "{side} border color", "Top left", "Top right", "Bottom left", "Bottom right", "top", "bottom", "left", "right",
  "solid", "dashed", "dotted", "double", "groove", "ridge", "inset", "outset",
  "Add filter", "Custom filter", "Custom filter…", "Close custom filter", "Filter type", "Custom shadow…", "Preview",
  "None", "Tiny", "Small", "Medium", "Large", "Huge", "Inset", "Actual size", "Disc", "Circle", "Square", "Diamond", "Arrow",
  ...boxStylePresets.map(preset => preset.name),
  ...toolboxDefinitions.map(definition => definition.label),
  ...toolboxDefinitions.filter(definition => !["list-style-type", "paint-order", "vector-effect"].includes(definition.name))
    .flatMap(definition => (definition.values ?? []).map(value => value[0].toUpperCase() + value.slice(1).replaceAll("-", " "))),
]

export const readerControlCopy = [...new Set([...readerMarkCopy, ...readerKeyboardCopy, ...readerToolboxCopy])]
