import {mkdir, readFile, writeFile} from "node:fs/promises"
import {escapeHTMLAttribute} from "../src/serialization-primitives.ts"

const directory = new URL("../examples/layouts/", import.meta.url)
const source = name => readFile(new URL(`source/${name}`, directory), "utf8")
const layouts = ["document", "canvas", "slides", "board"]

async function renderLayoutExamples() {
  const [theme, translationSource, pollinationGraph, ...templates] = await Promise.all([
    source("base-theme.css"), source("translations.json"), source("pollination-graph.json"),
    ...layouts.map(layout => source(`${layout}.html.in`)),
  ])
  const translations = JSON.parse(translationSource)
  const nodes = JSON.parse(pollinationGraph)
  return Object.entries(translations).flatMap(([locale, localized]) => layouts.map((layout, index) => {
    const values = {...localized[layout], widgetLang: locale === "pt" ? "pt-PT" : locale}
    const text = key => {
      if(!Object.hasOwn(values, key) || typeof values[key] !== "string") throw new Error(`Missing ${locale} ${layout} translation: ${key}`)
      return values[key]
    }
    if(layout === "canvas") values.graphNodes = JSON.stringify(nodes.map(node => ({...node, text: text(node.text)})))
    const markup = templates[index].replace(/\{\{([a-zA-Z]+)\}\}/g, (_, key) => escapeHTMLAttribute(text(key)))
    const path = `${locale === "en" ? "" : `${locale}/`}${layout}.html`
    const html = `<!doctype html>\n<html lang="${locale}"><head><meta charset="utf-8"><title>${escapeHTMLAttribute(text("title"))}</title><style data-ww-theme="base">${theme}</style>${markup}`
    return {path, html}
  }))
}

/** Regenerate the standalone files, or verify them without writing to disk. */
export async function syncLayoutExamples({check = false} = {}) {
  const examples = await renderLayoutExamples()
  const stale = []
  for(const {path, html} of examples) {
    const file = new URL(path, directory)
    const previous = await readFile(file, "utf8").catch(error => {
      if(error.code !== "ENOENT") throw error
    })
    if(previous === html) continue
    stale.push(path)
    if(!check) {
      await mkdir(new URL(".", file), {recursive: true})
      await writeFile(file, html)
    }
  }
  if(check && stale.length) throw new Error(`Regenerate layout examples with npm run generate:layout-examples\n${stale.join("\n")}`)
  return examples.map(({path}) => path)
}

if(import.meta.main) {
  const check = process.argv.includes("--check")
  const paths = await syncLayoutExamples({check})
  console.log(`${check ? "Verified" : "Generated"} ${paths.length} standalone layout example documents`)
}
