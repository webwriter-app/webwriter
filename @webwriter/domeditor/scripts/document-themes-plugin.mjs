import {createHash} from "node:crypto"
import {mkdir, readFile, writeFile} from "node:fs/promises"
import {resolve} from "node:path"
import {fileURLToPath} from "node:url"
import {transform} from "esbuild"

export const documentThemeSourcesId = "virtual:document-theme-sources"
const originalId = `${documentThemeSourcesId}-original`
const themeNames = ["base", "water", "simple", "sakura", "pico", "holiday"]
const themeDirectory = new URL("../src/assets/document-themes/", import.meta.url)
const floatsFile = new URL("../src/document-floats.css", import.meta.url)
const typographyFile = new URL("../src/document-theme-options.css", import.meta.url)

const layeredSource = source => `@layer webwriter-theme {\n${source.replace(/^@charset\s+[^;]+;\s*/i, "")}\n}`
// Base and Pico share a trailing chevron. Keep it beside the first line
// and reserve its space without changing the summary's inline text flow.
const disclosureLayout = `@layer webwriter-theme {
  details > summary {
    position: relative;
    min-block-size: 1lh;
    padding-inline-end: calc(var(--ww-summary-chevron-inline-inset, 0px) + 1rem + var(--pico-spacing, var(--spacing, 1rem)) * 0.5);
    overflow-wrap: anywhere;
  }
  details > summary[role="button"] {
    --ww-summary-chevron-inline-inset: var(--pico-form-element-spacing-horizontal, var(--form-element-spacing-horizontal));
    --ww-summary-chevron-block-inset: var(--pico-form-element-spacing-vertical, var(--form-element-spacing-vertical));
  }
  details > summary::after {
    position: absolute;
    inset-inline-end: var(--ww-summary-chevron-inline-inset, 0px);
    inset-block-start: var(--ww-summary-chevron-block-inset, 0px);
    margin-inline-start: 0;
  }
}`
// Keep authored marker positions effective even when a theme uses list-style on li.
const listMarkerInheritance = `@layer webwriter-theme {
  :is(ul, ol, menu) > li { list-style-position: inherit; }
}`

const previousAttachmentCSS = `@layer webwriter-theme {
  :where(a[href][download]) {
    padding: 0.1em 0.3em;
    border-radius: 0.25em;
    background-color: color-mix(in srgb, currentColor 10%, transparent);
    overflow-wrap: anywhere;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }
  :where(a[href][download])::before {
    content: "";
    display: inline-block;
    width: 1em;
    height: 1em;
    margin-inline-end: 0.25em;
    vertical-align: -0.15em;
    background-color: currentColor;
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M15 7l-6.5 6.5a1.5 1.5 0 0 0 3 3l6.5 -6.5a3 3 0 0 0 -6 -6l-6.5 6.5a4.5 4.5 0 0 0 9 9l6.5 -6.5'/%3E%3C/svg%3E") center / contain no-repeat;
  }
}`
const attachmentCSS = previousAttachmentCSS.replaceAll("a[href][download]", "a[href][download], a[data-ww-attachment]") + `
@layer webwriter-theme-options {
  :where(a[data-ww-attachment]) { color: var(--ww-link-color, revert-layer); }
}`
/** The color tokens that every bundled theme defines. Light and dark values follow `color-scheme`: a theme that sets
 * `color-scheme: dark` on the root gets the dark ones. A theme or an author overrides a token on the root. */
const tokenCSS = `
@layer webwriter-theme-options {
  :root {
    --ww-surface: Canvas;
    --ww-border-color: color-mix(in srgb, currentColor 60%, transparent);
    --ww-focus-color: light-dark(#0b5cad, #8ab4f8);
    --ww-success: light-dark(#1b7a3d, #7bd88f);
    --ww-danger: light-dark(#b3261e, #f2918a);
    --ww-warning: light-dark(#8a5a00, #f0c05a);
  }
}`
const tableBorderCSS = `
@layer webwriter-theme-options {
  :where(table:not([is]) > tr, table:not([is]) > :is(thead, tbody, tfoot) > tr) > :where(td:not([is]), th:not([is])) {
    border: 1px solid var(--ww-border-color);
  }
}`

async function minifyCSS(source) {
  // Keep the UTF-8 hotspot class available for replacement in editing mode.
  const {code} = await transform(source, {loader: "css", minify: true, charset: "utf8", legalComments: "inline"})
  return code.trimEnd()
}

export async function readDocumentThemeStyles(addWatchFile, minify = true) {
  const read = url => {
    addWatchFile(fileURLToPath(url))
    return readFile(url, "utf8")
  }
  const [floats, typography] = await Promise.all([read(floatsFile), read(typographyFile)])
  const originalTypographyCSS = typography.trimEnd()
  const shared = `${floats}\n${listMarkerInheritance}`
  const [styles, sharedCSS, disclosureCSS, documentTypographyCSS] = await Promise.all([
    Promise.all(themeNames.map(async name => {
      const css = await read(new URL(`${name}.css`, themeDirectory))
      const core = name === "base" ? css : layeredSource(css)
      const disclosure = name === "base" || name === "pico"
      const original = [core, ...(disclosure ? [disclosureLayout] : []), shared, originalTypographyCSS].join("\n")
      const originalFingerprint = createHash("sha256").update(original.replace(/\r\n?/g, "\n")).digest("hex").slice(0, 32)
      return [name, {source: minify ? await minifyCSS(core) : original, disclosure, originalFingerprint}]
    })),
    minify ? minifyCSS(shared) : "",
    minify ? minifyCSS(disclosureLayout) : "",
    minify ? minifyCSS(originalTypographyCSS) : originalTypographyCSS,
  ])
  const sources = Object.fromEntries(styles.map(([name, {source, disclosure, originalFingerprint}]) => [name, {
    source: minify
      ? source + (disclosure ? disclosureCSS : "") + sharedCSS + documentTypographyCSS + attachmentCSS + tokenCSS + tableBorderCSS
      : source,
    originalFingerprint,
  }]))
  return {sources, documentTypographyCSS, originalTypographyCSS}
}

export async function loadDocumentThemeSources(addWatchFile, minify = true) {
  const {sources, documentTypographyCSS, originalTypographyCSS} = await readDocumentThemeStyles(addWatchFile, minify)
  const additionLengths = {attachments: attachmentCSS.length, tokens: tokenCSS.length, tableBorders: tableBorderCSS.length}
  return `export default ${JSON.stringify(sources)}
export const previousAttachmentCSS = ${JSON.stringify(previousAttachmentCSS)}
export const themeAdditionLengths = ${JSON.stringify(additionLengths)}
export const documentTypographyCSS = ${JSON.stringify(documentTypographyCSS)}
export const originalTypographyCSS = ${JSON.stringify(originalTypographyCSS)}`
}

export function documentThemesPlugin() {
  return {
    name: "document-theme-sources",
    resolveId(id) { if(id === documentThemeSourcesId || id === originalId) return `\0${id}` },
    load(id) {
      if(id === `\0${documentThemeSourcesId}` || id === `\0${originalId}`) {
        return loadDocumentThemeSources(file => this.addWatchFile(file), id !== `\0${originalId}`)
      }
    },
  }
}

/** Where a bundled theme is served as a stylesheet of its own: /document-themes/<name>.css. */
export const documentThemeStylesheetPath = /^\/document-themes\/([a-z][a-z0-9-]*)\.css$/

/**
 * The bundled themes as stylesheets of their own, for a viewer that shows a
 * document WebWriter has not saved yet and so carries no theme (edumix links
 * it, ADR-0039 there). The CSS is the one WebWriter embeds in a document
 * (`documentThemes` of `moduleId`), loaded through Vite so the two cannot
 * drift. The dev server answers the path; a build writes the files.
 */
export function documentThemeStylesheetsPlugin({moduleId = "/src/document-themes.ts", plugins = () => [documentThemesPlugin()]} = {}) {
  let config
  const stylesheets = async server => {
    const {documentThemes} = await server.ssrLoadModule(moduleId)
    return new Map(documentThemes.map(theme => [theme.value, theme.source]))
  }
  return {
    name: "document-theme-stylesheets",
    configResolved(value) { config = value },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const match = documentThemeStylesheetPath.exec((request.url ?? "").split("?")[0])
        if(!match || !["GET", "HEAD"].includes(request.method ?? "GET")) return next()
        try {
          const css = (await stylesheets(server)).get(match[1])
          if(css === undefined) return next()
          response.setHeader("Content-Type", "text/css; charset=utf-8")
          response.setHeader("Cache-Control", "no-cache")
          response.setHeader("Access-Control-Allow-Origin", "*")
          response.end(request.method === "HEAD" ? undefined : css)
        }
        catch(error) { next(error) }
      })
    },
    async writeBundle() {
      if(config.command !== "build") return
      const {createServer} = await import("vite")
      const server = await createServer({
        configFile: false, root: config.root, plugins: plugins(), logLevel: "silent", appType: "custom",
        server: {middlewareMode: true, hmr: false, ws: false}, optimizeDeps: {noDiscovery: true, include: []},
      })
      try {
        const directory = resolve(config.root, config.build.outDir, "document-themes")
        await mkdir(directory, {recursive: true})
        for(const [name, css] of await stylesheets(server)) await writeFile(resolve(directory, `${name}.css`), css)
      }
      finally { await server.close() }
    },
  }
}
