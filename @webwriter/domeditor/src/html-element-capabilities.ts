/**
 * Editing capabilities for the conforming elements in the WHATWG HTML index.
 *
 * This is documentation and a regression contract, not an editor schema. The
 * live DOM remains authoritative and unfamiliar/custom elements are preserved.
 * Update `htmlLivingStandardElementNames` from the linked index first; the
 * typed capability record will then require an explicit decision for every
 * added element.
 */

export const htmlLivingStandardElementIndex = {
  url: "https://html.spec.whatwg.org/multipage/indices.html#elements",
  checked: "2026-08-31",
} as const

export const htmlLivingStandardElementNames = [
  "a", "abbr", "address", "area", "article", "aside", "audio", "b", "base", "bdi", "bdo",
  "blockquote", "body", "br", "button", "canvas", "caption", "cite", "code", "col", "colgroup",
  "data", "datalist", "dd", "del", "details", "dfn", "dialog", "div", "dl", "dt", "em", "embed",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6",
  "head", "header", "hgroup", "hr", "html", "i", "iframe", "img", "input", "ins", "kbd", "label",
  "legend", "li", "link", "main", "map", "mark", "math", "menu", "meta", "meter", "nav", "noscript",
  "object", "ol", "optgroup", "option", "output", "p", "picture", "pre", "progress", "q", "rp", "rt",
  "ruby", "s", "samp", "script", "search", "section", "select", "selectedcontent", "slot", "small",
  "source", "span", "strong", "style", "sub", "summary", "sup", "svg", "table", "tbody", "td",
  "template", "textarea", "tfoot", "th", "thead", "time", "title", "tr", "track", "u", "ul", "var",
  "video", "wbr", "autonomous-custom-elements",
] as const

export type HTMLLivingStandardElementName = typeof htmlLivingStandardElementNames[number]
export type HTMLElementSupport = "full" | "partial" | "none"
export type HTMLElementInsertion = "menu" | "contextual" | "package" | "none"
export type HTMLElementCapabilityOwner =
  | "document"
  | "head"
  | "manipulation"
  | "mark"
  | "list"
  | "dialog"
  | "form"
  | "media"
  | "table"
  | "graphic"
  | "math"
  | "packages"
  | "platform"
  | "policy"

export type HTMLElementCapability = {
  support: HTMLElementSupport
  insertion: HTMLElementInsertion
  contentEditing: boolean
  attributeEditing: boolean
  structuralEditing: boolean
  intentionallyRestricted: boolean
  owner: HTMLElementCapabilityOwner
  comment: string
}

type CapabilityOverrides = Partial<Pick<
  HTMLElementCapability,
  "contentEditing" | "attributeEditing" | "structuralEditing" | "intentionallyRestricted"
>>

const capability = (
  support: HTMLElementSupport,
  owner: HTMLElementCapabilityOwner,
  insertion: HTMLElementInsertion,
  comment: string,
  overrides: CapabilityOverrides = {},
): HTMLElementCapability => ({
  support,
  insertion,
  contentEditing: true,
  attributeEditing: true,
  structuralEditing: false,
  intentionallyRestricted: false,
  owner,
  comment,
  ...overrides,
})

const full = (
  owner: HTMLElementCapabilityOwner,
  insertion: HTMLElementInsertion,
  comment: string,
  overrides?: CapabilityOverrides,
) => capability("full", owner, insertion, comment, overrides)

const partial = (
  owner: HTMLElementCapabilityOwner,
  insertion: HTMLElementInsertion,
  comment: string,
  overrides?: CapabilityOverrides,
) => capability("partial", owner, insertion, comment, overrides)

const none = (
  owner: HTMLElementCapabilityOwner,
  comment: string,
) => capability("none", owner, "none", comment, {
  contentEditing: false,
  attributeEditing: false,
  intentionallyRestricted: true,
})

/** Human-readable capability manifest. Keys intentionally match the tracked
 * WHATWG index above so a standard update cannot compile without a decision.
 * Restricted generic section tags also survive at a document viewport root
 * when explicitly marked with role="document". */
export const htmlElementCapabilities = {
  a: full("mark", "contextual", "Link mark with complete hyperlink controls."),
  abbr: full("mark", "contextual", "Abbreviation mark with editable expansion."),
  address: partial("document", "none", "Retained in native popovers. Generic address wrappers are unwrapped.", {intentionallyRestricted: true}),
  area: full("media", "contextual", "Image-map hotspot drawing and link controls.", {contentEditing: false, structuralEditing: true}),
  article: partial("document", "contextual", "Board cards and native popovers retain their wrappers. Generic articles are unwrapped.", {intentionallyRestricted: true}),
  aside: partial("document", "none", "Retained in native popovers. Generic asides are unwrapped.", {intentionallyRestricted: true}),
  audio: full("media", "menu", "Player, sources, tracks, fallback, and attributes.", {structuralEditing: true}),
  b: full("mark", "contextual", "Bold mark with semantic alias preservation."),
  base: full("head", "contextual", "Head metadata insertion and attributes.", {contentEditing: false}),
  bdi: full("mark", "contextual", "Advanced bidirectional-isolation mark."),
  bdo: full("mark", "contextual", "Bidirectional override with explicit direction."),
  blockquote: full("manipulation", "menu", "Block quote insertion and source citation.", {structuralEditing: true}),
  body: full("document", "none", "Primary authored editing surface.", {structuralEditing: true}),
  br: full("platform", "contextual", "Native and command-driven line breaks.", {contentEditing: false}),
  button: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  canvas: partial("policy", "none", "Preserved with attributes and fallback; drawing state is not DOM-editable.", {intentionallyRestricted: true}),
  caption: full("table", "contextual", "Table caption insertion, removal, and editing.", {structuralEditing: true}),
  cite: full("mark", "contextual", "Advanced citation mark."),
  code: full("mark", "contextual", "Inline code mark; preformatted blocks use styled paragraphs."),
  col: none("table", "Native column definitions and attributes are preserved; dedicated column editing is unsupported."),
  colgroup: none("table", "Native column groups and attributes are preserved; dedicated column editing is unsupported."),
  data: full("mark", "contextual", "Data mark with editable machine value."),
  datalist: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  dd: full("list", "contextual", "Description-list creation and keyboard editing."),
  del: full("mark", "contextual", "Deletion mark with citation and timestamp."),
  details: full("list", "menu", "Disclosure insertion, grouping, state, and keyboard behavior.", {structuralEditing: true}),
  dfn: full("mark", "contextual", "Advanced definition mark."),
  dialog: full("dialog", "none", "Existing dialogs remain editable; incoming dialog wrappers are stripped.", {intentionallyRestricted: true}),
  div: partial("document", "contextual", "Popups, slides viewports and canvas starting views retain their wrappers. Generic divisions are unwrapped.", {intentionallyRestricted: true}),
  dl: full("list", "none", "Existing description lists support keyboard editing; direct insertion is deliberately unsupported.", {structuralEditing: true, intentionallyRestricted: true}),
  dt: full("list", "contextual", "Description-list term creation and editing."),
  em: full("mark", "contextual", "Semantic italic alias is preserved and edited."),
  embed: full("media", "contextual", "Website/media type with relevant attributes.", {contentEditing: false}),
  fieldset: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  figcaption: full("manipulation", "contextual", "Caption creation, placement, and editing.", {structuralEditing: true}),
  figure: full("manipulation", "menu", "Figure insertion, media wrapping, and caption controls.", {structuralEditing: true}),
  footer: partial("document", "none", "Retained in native popovers. Generic footers are unwrapped.", {intentionallyRestricted: true}),
  form: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  h1: full("manipulation", "menu", "Heading insertion and block conversion."),
  h2: full("manipulation", "menu", "Heading insertion and block conversion."),
  h3: full("manipulation", "menu", "Heading insertion and block conversion."),
  h4: full("manipulation", "menu", "Heading insertion and block conversion."),
  h5: full("manipulation", "menu", "Heading insertion and block conversion."),
  h6: full("manipulation", "menu", "Heading insertion and block conversion."),
  head: full("head", "none", "Dedicated metadata editor manages children and ordering.", {structuralEditing: true}),
  header: partial("document", "none", "Retained in native popovers. Generic headers are unwrapped.", {intentionallyRestricted: true}),
  hgroup: full("manipulation", "none", "Existing heading groups remain editable; incoming heading-group wrappers are stripped.", {structuralEditing: true, intentionallyRestricted: true}),
  hr: full("manipulation", "menu", "Thematic break insertion and selection.", {contentEditing: false}),
  html: full("document", "none", "Document attributes and serialization are supported.", {structuralEditing: true}),
  i: full("mark", "contextual", "Italic mark with semantic alias preservation."),
  iframe: partial("media", "menu", "Website controls cover safe attributes; SRCdoc remains blocked.", {contentEditing: false, intentionallyRestricted: true}),
  img: full("media", "contextual", "Image, responsive attributes, and image-map controls.", {contentEditing: false, structuralEditing: true}),
  input: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  ins: full("mark", "contextual", "Insertion mark with citation and timestamp."),
  kbd: full("mark", "contextual", "Dedicated keyboard-input mark."),
  label: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  legend: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  li: full("list", "contextual", "List structure, keyboard behavior, and item numbering."),
  link: partial("head", "contextual", "General head links are editable; stylesheet links are read-only.", {contentEditing: false, intentionallyRestricted: true}),
  main: partial("document", "none", "Retained in native popovers. Generic main wrappers are unwrapped.", {intentionallyRestricted: true}),
  map: full("media", "contextual", "Image-map creation, naming, and hotspot management.", {structuralEditing: true}),
  mark: full("mark", "contextual", "Semantic highlight distinct from background styling."),
  math: partial("math", "menu", "Inline formula typing and structure tools edit native MathML; unfamiliar subtrees remain intact.", {contentEditing: true, structuralEditing: true}),
  menu: full("list", "contextual", "List-type conversion and keyboard behavior.", {structuralEditing: true}),
  meta: full("head", "contextual", "Metadata presets and arbitrary safe attributes.", {contentEditing: false}),
  meter: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  nav: partial("document", "contextual", "Slide navigation and native popovers retain their wrappers. Generic navigation wrappers are unwrapped.", {intentionallyRestricted: true}),
  noscript: partial("policy", "contextual", "Head metadata is editable; body-context authoring is deliberately unsupported.", {intentionallyRestricted: true}),
  object: partial("media", "contextual", "Object data and attributes are editable; fallback structure is not managed.", {contentEditing: false}),
  ol: full("list", "menu", "List editing, numbering, start, reverse, and item overrides.", {structuralEditing: true}),
  optgroup: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  option: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  output: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  p: full("manipulation", "menu", "Default block insertion, splitting, conversion, and styling."),
  picture: partial("media", "menu", "Responsive image container is supported; source rows are not yet managed.", {contentEditing: false}),
  pre: none("manipulation", "Legacy PRE imports convert to paragraphs with whitespace and monospace styles."),
  progress: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  q: full("mark", "contextual", "Inline quotation mark with citation."),
  rp: full("mark", "contextual", "Ruby fallback creation, editing, and removal."),
  rt: full("mark", "contextual", "Ruby annotation creation, editing, and removal."),
  ruby: full("mark", "contextual", "Structured ruby runs, annotations, and fallbacks.", {structuralEditing: true}),
  s: full("mark", "contextual", "Dedicated strikethrough mark."),
  samp: full("mark", "contextual", "Advanced sample-output mark."),
  script: none("policy", "Existing scripts are preserved; creation and editing are blocked."),
  search: partial("document", "none", "Retained in native popovers. Generic search wrappers are unwrapped.", {intentionallyRestricted: true}),
  section: partial("document", "contextual", "Slides, board groups, board columns and native popovers retain their wrappers. Generic sections are unwrapped.", {intentionallyRestricted: true}),
  select: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  selectedcontent: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  slot: partial("policy", "none", "Attributes and fallback are preserved; component slot contracts are unsupported.", {intentionallyRestricted: true}),
  small: full("mark", "contextual", "Dedicated side-comment mark."),
  source: partial("media", "contextual", "Timed-media sources are managed; picture source rows remain unsupported.", {contentEditing: false, structuralEditing: true}),
  span: full("mark", "contextual", "Generic inline wrapper and style carrier."),
  strong: full("mark", "contextual", "Semantic bold alias is preserved and edited."),
  style: none("policy", "Existing styles are preserved; arbitrary CSS editing is blocked."),
  sub: full("mark", "contextual", "Dedicated subscript mark."),
  summary: full("list", "contextual", "Disclosure summary creation and specialized keyboard behavior."),
  sup: full("mark", "contextual", "Dedicated superscript mark."),
  svg: full("graphic", "menu", "Graphic insertion, shapes, layers, arrangement, and viewport.", {structuralEditing: true}),
  table: full("table", "menu", "Table insertion, selection, layout, and styling.", {structuralEditing: true}),
  tbody: full("table", "contextual", "Body row groups, including repeated groups, are preserved and editable.", {structuralEditing: true}),
  td: full("table", "contextual", "Data cell editing and spanning.", {structuralEditing: true}),
  template: partial("policy", "contextual", "Head templates and attributes are preserved; body template contents are deliberately unsupported.", {contentEditing: false, intentionallyRestricted: true}),
  textarea: none("policy", "Form authoring is unsupported; transfers preserve content as text."),
  tfoot: full("table", "contextual", "Optional footer row group with editable rows and cells.", {structuralEditing: true}),
  th: full("table", "contextual", "Header cells retain their native row-group placement and accessibility attributes.", {structuralEditing: true}),
  thead: full("table", "contextual", "Optional header row group with editable rows and cells.", {structuralEditing: true}),
  time: full("mark", "contextual", "Time mark with machine-readable datetime."),
  title: full("head", "contextual", "Dedicated document-title and head editing."),
  tr: full("table", "contextual", "Row insertion, deletion, navigation, and selection.", {structuralEditing: true}),
  track: full("media", "contextual", "Timed-text insertion, ordering, state, and attributes.", {contentEditing: false, structuralEditing: true}),
  u: full("mark", "contextual", "Dedicated underline mark."),
  ul: full("list", "menu", "List creation, styles, nesting, and keyboard editing.", {structuralEditing: true}),
  var: full("mark", "contextual", "Advanced variable mark."),
  video: full("media", "menu", "Player, sources, tracks, fallback, and attributes.", {structuralEditing: true}),
  wbr: full("platform", "contextual", "Dedicated word-break insertion.", {contentEditing: false}),
  "autonomous-custom-elements": partial("packages", "package", "Preserved and atomic; internal editing depends on the package contract.", {contentEditing: false, intentionallyRestricted: true}),
} satisfies Record<HTMLLivingStandardElementName, HTMLElementCapability>

export function htmlElementSupportCounts() {
  const counts: Record<HTMLElementSupport, number> = {full: 0, partial: 0, none: 0}
  Object.values(htmlElementCapabilities).forEach(entry => counts[entry.support]++)
  return counts
}
