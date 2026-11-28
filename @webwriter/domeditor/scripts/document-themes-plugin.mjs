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

async function minifyCSS(source) {
  // Keep the UTF-8 hotspot class available for replacement in editing mode.
  const {code} = await transform(source, {loader: "css", minify: true, charset: "utf8", legalComments: "inline"})
  return code.trimEnd()
}

export async function loadDocumentThemeSources(addWatchFile, minify = true) {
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
  return `export default ${JSON.stringify(Object.fromEntries(styles))}
export const sharedCSS = ${JSON.stringify(sharedCSS)}
export const disclosureCSS = ${JSON.stringify(disclosureCSS)}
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
