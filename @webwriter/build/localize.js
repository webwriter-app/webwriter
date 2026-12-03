#!/usr/bin/env node

import xliff2js from 'xliff/xliff2js'
import xliff12ToJs from "xliff/xliff12ToJs"
import js2xliff from 'xliff/js2xliff'
import jsToXliff12 from 'xliff/jsToXliff12'
import deepl from "deepl-node"
import {JSDOM} from "jsdom"
import { promises as fs } from "fs"
import {join} from "path"
import {execFile} from "child_process"
import {fileURLToPath} from "node:url"
import {promisify} from "util"
import {createInterface} from "readline/promises"
import {widgetLocales} from "./widget-locales.js"

const run = promisify(execFile)
const litLocalizeCLI = fileURLToPath(import.meta.resolve("@lit/localize-tools/bin/lit-localize.js"))


export async function confirm(prompt="Do you want to continue?") {
  const interf = createInterface({
    input: process.stdin,
    output: process.stdout
  })
  while(true) {
    const answer = await interf.question(prompt + " (y/n) ")
    if(answer === "y" || answer === "n") {
      interf.close()
      return answer === "y"
    }
  }
}

/**
 * Simple object check.
 * @param item
 * @returns {boolean}
 */
export function isObject(item) {
  return (item && typeof item === 'object' && !Array.isArray(item));
}

/**
 * Deep merge two objects.
 * @param target
 * @param ...sources
 */
export function mergeDeep(target, ...sources) {
  if (!sources.length) return target;
  const source = sources.shift();

  if (isObject(target) && isObject(source)) {
    for (const key in source) {
      if (isObject(source[key])) {
        if (!target[key]) Object.assign(target, { [key]: {} });
        mergeDeep(target[key], source[key]);
      } else {
        Object.assign(target, { [key]: source[key] });
      }
    }
  }

  return mergeDeep(target, ...sources);
}


export async function localize(force=false) {
  try {
    if(!(await prepareLocalizationConfig(force))) return
  } catch(err) {
    console.error(err)
    return
  }
  if(!process.env.DEEPL_API_KEY) console.log("No DEEPL_API_KEY found. Preparing and applying local exchange files.")
  const outputDir = await getXliffDir()
  try {
    await fs.access(outputDir)
  }
  catch {
    await fs.mkdir(outputDir)
  }
  await localizeSnippets(force)
  await localizeWidgets(force)
  await localizePackageJson(force)
}

export async function localizePackageJson(force=false) {
  const localizableKeys = ["label", "description"]
  const pkg = JSON.parse(await fs.readFile("./package.json", "utf8"))
  
  console.log(`Generating exchange files for package.json...`)
  let editingConfigExternal = {}, editingConfigExternalPath
  if("./editing-config.json" in (pkg.exports ?? {})) {
    const path = editingConfigExternalPath = pkg.exports["./editing-config.json"]
    editingConfigExternal = JSON.parse(await fs.readFile(path, "utf8"))
  }
  const {sourceLocale, targetLocales} = await readLocalizationConfig()
  const sourceLanguage = sourceLocale.split("-")[0]
  const editingConfig = mergeDeep({".": {}}, pkg.editingConfig, editingConfigExternal)
  if(pkg.description && !editingConfig["."].description) {
    editingConfig["."].description = {[sourceLocale]: pkg.description}
  }
  const outputDir = await getXliffDir()
  const configEntries = Object.fromEntries(Object.keys(editingConfig).map(ek => {
    const entry = editingConfig[ek]
    const toLocalize = Object.keys(entry).filter(k => localizableKeys.includes(k))
    const entries = Object.fromEntries(toLocalize.map(k => {
      const value = entry[k]
      return [k, typeof value === "string" ? value : value?.[sourceLocale] ?? value?.[sourceLanguage] ?? value?._]
    }))
    return [ek, toLocalize.length? entries: undefined]
  }).filter(([_, v]) => v))
  try {
    await fs.access(join(outputDir, "pkg"))
  }
  catch {
    await fs.mkdir(join(outputDir, "pkg"))
  }
  await Promise.all(targetLocales.map(async l => {
    let xliff2
    try {
      const path = join(outputDir, "pkg", `${l}.xliff`)
      xliff2 = await fs.readFile(path, "utf8")
    } catch {}
    const configValues = {}
    if(xliff2) {
      const xliff2Js = await xliff2js(xliff2)
      Object.keys(editingConfig).forEach(sk => {
        const ids = Object.keys(xliff2Js.resources?.[sk] ?? {})
        configValues[sk] = {...configValues[sk], ...Object.fromEntries(ids.map(id => [id, xliff2Js.resources[sk][id].target]))}
      })
    }
    const xliff = xliffFromUnits(configEntries, l, configValues, sourceLocale)
    return fs.writeFile(join(outputDir, "pkg", `${l}.xliff`), xliff, "utf8")
  }))
  
  if(process.env.DEEPL_API_KEY && (force || await confirm(`Localize package.json (${localizableKeys.map(k => k + "s").join(", ")}) to ${targetLocales.length} languages with the DeepL API?`))) {
    await Promise.allSettled(targetLocales.map(l => translateXLIFFDocument(join(outputDir, "pkg", `${l}.xliff`), false)))
  }

  console.log("Updating package.json with exchange files...")
  const translatedLocales = new Set()
  await Promise.all(targetLocales.map(async l => {
    const path = join(outputDir, "pkg", `${l}.xliff`)
    const xliff2 = await fs.readFile(path, "utf8")
    const xliff2Js = await xliff2js(xliff2)
    Object.keys(editingConfig).forEach(ek => {
      localizableKeys.filter(k => k in editingConfig[ek]).forEach(k => {
        const target = xliff2Js.resources?.[ek]?.[k]?.target
        const source = editingConfig[ek][k]
        const existing = editingConfigExternal[ek]?.[k]
        if(pkg.editingConfig?.[ek]) delete pkg.editingConfig[ek][k]
        editingConfigExternal[ek] = {
          ...editingConfigExternal[ek],
          [k]: {
            ...(typeof source === "string" ? {[sourceLocale]: source} : source),
            ...(isObject(existing) ? existing : {}),
            ...(target ? {[l]: target} : {})
          }
        }
        if(target) translatedLocales.add(l)
      })
    })
  }))
  if(!editingConfigExternalPath) {
    pkg.exports = {...pkg.exports, "./editing-config.json": "./editing-config.json"}
  }
  await fs.writeFile(editingConfigExternalPath ?? "./editing-config.json", JSON.stringify(editingConfigExternal, undefined, 2), "utf8")
  pkg.keywords = Array.from(new Set([
    ...(pkg.keywords ?? []),
    `widget-lang-${sourceLocale}`,
    ...targetLocales.filter(l => translatedLocales.has(l)).map(l => `widget-lang-${l}`)
  ]))
  await fs.writeFile("./package.json", JSON.stringify(pkg, undefined, 2), "utf8")
}

export async function localizeSnippets(force=false) {
  const pkg = JSON.parse(await fs.readFile("./package.json", "utf8"))
  const pkgExports = pkg?.exports ?? {}
  const snippetKeys = Object.keys(pkgExports).filter(k => k.startsWith("./snippets/"))
  
  console.log(`Generating exchange files for snippets...`)
  const {sourceLocale, targetLocales} = await readLocalizationConfig()
  const outputDir = await getXliffDir()
  const snippetTextEntries = await Promise.all(snippetKeys.map(async k => {
    const path = pkgExports[k]
    const html = await fs.readFile(path, "utf8")
    return [k, htmlToUnits(html)]
  }))
  const snippetEntries = Object.fromEntries(snippetTextEntries.filter(([k, v]) => v))
  try {
    await fs.access(join(outputDir, "snippets"))
  }
  catch {
    await fs.mkdir(join(outputDir, "snippets"))
  }
  await Promise.all(targetLocales.map(async l => {
    let xliff2, path
    try {
      path = join(outputDir, "snippets", `${l}.xliff`)
      xliff2 = await fs.readFile(path, "utf8")
    } catch {}
    const snippetValues = {}
    if(xliff2) {
      let xliff2Js
      try {
        xliff2Js = await xliff2js(xliff2)
      }
      catch {
        console.warn(`Snippet localization file at '${path}' empty or malformed, skipping.`)
        return
      }
      snippetKeys.forEach(sk => {
        const ids = Object.keys(xliff2Js.resources?.[sk] ?? {})
        snippetValues[sk] = {...snippetValues[sk], ...Object.fromEntries(ids.map(id => [id, xliff2Js.resources[sk][id].target]))}
      })
    }
    const xliff = xliffFromUnits(snippetEntries, l, snippetValues, sourceLocale)
    return fs.writeFile(join(outputDir, "snippets", `${l}.xliff`), xliff, "utf8")
  }))
  if(process.env.DEEPL_API_KEY && snippetKeys.length && (force || await confirm(`Localize ${snippetKeys.length} snippet${snippetKeys.length > 1? "s": ""} to ${targetLocales.length} languages with the DeepL API?`))) {
    await Promise.allSettled(targetLocales.map(l => translateXLIFFDocument(join(outputDir, "snippets", `${l}.xliff`), false)))
  }

  console.log("Updating snippets with exchange files...")
  const json = {}
  await Promise.all(targetLocales.map(async l => {
    const path = join(outputDir, "snippets", `${l}.xliff`)
    const xliff2 = await fs.readFile(path, "utf8")
    let xliff2Js
    try {
      xliff2Js = await xliff2js(xliff2)
    }
    catch {
      console.warn(`Snippet localization file at '${path}' empty or malformed, skipping.`)
      return
    }
    snippetKeys.forEach(sk => {
      for(const [id, {target}] of Object.entries(xliff2Js.resources?.[sk] ?? {})) {
        if(!target) continue
        const entries = json[sk] ??= {}
        const translations = entries[id] ??= {}
        translations[l] = target
      }
    })
  }))
  await Promise.all(Object.keys(json).map(async sk => {
    if(Object.keys(json[sk]).length === 0) {
      return
    }
    const path = pkgExports[sk]
    const html = await fs.readFile(path, "utf8")
    const dom = new JSDOM(html)
    const localization = dom.window.document.querySelector(".snippet-localization")
    if(localization) {
      const translations = JSON.parse(localization.textContent)
      localization.textContent = JSON.stringify(mergeDeep(translations, json[sk]))
    }
    else {
      const script = dom.window.document.createElement("script")
      script.type = "application/json"
      script.className = "snippet-localization"
      script.textContent = JSON.stringify(json[sk])
      dom.window.document.body.append(script)
    }
    const newHtml = dom.window.document.body.innerHTML
    return fs.writeFile(path, newHtml, "utf8")
  }))
}

function htmlToUnits(html) {
  const jsdom = new JSDOM()
  function textNodesUnder(el) {
    const children = []
    const walker = jsdom.window.document.createTreeWalker(el, jsdom.window.NodeFilter.SHOW_TEXT)
    while(walker.nextNode()) {
      children.push(walker.currentNode)
    }
    return children
  }
  const dom = JSDOM.fragment(html)
  dom.querySelectorAll("math").forEach(math => math.remove())
  dom.querySelector(".snippet-localization")?.remove()
  const texts = textNodesUnder(dom).map(node => node.textContent.trim())?.filter(text => text)
  const counts = Object.fromEntries(texts.map(text => [text, 0]))
  const textsWithIds = texts.map(text => {
    counts[text]++
    return `${text}#${counts[text]}`
  })
  return texts.length? Object.fromEntries(textsWithIds.map((t, i) => [t, texts[i]])): undefined
}

export async function localizeWidgets(force=false) {
  const litLocalize = await readLocalizationConfig()
  console.log("Generating exchange files for widgets...")
  await run(process.execPath, [litLocalizeCLI, "extract"])
  const dirPath = litLocalize.interchange.xliffDir
  if(process.env.DEEPL_API_KEY && (force || await confirm(`Localize widgets from '${litLocalize.sourceLocale}' to ${litLocalize.targetLocales.length} languages with the DeepL API?`))) {
    await Promise.allSettled(litLocalize.targetLocales.map(locale => translateXLIFFDocument(join(dirPath, `${locale}.xlf`), true)))
  }
  console.log("Updating widgets with exchange files...")
  await run(process.execPath, [litLocalizeCLI, "build"])
}

async function prepareLocalizationConfig(force) {
  const litLocalizePath = "./lit-localize.json"
  let litLocalize
  try {
    litLocalize = JSON.parse(await fs.readFile(litLocalizePath, "utf8"))
  }
  catch(err) {
    if(err.code !== "ENOENT") throw err
    const [sourceLocale, ...targetLocales] = widgetLocales.map(({code}) => code)
    const defaultLitLocalize = {
      "$schema": "https://raw.githubusercontent.com/lit/lit/main/packages/localize-tools/config.schema.json",
      sourceLocale,
      targetLocales,
      "tsConfig": "./tsconfig.json",
      "output": {
        "mode": "runtime",
        "outputDir": "./localization/generated",
        "localeCodesModule": "./localization/generated/locale-codes.js"
      },
      "interchange": {
        "format": "xliff",
        "xliffDir": "./localization"
      }
    }
    if(!force && !(await confirm("Generate lit-localize.json?"))) {
      return
    }
    await fs.writeFile(litLocalizePath, JSON.stringify(defaultLitLocalize, undefined, 2))
    litLocalize = defaultLitLocalize
  }
  if(!litLocalize?.interchange?.xliffDir) {
    throw Error(`interchange.xliffDir not found in ${litLocalizePath}`)
  }
  if(litLocalize?.output?.outputDir) {
    const text = `import {sourceLocale, targetLocales} from './locale-codes.js';\nimport {configureLocalization} from '@lit/localize';\nexport default configureLocalization({sourceLocale, targetLocales, loadLocale: (locale) => import(\`./\${locale}.ts\`)});`
    try {
      await fs.access(litLocalize.output.outputDir)
    }
    catch {
      await fs.mkdir(litLocalize.output.outputDir, {recursive: true})
    }
    await fs.writeFile(join(litLocalize.output.outputDir, "index.js"), text, "utf8")
  }
  return litLocalize
}

async function readLocalizationConfig() {
  return JSON.parse(await fs.readFile("./lit-localize.json", "utf8"))
}

async function getXliffDir() {
  return (await readLocalizationConfig()).interchange.xliffDir
}

export function xliffFromUnits(units, trgLang, values={}, srcLang="en") {
  const ns = "urn:oasis:names:tc:xliff:document:2.0"
  const {window} = new JSDOM()
  const doc = window.document.implementation.createDocument(ns, "xliff")
  const root = doc.documentElement
  root.setAttribute("version", "2.1")
  root.setAttribute("srcLang", srcLang)
  root.setAttribute("trgLang", trgLang)
  for(const [fileId, unitsForFile] of Object.entries(units)) {
    const file = doc.createElementNS(ns, "file")
    file.setAttribute("id", fileId)
    file.setAttribute("original", fileId)
    root.append(file)
    for(const [id, sourceText] of Object.entries(unitsForFile)) {
      const unit = doc.createElementNS(ns, "unit")
      unit.setAttribute("id", id)
      const segment = doc.createElementNS(ns, "segment")
      const source = doc.createElementNS(ns, "source")
      source.textContent = sourceText
      const target = doc.createElementNS(ns, "target")
      target.textContent = values[fileId]?.[id] ?? values[fileId]?.[id.replace(/\r\n?|\n|\t/g, " ")] ?? ""
      segment.append(source, target)
      unit.append(segment)
      file.append(unit)
    }
  }
  return `<?xml version="1.0" encoding="utf-8" ?>\n${new window.XMLSerializer().serializeToString(doc)}`
}

async function translateXLIFFDocument(path, isXliff1=true) {
  let srcPath, targetPath, sourceLanguage, targetLanguage
  try {
    if(isXliff1) {
      const xliff1 = await fs.readFile(path, "utf8")
      const xliffJs = await xliff12ToJs(xliff1)
      sourceLanguage = xliffJs.sourceLanguage
      targetLanguage = xliffJs.targetLanguage
      const xliff2 = (await js2xliff(xliffJs))
        .replace(`version="2.0"`, `version="2.1"`)
        .replaceAll(/=(".*")/g, match => match.replaceAll("<", "&lt;").replaceAll(">", "&gt;"))
      const parsedXliff2 = new JSDOM(xliff2, {contentType: "text/xml"})
      
      for(let target of parsedXliff2.window.document.querySelectorAll("target")) {
        target.parentElement.setAttribute("state", "final")
      }
      srcPath = path.replace(".xlf", ".temp.xliff")
      await fs.writeFile(srcPath, parsedXliff2.serialize(), "utf8")
      targetPath = srcPath.replace(".temp.xliff", ".xliff")
    }
    else {
      const xliff2 = await fs.readFile(path, "utf8")
      const xliff2Js = await xliff2js(xliff2)
      sourceLanguage = xliff2Js.sourceLanguage
      targetLanguage = xliff2Js.targetLanguage
      srcPath = path
      targetPath = path.replace(".xliff", ".temp.xliff")
    }
    const translator = new deepl.Translator(process.env.DEEPL_API_KEY)
    await translator.translateDocument(
      srcPath,
      targetPath,
      sourceLanguage.split("-")[0],
      targetLanguage
    )
    const doneXliff2 = await fs.readFile(targetPath, "utf8")
    if(isXliff1) {
      const doneXliffJs = await xliff2js(doneXliff2)
      const doneXliff12 = (await jsToXliff12(doneXliffJs)).replaceAll(/=(".*")/g, match => match.replaceAll("<", "&lt;").replaceAll(">", "&gt;"))
      await fs.writeFile(path, doneXliff12, "utf8")
    }
    else {
      await fs.writeFile(path, doneXliff2, "utf8")
    }
  }
  catch(err) {
    console.error(err)
  }
  finally {
    if(isXliff1) {
      try {
        await fs.unlink(srcPath)
      } catch {}
    }
    try {
      await fs.unlink(targetPath)
    } catch {}
  }
}

async function translateHTMLDocument(path, lang) {
  const translator = new deepl.Translator(process.env.DEEPL_API_KEY)
  await translator.translateDocument(
    path,
    path.split(".").slice(0, -1).join(".") + `.${lang}.html`,
    "en",
    lang
  )
}
