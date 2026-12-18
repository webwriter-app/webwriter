import type {IImportMap} from "@jspm/import-map"
import {DOMEditor as CoreDOMEditor} from "../domeditor-core"
import {DependencyFeature} from "../features/dependencies"
import {StateFeature} from "../features/state"
import {TemplateFeature} from "../features/template"
import {DistributionFeature} from "../features/distribution"
import {InsertionFeature} from "../features/insertion"
import {PlaceholderFeature} from "../features/placeholder"
import {CommentFeature} from "../features/comment"
import {AttributionFeature} from "../features/attribution"
import type {ProofreadingFeature} from "../features/proofreading"
import type {CollaborationFeature} from "../features/collaboration"
import {delegatedDatasetRef} from "../ai-dataset"
import {HeadlessAssistantTurn} from "./assistant-session"
import {resourceReviewEvidence} from "../ai-resource-blocks"
import {AI_HTML_CHARACTERS, estimateAITextTokens} from "../ai-context"
import {aiPage, similarAINames, validateAIChangeOperations, type AIChangeOperation} from "../ai-tools"
import {aiWidgetMarkupFragments, aiWidgetMarkupProblems} from "../ai-widget-checks"
import {readAIAuthoringReference} from "../ai-authoring-reference"
import {aiValidationDiagnostic} from "../ai-document-validation"
import {
  readmeAuthorNotes,
  shareAttributes,
  widgetReferenceExamples,
  widgetReferenceFromManifest,
  widgetReferenceFromReadme,
  type AIWidgetElementReference,
} from "../ai-widget-reference"
import {boardClass, canvasClass, slidesClass, type DocumentLayoutMode} from "../document-layout"
import {documentLayoutWithPackages, initializePackageLayout, legacyLayoutFor, migrateLegacyLayout} from "../legacy-layout-migration"
import {
  mediaSearchAttribution,
  mediaSearchKinds,
  mediaSearchLicenses,
  searchMedia,
  type MediaSearchKind,
  type MediaSearchLicense,
} from "../media-search"
import {loadDocumentPackages, resolvePackageDependencies, runtimeDocumentBaseURL} from "../package-dependencies"
import {
  packageDisplayText,
  WebWriterPackageRegistry,
  type PackageDocumentationReadOptions,
  type PackageDocumentationResult,
  customElementsManifestPath,
  type WebWriterPackage,
} from "../packages"
import {appendSerializedAssets, removeSerializedReaderAssets, restoreOriginalResourceURLs} from "../serialization"
import {getInertDocument} from "../utility"

export type HeadlessOpenOptions = {
  html?: string
  title?: string
  language?: string
  layout?: DocumentLayoutMode
  allowPackageInstall?: boolean
  allowMediaSearch?: boolean
  packages?: WebWriterPackage[]
  catalog?: WebWriterPackage[]
  registry?: WebWriterPackageRegistry
  resolveDependencies?: typeof resolvePackageDependencies
  searchMediaFn?: typeof searchMedia
}

export type HeadlessSerializedDocument = {
  html: string
  title: string
  layout: DocumentLayoutMode
  packages: {name: string, version: string}[]
}

const layoutClasses: Record<Exclude<DocumentLayoutMode, "document">, string> = {
  board: boardClass,
  canvas: canvasClass,
  slides: slidesClass,
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value)

const compactEditingConfig = (config: Record<string, unknown> | undefined) => Object.fromEntries(
  Object.entries(config ?? {}).filter(([, value]) => !(value && typeof value === "object" && !Array.isArray(value) && "_" in value)),
)

const tokenizeAssetThreshold = 256
const tokenAttributes = ["src", "srcset", "poster", "href", "data"] as const

/** Headless WebWriter document editing session backed by CoreDOMEditor + StateFeature. */
export class HeadlessDocumentSession {
  readonly editor: CoreDOMEditor
  readonly registry: WebWriterPackageRegistry
  private readonly resolveDependenciesFn: typeof resolvePackageDependencies
  private readonly searchMediaFn: typeof searchMedia
  private readonly allowPackageInstall: boolean
  private readonly allowMediaSearch: boolean
  private readonly assets = new Map<string, string>()
  private readonly documentedPackages = new Set<string>()
  private catalog: WebWriterPackage[]
  private catalogLoaded = false
  private assetSeq = 0
  private editSeq = 0
  private disposed = false
  private assistant?: HeadlessAssistantTurn

  private constructor(
    editor: CoreDOMEditor,
    options: {
      registry: WebWriterPackageRegistry
      resolveDependenciesFn: typeof resolvePackageDependencies
      searchMediaFn: typeof searchMedia
      allowPackageInstall: boolean
      allowMediaSearch: boolean
      catalog: WebWriterPackage[]
      catalogLoaded: boolean
      assets: Map<string, string>
      assetSeq: number
      documentedPackages: Set<string>
    },
  ) {
    this.editor = editor
    this.registry = options.registry
    this.resolveDependenciesFn = options.resolveDependenciesFn
    this.searchMediaFn = options.searchMediaFn
    this.allowPackageInstall = options.allowPackageInstall
    this.allowMediaSearch = options.allowMediaSearch
    this.catalog = options.catalog
    this.catalogLoaded = options.catalogLoaded
    this.assets = options.assets
    this.assetSeq = options.assetSeq
    this.documentedPackages = options.documentedPackages
  }

  /** Opens a blank or existing WebWriter document in the current DOM realm. */
  static async open(options: HeadlessOpenOptions = {}): Promise<HeadlessDocumentSession> {
    const registry = options.registry ?? new WebWriterPackageRegistry()
    const resolveDependenciesFn = options.resolveDependencies ?? resolvePackageDependencies
    const searchMediaFn = options.searchMediaFn ?? searchMedia
    const assets = new Map<string, string>()
    let assetSeq = 0
    const nextAssetToken = (dataUrl: string) => {
      for(const [token, existing] of assets) {
        if(existing === dataUrl) return token
      }
      const token = `ww-asset:img-${++assetSeq}`
      assets.set(token, dataUrl)
      return token
    }

    document.head.replaceChildren()
    document.body.replaceChildren()
    for(const attr of Array.from(document.body.attributes)) document.body.removeAttribute(attr.name)
    for(const attr of Array.from(document.documentElement.attributes)) document.documentElement.removeAttribute(attr.name)

    const fallbackLanguage = (options.language ?? "de").trim() || "de"
    let loadedPackages: WebWriterPackage[] = options.packages ? [...options.packages] : []
    const documentedPackages = new Set<string>()

    if(options.html && options.html.trim()) {
      const parsed = new DOMParser().parseFromString(options.html, "text/html")
      restoreOriginalResourceURLs(parsed)
      removeSerializedReaderAssets(parsed)

      for(const element of [parsed.body, ...Array.from(parsed.body.querySelectorAll("*"))]) {
        for(const attrName of tokenAttributes) {
          const val = element.getAttribute(attrName)
          if(!val) continue
          if(attrName === "srcset") {
            const rewritten = val.replace(/data:[^\s,]+/g, match => (
              match.length > tokenizeAssetThreshold ? nextAssetToken(match) : match
            ))
            if(rewritten !== val) element.setAttribute(attrName, rewritten)
          }
          else if(val.startsWith("data:") && val.length > tokenizeAssetThreshold) {
            element.setAttribute(attrName, nextAssetToken(val))
          }
        }
      }

      for(const attr of Array.from(parsed.documentElement.attributes)) {
        document.documentElement.setAttributeNS(attr.namespaceURI, attr.name, attr.value)
      }
      if(!document.documentElement.lang) document.documentElement.lang = fallbackLanguage

      for(const child of Array.from(parsed.head.childNodes)) {
        if(child instanceof Element) {
          if(child.localName === "script") continue
          document.head.append(document.importNode(child, true))
        }
      }
      for(const attr of Array.from(parsed.body.attributes)) {
        document.body.setAttributeNS(attr.namespaceURI, attr.name, attr.value)
      }
      for(const child of Array.from(parsed.body.childNodes)) {
        document.body.append(document.importNode(child, true))
      }

      if(!loadedPackages.length) {
        try {
          loadedPackages = await loadDocumentPackages(parsed, registry, [], {forEditing: true})
        }
        catch {
          // Allow editing body content even when offline or a widget CDN package is unreachable.
          loadedPackages = []
        }
      }
      migrateLegacyLayout(document, loadedPackages)
    }
    else {
      document.documentElement.lang = fallbackLanguage
      const charset = document.createElement("meta")
      charset.setAttribute("charset", "utf-8")
      document.head.append(charset)
      const requested = options.layout ?? "document"
      const installedNames = new Set(loadedPackages.map(pkg => pkg.name))
      const providers = options.allowPackageInstall === false ? loadedPackages
        : [...loadedPackages, ...(options.catalog ?? []).filter(pkg => !installedNames.has(pkg.name))]
      const layout = legacyLayoutFor(requested, providers)
      const starter = layout?.member.kind === "snippet" ? await registry.fetchSnippet(layout.member, fallbackLanguage).catch(() => undefined) : undefined
      if(layout && initializePackageLayout(document, layout, starter)) {
        if(!installedNames.has(layout.pkg.name)) loadedPackages.push(layout.pkg)
      }
      else {
        document.body.append(document.createElement("p"))
        if(requested !== "document") document.body.classList.add(layoutClasses[requested])
      }
    }

    const noopProofreading = {
      setAccessibilityReviewEnabled() {},
      enable() {},
      disable() {},
    } as unknown as ProofreadingFeature
    const noopCollaboration = {
      enable() {},
      disable() {},
    } as unknown as CollaborationFeature

    const editor = new CoreDOMEditor(
      {appendSerializedAssets},
      core => ({
        dependency: new DependencyFeature(core),
        state: new StateFeature(core),
        template: new TemplateFeature(core),
        distribution: new DistributionFeature(core),
        insertion: new InsertionFeature(core),
        placeholder: new PlaceholderFeature(core),
        comment: new CommentFeature(core),
        attribution: new AttributionFeature(core),
        proofreading: noopProofreading,
        collaboration: noopCollaboration,
      }),
    )

    if(options.title?.trim() && !editor.features.head.title) {
      editor.features.head.writeTitle(options.title.trim())
    }

    if(loadedPackages.length) {
      let importMap: IImportMap | null = null
      try {
        const plan = await resolveDependenciesFn(loadedPackages, runtimeDocumentBaseURL())
        importMap = plan.map
      }
      catch {
        importMap = null
      }
      editor.features.dependency.setHeadlessPackages(loadedPackages, importMap)
      for(const pkg of loadedPackages) documentedPackages.add(thisPackageKey(pkg))
    }

    return new HeadlessDocumentSession(editor, {
      registry,
      resolveDependenciesFn,
      searchMediaFn,
      allowPackageInstall: options.allowPackageInstall !== false,
      allowMediaSearch: options.allowMediaSearch !== false,
      catalog: options.catalog ? [...options.catalog] : [],
      catalogLoaded: Boolean(options.catalog),
      assets,
      assetSeq,
      documentedPackages,
    })
  }

  private assertActive() {
    if(this.disposed) throw new Error("This headless document session has been closed")
  }

  private get installedPackages(): readonly WebWriterPackage[] {
    return this.editor.features.dependency.installedPackages
  }

  private get documentLanguage(): string {
    return document.documentElement.lang || "de"
  }

  private async ensureCatalog() {
    if(this.catalogLoaded) return this.catalog
    try {
      this.catalog = await this.registry.search()
      this.catalogLoaded = true
    }
    catch {
      // Keep an empty catalog when offline; explicitly named packages still resolve via getPackage.
      this.catalogLoaded = true
    }
    return this.catalog
  }

  private installableCatalogPackages(): WebWriterPackage[] {
    if(!this.allowPackageInstall) return []
    const installed = new Set(this.installedPackages.map(pkg => pkg.name))
    const seen = new Set<string>()
    const out: WebWriterPackage[] = []
    for(const pkg of this.catalog) {
      if(!installed.has(pkg.name) && !seen.has(pkg.name)) {
        seen.add(pkg.name)
        out.push(pkg)
      }
    }
    return out
  }

  private isWidgetRegistered(tagName: string | undefined): boolean {
    return Boolean(tagName && customElements.get(tagName))
  }

  private widgetOverview() {
    return this.installedPackages.flatMap(pkg => {
      const members = pkg.members
        .filter(member => member.insertable && (member.kind === "snippet" || this.isWidgetRegistered(member.tagName)))
        .map(member => ({
          id: member.id,
          label: member.label,
          kind: member.kind,
          ...(member.tagName ? {tagName: member.tagName} : {}),
          ...(member.description && member.description !== pkg.description ? {description: member.description} : {}),
        }))
      return members.length ? [{packageName: pkg.name, version: pkg.version, description: pkg.description, members}] : []
    })
  }

  private widgetCatalogOverview() {
    return this.installableCatalogPackages().map(pkg => {
      const members = pkg.members.filter(member => member.insertable).map(member => member.label)
      return {
        packageName: pkg.name,
        version: pkg.version,
        description: pkg.description,
        members: members.slice(0, 12),
        ...(members.length > 12 ? {moreMembers: members.length - 12} : {}),
      }
    })
  }

  private similarWidgets(name: string): string {
    const widgets = [...this.installedPackages, ...this.installableCatalogPackages()].flatMap(pkg => pkg.members
      .flatMap(member => member.kind === "widget" && member.insertable && member.tagName ? [{pkg, member, tagName: member.tagName}] : []))
    const similar = similarAINames(name, widgets, ({tagName, member}) => `${tagName} ${member.label}`)
    return similar.length
      ? `Similar widgets: ${similar.map(({pkg, member, tagName}) => `<${tagName}> (${member.label}, ${pkg.name}@${pkg.version})`).join(", ")}. `
      : ""
  }

  private readonly withWidgetHint = (error: unknown): never => {
    const tag = error instanceof Error
      ? /^Widget <?([a-z][\w.]*-[\w.-]*)>? is unavailable or undocumented/.exec(error.message)?.[1]
      : undefined
    if(!tag) throw error
    const owner = (packages: readonly WebWriterPackage[]) => packages.find(pkg => pkg.members.some(member => member.tagName === tag))
    const installed = owner(this.installedPackages)
    const catalog = installed ? undefined : owner(this.installableCatalogPackages())
    const hint = installed
      ? `It belongs to the installed package ${installed.name}@${installed.version}: read its reference with read_widget_reference, then write the documented markup.`
      : catalog
        ? `It belongs to the catalog package ${catalog.name}@${catalog.version}: read its reference and install it with install_widget_packages, then write the documented markup.`
        : `No installed or catalog package defines <${tag}>. ${this.similarWidgets(tag)}Use one of those after reading its reference, or write the content with native HTML and say so in the change summary.`
    throw new Error(`Widget <${tag}> is unavailable or undocumented in this turn. ${hint}`)
  }

  private async resolvePackageInput(packageName: string, version?: string): Promise<WebWriterPackage | null> {
    const installed = this.installedPackages.find(pkg => pkg.name === packageName && (!version || pkg.version === version))
    if(installed) return installed
    await this.ensureCatalog()
    const inCatalog = this.catalog.find(pkg => pkg.name === packageName && (!version || pkg.version === version))
    if(inCatalog) {
      return version && inCatalog.members.length ? inCatalog : this.registry.getPackage(inCatalog)
    }
    if(version) {
      return this.registry.getPackage({name: packageName, version}).catch(() => null)
    }
    return this.registry.getLatestPackage(packageName).catch(() => null)
  }

  private readEditorCapabilities(args: Record<string, unknown>) {
    const topic = typeof args.topic === "string" ? args.topic : "overview"
    if(topic === "schema") return readAIAuthoringReference(args)
    const query = args.query
    if(topic !== "overview" && topic !== "elements" && topic !== "styles") {
      throw new TypeError("Unknown capability topic")
    }
    if(query !== undefined && (typeof query !== "string" || query.length > 200)) {
      throw new TypeError("Provide a short capability query")
    }
    const capabilities = this.editor.features.state.actions.readAIEditorCapabilities({
      type: "readAIEditorCapabilities",
      topic,
    }) as Record<string, unknown>

    if(topic === "elements" || topic === "styles") {
      const {offset, limit} = aiPage({limit: topic === "elements" ? 8 : 2, ...args})
      const search = String(query ?? "").trim().toLowerCase()
      const {elements, categories, ...intro} = capabilities
      const entries: [string, unknown][] = topic === "elements" && isRecord(elements)
        ? Object.entries(elements)
        : Array.isArray(categories) ? categories.map((category, index) => [String(index), category]) : []
      const matching = entries.flatMap(([tag, value]): [string, unknown][] => {
        if(!search) return [[tag, value]]
        if(topic === "elements") return tag.toLowerCase().includes(search) ? [[tag, value]] : []
        if(!isRecord(value)) return []
        if(String(value.id).includes(search) || String(value.label).toLowerCase().includes(search)) return [[tag, value]]
        const matches = (entry: unknown) => isRecord(entry) && String(entry.name).includes(search)
        const basic = Array.isArray(value.basic) ? value.basic.filter(matches) : []
        const advanced = Array.isArray(value.advanced) ? value.advanced.filter(matches) : []
        return basic.length || advanced.length ? [[tag, {...value, basic, advanced}]] : []
      })
      const makePage = (count: number) => {
        const page = matching.slice(offset, offset + count)
        return {
          ...intro,
          ...(topic === "elements" ? {elements: Object.fromEntries(page)} : {categories: page.map(([, value]) => value)}),
          total: matching.length,
          ...(offset + count < matching.length ? {nextOffset: offset + count} : {}),
        }
      }
      for(let count = Math.min(limit, Math.max(0, matching.length - offset)); count > 0; count--) {
        const page = makePage(count)
        if(estimateAITextTokens(JSON.stringify(JSON.stringify(page))) <= 3_600) return page
      }
      if(offset < matching.length) {
        return {
          ...intro,
          status: "unavailable",
          message: "This capability entry is too large to include. Continue at the next offset or use the overview.",
          nextOffset: offset + 1,
        }
      }
      return makePage(0)
    }

    const catalog = this.widgetCatalogOverview()
    const overview = {
      ...capabilities,
      widgets: this.widgetOverview().slice(0, 8).map(pkg => ({...pkg, members: pkg.members.slice(0, 8)})),
      ...(catalog.length ? {
        widgetCatalog: {
          note: "Sample of uninstalled packages. Search the full catalog by exact name with list_widgets.",
          total: catalog.length,
          packages: catalog.slice(0, 4),
        },
      } : {}),
    }
    if(estimateAITextTokens(JSON.stringify(JSON.stringify(overview))) <= 3_600) return overview
    return {...capabilities, widgets: "Use list_widgets to find installed and available widgets by name."}
  }

  private async listWidgets(args: Record<string, unknown>) {
    await this.ensureCatalog()
    const {offset, limit} = aiPage({limit: 10, ...args})
    if(args.query !== undefined && (typeof args.query !== "string" || args.query.length > 200)) {
      throw new TypeError("Provide a short widget search query")
    }
    const words = String(args.query ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 1)
    const score = (text: string) => words.filter(word => text.includes(word) || word.length > 5 && text.includes(word.slice(0, 5))).length
    const packages = new Map([...this.catalog, ...this.installedPackages].map(pkg => [`${pkg.name}@${pkg.version}`, pkg]))
    const query = String(args.query ?? "").trim().toLowerCase()
    const exactPackages = [...packages.values()].filter(pkg => pkg.name.toLowerCase() === query)
    const members = (exactPackages.length ? exactPackages : [...packages.values()]).flatMap(pkg => {
      const installed = this.installedPackages.some(item => item.name === pkg.name && item.version === pkg.version)
      return pkg.members.map(member => {
        const registered = member.kind === "snippet" || this.isWidgetRegistered(member.tagName)
        const available = installed && member.insertable && registered
        return {
          id: member.id,
          packageName: pkg.name,
          version: pkg.version,
          label: member.label,
          description: member.description ?? pkg.description,
          tagName: member.tagName,
          kind: member.kind,
          installed,
          insertable: member.insertable,
          registered,
          available,
          unavailableReason: available
            ? null
            : !installed
              ? this.allowPackageInstall
                ? "Not installed: read its reference, then install it with install_widget_packages"
                : "Package is not enabled in this document"
              : !member.insertable
                ? "Package marks this member uninsertable"
                : "Widget has not registered in the editor",
          editingConfig: compactEditingConfig(member.editingConfig),
          documentation: "Read read_widget_reference (or the README) before configuring the widget",
        }
      })
    }).map(member => {
      const pkg = packages.get(`${member.packageName}@${member.version}`)!
      const packageMember = pkg.members.find(item => item.id === member.id)
      const english = [
        packageDisplayText(pkg, "label", "en", packageMember),
        packageDisplayText(pkg, "description", "en", packageMember),
        packageDisplayText(pkg, "description", "en"),
        ...(pkg.keywords ?? []).filter(keyword => !/^(?:widget-|isced)/.test(keyword)),
      ]
      return {
        member,
        score: score([member.packageName, member.label, member.description, member.tagName, ...english].filter(Boolean).join(" ").toLowerCase()),
      }
    })
      .filter(({score: s}) => !words.length || s > 0)
      .sort((left, right) => Number(right.member.available) - Number(left.member.available) || right.score - left.score)
      .map(({member}) => member)

    return {
      members: members.slice(offset, offset + limit),
      total: members.length,
      ...(offset + limit < members.length ? {nextOffset: offset + limit} : {}),
      scope: "Installed and catalog packages",
      catalogLoading: false,
    }
  }

  private async readWidgetReference(args: Record<string, unknown>) {
    const rawName = typeof args.packageName === "string"
      ? args.packageName
      : typeof args.package === "string" ? args.package : ""
    const rawVersion = typeof args.version === "string" ? args.version : undefined
    if(!rawName) throw new TypeError("Specify packageName from list_widgets")
    for(const filter of [args.tagName, args.snippet]) {
      if(filter !== undefined && (typeof filter !== "string" || filter.length > 200)) {
        throw new TypeError("Use an exact widget tag or snippet label from the package reference")
      }
    }

    const pkg = await this.resolvePackageInput(rawName, rawVersion)
    if(!pkg) {
      await this.ensureCatalog()
      const similar = similarAINames(rawName, [...this.installedPackages, ...this.installableCatalogPackages()], item => item.name)
      return {
        status: "unavailable",
        message: `No installed or catalog package is named ${JSON.stringify(rawName.slice(0, 100))}.${similar.length ? ` Similar packages: ${similar.map(item => `${item.name}@${item.version}`).join(", ")}.` : ""} Use a package from list_widgets, or write native HTML.`,
      }
    }
    const installed = this.installedPackages.some(item => item.name === pkg.name && item.version === pkg.version)
    let manifestElements: AIWidgetElementReference[] = []
    const tags = pkg.members.flatMap(member => member.kind === "widget" && member.tagName ? [member.tagName] : [])
    try {
      const manifest = await this.registry.readCustomElementsManifest(pkg)
      manifestElements = widgetReferenceFromManifest(manifest, tags)
    }
    catch {
      // Fall back to README parsing when the manifest is missing.
    }

    let markdown = ""
    let readmeStatus = "available"
    let page: Pick<PackageDocumentationReadOptions, "startLine" | "lineCount" | "lineOffset"> | undefined = {startLine: 1, lineCount: 200}
    for(let step = 0; page && step < 2000; step++) {
      const result: PackageDocumentationResult = await this.registry.readPackageReadme(pkg, page)
      if(result.status !== "available") {
        readmeStatus = result.reason
        break
      }
      markdown += result.markdown
      page = result.next
    }

    const snippets: {label: string, html: string}[] = []
    for(const member of pkg.members.filter(member => member.kind === "snippet")) {
      try {
        snippets.push({label: member.label, html: await this.registry.fetchSnippet(member, this.documentLanguage)})
      }
      catch {
        // Skip broken snippet fetches.
      }
    }

    const notes = readmeAuthorNotes(markdown)
    const inert = getInertDocument()
    const topLevel = new Set(snippets.flatMap(snippet => {
      const template = inert.createElement("template")
      template.innerHTML = snippet.html
      return Array.from(template.content.children, element => element.localName)
    }))
    const {elements: referenced, sharedAttributes} = shareAttributes(
      manifestElements.length ? manifestElements : widgetReferenceFromReadme(markdown),
    )
    const elements = referenced.map(element => {
      const member = pkg.members.find(candidate => candidate.tagName === element.tag)
      return {...element, insertedAlone: Boolean(member?.insertable) || topLevel.has(element.tag)}
    })
    const examples = widgetReferenceExamples(snippets, inert, tags)
    if(elements.length || examples.length || readmeStatus === "not-found") {
      this.documentedPackages.add(thisPackageKey(pkg))
    }

    const information = {
      status: elements.length || examples.length ? "available" : "unavailable",
      packageName: pkg.name,
      version: pkg.version,
      description: pkg.description,
      installed,
      ...(installed ? {} : {
        install: "Not installed yet, but available: call install_widget_packages with this package, then propose changes that use it.",
      }),
      guidance: [
        examples.length ? "Examples are valid markup in the document language. Copy their structure and replace the content." : "",
        `Elements with insertedAlone false are parts that only appear inside their parent widget${examples.length ? ", as the examples show" : ""}.`,
        "Use only documented attributes, slots, signals, and data block schemas.",
      ].filter(Boolean).join(" "),
      ...(readmeStatus === "available" ? {} : {readme: readmeStatus}),
    }

    const wanted = (value: unknown) => typeof value === "string" ? value.trim().replace(/^<|>$/g, "").toLowerCase() : ""
    const findTag = (value: unknown) => {
      const name = wanted(value)
      if(!name) return undefined
      const partial = elements.filter(element => element.tag.endsWith(`-${name}`))
      return (elements.find(element => element.tag === name) ?? (partial.length === 1 ? partial[0] : undefined))?.tag
    }
    const findLabel = (value: unknown) => {
      const name = wanted(value)
      if(!name) return undefined
      const labels = [...new Set(examples.map(example => example.snippet))]
      const partial = labels.filter(label => label.toLowerCase().includes(name) || name.includes(label.toLowerCase()))
      return labels.find(label => label.toLowerCase() === name) ?? (partial.length === 1 ? partial[0] : undefined)
    }

    const tagName = findTag(args.tagName) ?? findTag(args.snippet)
    const snippet = findLabel(args.snippet) ?? findLabel(args.tagName)
    const unmatched = [args.tagName, args.snippet].some(value => typeof value === "string" && value.trim()) && !tagName && !snippet
    const selectedElements = tagName ? elements.filter(element => element.tag === tagName) : elements
    const ofTag = (example: typeof examples[number]) => !tagName || example.html.includes(`<${tagName}>`) || example.html.includes(`<${tagName} `)
    const labelled = examples.filter(example => !snippet || example.snippet === snippet)
    const selectedExamples = labelled.some(ofTag) ? labelled.filter(ofTag) : snippet ? labelled : []
    const shared = tagName
      ? sharedAttributes.filter(attribute => selectedElements.some(element => element.sharedAttributes?.includes(attribute.name)))
      : sharedAttributes
    const reference = {
      ...information,
      ...(notes ? {notes} : {}),
      elements: selectedElements,
      ...(shared.length ? {sharedAttributes: shared} : {}),
      examples: selectedExamples,
    }
    const fits = (value: unknown) => estimateAITextTokens(JSON.stringify(JSON.stringify(value))) <= 3_600
    const missing = unmatched || (tagName && !selectedElements.length && !selectedExamples.length) || (snippet && !selectedExamples.length)
    if(!missing && fits(reference)) return reference

    const requested = [args.tagName, args.snippet]
      .filter(value => typeof value === "string" && value.trim())
      .map(value => JSON.stringify(String(value).trim().slice(0, 60)))
    const index = {
      ...information,
      ...(missing ? {notFound: `This package has no tag or example named ${requested.join(" or ")}; the package itself can be used.`} : {}),
      tags: elements.slice(0, 40).map(({tag, insertedAlone}) => ({tag, insertedAlone})),
      snippets: [...new Set(examples.map(example => example.snippet))].slice(0, 30),
      next: missing
        ? "Choose from the tags or snippets listed here and read one of them."
        : "This is a compact reference. Read a particular tagName or snippet label for its details.",
    }
    const matchingElements: typeof selectedElements = []
    const matchingExamples: typeof selectedExamples = []
    const bounded = {
      ...index,
      ...(notes && fits({...index, notes}) ? {notes} : {}),
      elements: matchingElements,
      examples: matchingExamples,
    }
    for(const example of selectedExamples) {
      if(fits({...bounded, examples: [...matchingExamples, example]})) matchingExamples.push(example)
      if(!snippet && !tagName && matchingExamples.length === 2) break
    }
    for(const element of selectedElements) {
      if(!fits({...bounded, elements: [...matchingElements, element]})) break
      matchingElements.push(element)
    }
    return bounded
  }

  private async readWidgetDocumentation(args: Record<string, unknown>) {
    const rawName = typeof args.packageName === "string"
      ? args.packageName
      : typeof args.package === "string" ? args.package : ""
    const rawVersion = typeof args.version === "string" ? args.version : undefined
    if(!rawName) throw new TypeError("Choose a packageName from list_widgets")
    const pkg = await this.resolvePackageInput(rawName, rawVersion)
    if(!pkg) {
      return {status: "unavailable", message: "This package/version could not be found in the catalog; read list_widgets."}
    }
    for(const field of ["startLine", "lineCount", "lineOffset"] as const) {
      const value = args[field]
      const minimum = field === "lineOffset" ? 0 : 1
      if(value !== undefined && (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum || field === "lineCount" && value > 200)) {
        throw new TypeError(`Invalid documentation ${field}`)
      }
    }
    const readOptions: PackageDocumentationReadOptions = {
      startLine: args.startLine as number | undefined,
      lineCount: args.lineCount as number | undefined,
      lineOffset: args.lineOffset as number | undefined,
      maxCharacters: 3_200,
    }
    const result = await this.registry.readPackageReadme(pkg, readOptions)
    if(result.status === "available" || result.reason === "not-found") {
      this.documentedPackages.add(thisPackageKey(pkg))
    }
    return {
      ...result,
      ...(result.status === "available" && result.next ? {
        nextArgs: {packageName: pkg.name, version: pkg.version, ...result.next},
      } : {}),
      ...(result.status === "available" && result.startLine === 1 && !readOptions.lineOffset
        || result.status === "unavailable" && result.reason === "not-found" ? {
        members: pkg.members.filter(member => member.insertable).slice(0, 10)
          .map(({id, tagName, editingConfig}) => ({id, tagName, editingConfig: compactEditingConfig(editingConfig)})),
        guidance: "Use only APIs described by the widget reference or editing metadata.",
      } : {}),
    }
  }

  private async installWidgetPackages(args: Record<string, unknown>, signal?: AbortSignal) {
    if(!this.allowPackageInstall) {
      return {status: "unavailable", message: "Installing widget packages is disabled in this session."}
    }
    const requested = args.packages
    if(!Array.isArray(requested) || !requested.length || requested.length > 3) {
      throw new TypeError("Request one to three catalog packages")
    }
    const wanted: WebWriterPackage[] = []
    for(const item of requested as unknown[]) {
      const packageName = typeof item === "string"
        ? item
        : isRecord(item) && typeof item.packageName === "string"
          ? item.packageName
          : isRecord(item) && typeof item.name === "string" ? item.name : ""
      const version = isRecord(item) && typeof item.version === "string" ? item.version : undefined
      if(!packageName) throw new TypeError("Name each package with packageName and optionally its version")
      if(this.installedPackages.some(pkg => pkg.name === packageName)) continue
      const resolved = await this.resolvePackageInput(packageName, version)
      if(!resolved) {
        return {status: "unavailable", message: `${packageName} is not an installable WebWriter package.`}
      }
      if(!wanted.some(pkg => pkg.name === resolved.name)) wanted.push(resolved)
    }
    if(!wanted.length) {
      return {status: "already-installed", message: "These packages are already installed; their widgets are ready to use."}
    }
    const names = new Set(wanted.map(pkg => pkg.name))
    const merged = [...this.installedPackages.filter(pkg => !names.has(pkg.name)), ...wanted]
    let importMap: IImportMap | null = null
    try {
      const plan = await this.resolveDependenciesFn(merged, runtimeDocumentBaseURL())
      importMap = plan.map
    }
    catch {
      importMap = null
    }
    signal?.throwIfAborted()
    this.assertActive()
    this.editor.features.dependency.setHeadlessPackages(merged, importMap)
    for(const pkg of wanted) this.documentedPackages.add(thisPackageKey(pkg))
    const overview = wanted.map(pkg => ({
      packageName: pkg.name,
      version: pkg.version,
      description: pkg.description,
      members: pkg.members.filter(member => member.insertable).map(member => ({
        id: member.id,
        label: member.label,
        kind: member.kind,
        ...(member.tagName ? {tagName: member.tagName} : {}),
      })),
    }))
    return {
      status: "installed",
      packages: overview,
      message: "Packages installed. Read the document again before proposing changes if target IDs are needed.",
    }
  }

  private async searchMediaTool(args: Record<string, unknown>) {
    if(!this.allowMediaSearch) {
      return {status: "unavailable", message: "Media search is disabled in this session."}
    }
    const query = args.query
    const kind = args.kind ?? args.media_type ?? args.mediaType ?? "image"
    const page = args.page ?? 1
    const license = args.license ?? "any"
    if(typeof query !== "string" || !mediaSearchKinds.includes(kind as MediaSearchKind)) {
      throw new TypeError("Give a query and a kind: image, audio or video")
    }
    if(!mediaSearchLicenses.includes(license as MediaSearchLicense)) {
      throw new TypeError("license must be any, modify or public-domain")
    }
    try {
      const found = await this.searchMediaFn({
        query,
        kind: kind as MediaSearchKind,
        page: Number(page),
        license: license as MediaSearchLicense,
      })
      return {
        status: "ok",
        page: found.page,
        hasNext: found.hasNext,
        ...(found.total !== undefined ? {total: found.total} : {}),
        results: found.results.slice(0, 10).map(result => ({
          url: result.url,
          title: result.title,
          kind: result.kind,
          ...(result.width && result.height ? {size: `${result.width}×${result.height}`} : {}),
          ...(result.duration !== undefined ? {seconds: Math.round(result.duration)} : {}),
          license: result.license,
          source: result.sourceUrl,
          credit: mediaSearchAttribution(result),
        })),
      }
    }
    catch(error) {
      return {status: "unavailable", message: error instanceof Error ? error.message : String(error)}
    }
  }

  private async proposalWidgetProblems(operations: AIChangeOperation[]): Promise<string[]> {
    const configuredWidgets = operations.some(operation => operation.type === "set_attributes")
      ? this.editor.features.state.actions.readAIWidgetAttributeEdits({type: "readAIWidgetAttributeEdits", operations}).widgets
      : []
    const fragments = aiWidgetMarkupFragments(operations, configuredWidgets)
    const used = new Set(
      fragments.flatMap(fragment => Array.from(fragment.querySelectorAll("*"), element => element.localName)).filter(name => name.includes("-")),
    )
    const elements = new Map<string, AIWidgetElementReference>()
    const packageTags = new Set<string>()
    for(const pkg of this.installedPackages) {
      const tags = pkg.members.flatMap(member => member.kind === "widget" && member.tagName ? [member.tagName] : [])
      if(!tags.some(tag => used.has(tag))) continue
      let manifest: unknown
      try {
        manifest = await this.registry.readCustomElementsManifest(pkg)
      }
      catch(error) {
        if(customElementsManifestPath(pkg.manifest)) {
          throw new Error(`Could not read the declared custom elements manifest for ${pkg.name}@${pkg.version}; widget markup cannot be validated: ${error instanceof Error ? error.message : String(error)}`)
        }
        continue
      }
      const references = widgetReferenceFromManifest(manifest, tags)
      if(!references.length) {
        if(customElementsManifestPath(pkg.manifest)) throw new Error(`The declared custom elements manifest for ${pkg.name}@${pkg.version} contains no usable widget declarations; widget markup cannot be validated.`)
        continue
      }
      tags.forEach(tag => packageTags.add(tag))
      references.forEach(reference => elements.set(reference.tag, reference))
    }
    return elements.size ? aiWidgetMarkupProblems(fragments, elements, packageTags) : []
  }

  private async resolveProposal(args: Record<string, unknown>) {
    const summary = typeof args.summary === "string" ? args.summary : "Apply document edits"
    const operations = args.operations
    validateAIChangeOperations(operations)
    const resolved: AIChangeOperation[] = []
    for(const operation of operations) {
      if(operation.type !== "insert_widget") {
        resolved.push(operation)
        continue
      }
      const installed = this.installedPackages.flatMap(pkg => pkg.members.map(member => ({pkg, member})))
      const exact = installed.find(({member}) => member.id === operation.memberId)
      const matchingTags = exact ? [] : installed.filter(({member}) => member.tagName === operation.memberId)
      const selection = exact ?? (matchingTags.length === 1 ? matchingTags[0] : undefined)
      if(!selection) {
        const catalog = this.installableCatalogPackages().find(pkg => pkg.members.some(member => member.id === operation.memberId || member.tagName === operation.memberId))
        const requested = JSON.stringify(String(operation.memberId ?? "").slice(0, 200))
        const hint = catalog
          ? `Read the reference for ${catalog.name}@${catalog.version}, install it, then use its exact documented tag or available member ID.`
          : `${this.similarWidgets(String(operation.memberId ?? ""))}Use an available member ID from list_widgets, or use insert_html with a documented, installed widget.`
        throw new Error(`The requested widget/snippet ${requested} is unavailable. ${hint}`)
      }
      const {pkg, member} = selection
      if(!member.insertable) {
        throw new Error(`The requested widget <${member.tagName}> is unavailable as a standalone insertion. Read the ${pkg.name}@${pkg.version} reference and use insert_html with a documented example.`)
      }
      if(!this.documentedPackages.has(thisPackageKey(pkg))) {
        throw new Error(`Read the widget package reference for ${pkg.name}@${pkg.version} before inserting it`)
      }
      let html: string
      if(member.kind === "snippet") {
        html = await this.registry.fetchSnippet(member, this.documentLanguage)
      }
      else {
        if(!member.tagName || !this.isWidgetRegistered(member.tagName)) {
          throw new Error(`The widget <${member.tagName}> from ${pkg.name}@${pkg.version} has not registered in the editor.`)
        }
        const element = getInertDocument().createElement(member.tagName)
        if(operation.attributes !== undefined && (!operation.attributes || typeof operation.attributes !== "object" || Array.isArray(operation.attributes))) {
          throw new TypeError("Provide widget attributes by name")
        }
        for(const [name, value] of Object.entries(operation.attributes ?? {})) {
          if(value !== null && typeof value !== "string") throw new TypeError("Widget attributes must be strings or null")
          if(value !== null) element.setAttribute(name, value)
        }
        if(operation.html !== undefined && typeof operation.html !== "string") throw new TypeError("Widget light DOM must be HTML text")
        if(operation.html) element.innerHTML = operation.html
        html = element.outerHTML
      }
      resolved.push({type: "insert_html", target: operation.target, position: operation.position, html})
    }

    const availableWidgets = this.installedPackages.flatMap(pkg => (
      this.documentedPackages.has(thisPackageKey(pkg))
        ? pkg.members.flatMap(member => member.tagName && this.isWidgetRegistered(member.tagName) ? [member.tagName] : [])
        : []
    ))
    const problems = await this.proposalWidgetProblems(resolved)
    if(problems.length) {
      throw new Error(`Fix these widget problems, then queue the change again:\n- ${problems.join("\n- ")}`)
    }
    return {summary, resolved, availableWidgets}
  }

  /** Dispatches a single WebWriter AI tool call against this session. */
  async callTool(name: string, rawArgs: Record<string, unknown> = {}): Promise<unknown> {
    this.assertActive()
    const args = isRecord(rawArgs) ? rawArgs : {}
    if(name === "start_assistant") {
      if(this.assistant) throw new Error("An assistant turn is already running")
      const {brief, model, lookup, references = []} = args
      if(typeof brief !== "string" || !brief.trim() || brief.length > 40_000) throw new Error("Supply a nonblank assistant brief of at most 40000 characters")
      if(typeof model !== "string" || !model.trim() || model.length > 200) throw new Error("Supply an assistant model name")
      if(lookup !== undefined && typeof lookup !== "boolean") throw new Error("Assistant lookup must be a boolean")
      if(!Array.isArray(references) || references.length > 24 ||
        !references.every(ref => typeof ref === "string" && delegatedDatasetRef.test(ref))) throw new Error("Invalid assistant references")
      this.assistant = new HeadlessAssistantTurn(brief, model, {search: lookup === true, references},
        (call, options) => this.callDocumentTool(call.name, call.arguments, options?.signal,
          {prefetch: call.id.endsWith("/context"), preserveTitle: call.preserveTitle}), args)
      return this.assistant.firstEvent()
    }
    if(name === "continue_assistant") {
      if(!this.assistant) throw new Error("No assistant turn is running")
      const event = await this.assistant.continue(args)
      if(event.kind === "error" || event.kind === "done") this.assistant = undefined
      return event
    }
    if(this.assistant) throw new Error("The document tools are reserved for the active assistant turn")
    return this.callDocumentTool(name, args)
  }

  private async callDocumentTool(name: string, args: Record<string, unknown>, signal?: AbortSignal,
    {prefetch, preserveTitle}: {prefetch?: boolean, preserveTitle?: boolean} = {}): Promise<unknown> {
    this.assertActive()
    signal?.throwIfAborted()
    switch(name) {
      case "read_editor_capabilities":
        return prefetch ? this.editor.features.state.actions.readAIEditorCapabilities({type: "readAIEditorCapabilities", topic: "context"}) : this.readEditorCapabilities(args)

      case "read_current_document": {
        const mode = args.mode as "html" | "outline" | "head" | "boundary" | undefined
        const limit = args.limit
        if(limit !== undefined && typeof limit !== "number") throw new TypeError("Use a numeric document read limit")
        const includeHead = typeof args.includeHead === "boolean"
          ? args.includeHead
          : typeof args.include_head === "boolean" ? args.include_head : undefined
        const snapshot = this.editor.features.state.actions.readAIDocument({
          type: "readAIDocument",
          ...(typeof args.target === "string" ? {target: args.target} : {}),
          ...(mode ? {mode} : {}),
          ...(includeHead !== undefined ? {includeHead} : {}),
          ...(typeof args.offset === "number" ? {offset: args.offset} : {}),
          ...(mode === "outline" || mode === "head" || mode === "boundary" ? {} : {
            limit: Math.min(typeof limit === "number" ? limit : AI_HTML_CHARACTERS, AI_HTML_CHARACTERS),
          }),
        })
        return includeHead && mode === "html" && !args.target
          ? {...snapshot, resourceEvidence: resourceReviewEvidence(document.body)} : snapshot
      }

      case "read_current_selection":
        return {html: "", text: "", collapsed: true, kind: "none"}

      case "inspect_elements":
        return this.editor.features.state.actions.inspectAIElements({
          limit: 8,
          ...args,
          type: "inspectAIElements",
        })

      case "list_widgets":
        return this.listWidgets(args)

      case "read_widget_reference":
        return this.readWidgetReference(args)

      case "read_widget_documentation":
        return this.readWidgetDocumentation(args)

      case "install_widget_packages":
        return this.installWidgetPackages(args, signal)

      case "search_media":
        return this.searchMediaTool(args)

      case "check_document_change": {
        try {
          const {resolved, availableWidgets} = await this.resolveProposal(args)
          return this.editor.features.state.actions.checkAIOperations({
            type: "checkAIOperations",
            preserveTitle,
            operations: resolved,
            availableWidgets,
            diagnostics: true,
          })
        }
        catch(error) {
          return {status: "invalid", findings: [], diagnostics: [aiValidationDiagnostic(error)]}
        }
      }

      case "apply_document_change":
      case "queue_document_change": {
        let proposal: Awaited<ReturnType<typeof this.resolveProposal>>
        try { proposal = await this.resolveProposal({
          ...args,
          summary: typeof args.summary === "string" && args.summary.trim() ? args.summary : "Apply document edits",
        }) }
        catch(error) {
          if(name === "apply_document_change") return this.withWidgetHint(error)
          return {status: "invalid", findings: [], diagnostics: [aiValidationDiagnostic(error)]}
        }
        signal?.throwIfAborted()
        this.assertActive()
        const {summary, resolved, availableWidgets} = proposal
        const editId = `headless-${++this.editSeq}`
        let findings: unknown = []
        try {
          const check = this.editor.features.state.actions.checkAIOperations({
            type: "checkAIOperations",
            preserveTitle,
            operations: resolved,
            availableWidgets,
            diagnostics: name === "queue_document_change",
          }) as {findings?: unknown}
          if((check as {status?: string}).status === "invalid") return check
          findings = check.findings ?? []
        }
        catch(error) {
          if(name === "apply_document_change") return this.withWidgetHint(error)
          return {status: "invalid", findings: [], diagnostics: [aiValidationDiagnostic(error)]}
        }

        let previewing = false
        try {
          this.editor.features.state.actions.previewAIOperations({
            type: "previewAIOperations",
            preserveTitle,
            editId,
            summary,
            operations: resolved,
            availableWidgets,
            rejectGenericSections: true,
          })
          previewing = true
          const accepted = this.editor.features.state.actions.acceptAIEdit({type: "acceptAIEdit", editId}) as {
            status?: string
            removedUnsafeItems?: number
          }
          previewing = false
          return {
            status: accepted.status ?? "applied",
            summary,
            removedUnsafeItems: accepted.removedUnsafeItems ?? 0,
            layout: documentLayoutWithPackages(document.body, this.installedPackages),
            title: this.editor.features.head.title,
            findings,
          }
        }
        catch(error) {
          if(previewing) {
            try {
              this.editor.features.state.actions.rejectAIEdit({type: "rejectAIEdit", editId})
            }
            catch {
              // Best-effort cleanup so subsequent tool calls never remain locked.
            }
          }
          return this.withWidgetHint(error)
        }
      }

      default:
        throw new TypeError(`Unsupported headless document tool: ${name}`)
    }
  }

  /** Serializes the full portable WebWriter HTML document and restores tokenized data URLs. */
  async serialize(): Promise<HeadlessSerializedDocument> {
    this.assertActive()
    let html = await this.editor.serializeHTML(false)
    for(const [token, original] of this.assets) {
      if(html.includes(token)) html = html.replaceAll(token, original)
    }
    return {
      html,
      title: this.editor.features.head.title,
      layout: documentLayoutWithPackages(document.body, this.installedPackages),
      packages: this.installedPackages.map(pkg => ({name: pkg.name, version: pkg.version})),
    }
  }

  /** Releases DOM listeners and observers held by this session. */
  dispose() {
    if(this.disposed) return
    this.disposed = true
    this.assistant?.cancel()
    this.editor.destroy()
  }
}

function thisPackageKey(pkg: Pick<WebWriterPackage, "name" | "version">) {
  return `${pkg.name}@${pkg.version}`
}
