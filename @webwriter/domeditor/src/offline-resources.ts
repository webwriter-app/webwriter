import {tokenize as tokenizeCSS, TokenType} from "@csstools/css-tokenizer"
import {runtimeDocumentBaseURL} from "./document-base-url"
import {originalURLAttribute, serializeDoctype} from "./serialization-primitives"
import {dataURLText, localWebsiteHTML, prepareWebsiteFrames} from "./website-sandbox"

export async function hasOfflineModuleImports(source: string) {
  // The standalone reader cannot export offline packages.
  if(import.meta.env.MODE !== "reader") {
    const {parse} = await import("es-module-lexer/js")
    return parse(source)[0].length > 0
  }
  throw new Error("Offline export is unavailable in this editing session")
}

function resolvedResourceURL(value: string, base = runtimeDocumentBaseURL()) {
  return new URL(value, base).href
}

export async function fetchOfflineResource(value: string, base = runtimeDocumentBaseURL()) {
  const response = await fetch(resolvedResourceURL(value, base))
  if(!response.ok) throw new Error(`Could not fetch ${value}: ${response.status} ${response.statusText}`)
  return response
}

export async function blobDataURL(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ""
  const chunkSize = 0x8000
  for(let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return `data:${blob.type || "application/octet-stream"};base64,${btoa(binary)}`
}

/** Embeds the resources of a serialization clone. The editor supplies blob lookup for media it owns. */
export class OfflineResourceInliner {
  constructor(
    private readonly inlineBlobSources: (page: Document) => Promise<void>,
    private readonly blobDataURL: (blob: Blob) => Promise<string>,
  ) {}

  async inline(root: HTMLElement | DocumentFragment) {
    const jobs: Promise<void>[] = []
    const resources: Array<[string, string]> = [
      ["img[src], audio[src], video[src], source[src], track[src], input[type='image'][src]", "src"],
      ["video[poster]", "poster"],
      ["object[data]", "data"],
      ["a[download][href^='http:' i], a[download][href^='https:' i]", "href"],
    ]
    for(const frame of root.querySelectorAll<HTMLIFrameElement>("iframe[src], iframe[srcdoc]")) {
      const source = frame.getAttribute("src") ?? ""
      const html = !frame.hasAttribute("srcdoc") ? localWebsiteHTML(source) : null
      if(html === null) throw new Error("Offline export cannot embed an iframe's resource dependencies. Use HTML format for this document.")
      jobs.push((async () => {
        const page = new DOMParser().parseFromString(html, "text/html")
        await this.inlineBlobSources(page)
        await this.inline(page.documentElement)
        prepareWebsiteFrames(page)
        const bundled = `${serializeDoctype(page.doctype)}${page.documentElement.outerHTML}`
        // Keep exact input bytes in src when no resources needed rewriting.
        // Reopening restores the exact original even after dependency bundling.
        const parsedOriginal = new DOMParser().parseFromString(html, "text/html")
        if(page.documentElement.outerHTML === parsedOriginal.documentElement.outerHTML) return
        frame.setAttribute(originalURLAttribute("src"), source)
        frame.src = await this.blobDataURL(new Blob([bundled], {type: "text/html"}))
      })())
    }
    const svgResources: Array<[Element, string]> = []
    for(const element of root.querySelectorAll("image, use, feImage")) {
      if(element.namespaceURI !== "http://www.w3.org/2000/svg") continue
      for(const attribute of ["href", "xlink:href"]) {
        const value = element.getAttribute(attribute)?.trim()
        if(!value || value.startsWith("#") || /^data:/i.test(value)) continue
        if(element.localName !== "image") {
          throw new Error(`Offline export cannot embed external SVG ${element.localName} references. Use HTML format for this document.`)
        }
        svgResources.push([element, attribute])
      }
    }
    for(const [selector, attribute] of resources) {
      root.querySelectorAll<HTMLElement>(selector).forEach(element => {
        jobs.push(this.inlineResourceAttribute(element, attribute))
      })
    }
    for(const [element, attribute] of svgResources) {
      jobs.push(this.inlineResourceAttribute(element, attribute))
    }
    root.querySelectorAll<HTMLElement>("img[srcset], source[srcset]").forEach(element => {
      jobs.push(this.inlineSrcset(element))
    })
    root.querySelectorAll<HTMLScriptElement>("script").forEach(script => {
      jobs.push(this.inlineScript(script))
    })
    root.querySelectorAll<HTMLLinkElement>("link[rel~='stylesheet'][href]").forEach(link => {
      jobs.push(this.inlineStylesheet(link))
    })
    if(root.nodeType === Node.ELEMENT_NODE) jobs.push(this.inlineStyleAttribute(root as HTMLElement))
    root.querySelectorAll<HTMLElement>("[style]").forEach(element => {
      jobs.push(this.inlineStyleAttribute(element))
    })
    root.querySelectorAll<HTMLStyleElement>("style").forEach(style => {
      jobs.push(this.inlineStyleElement(style))
    })
    root.querySelectorAll<HTMLTemplateElement>("template").forEach(template => {
      jobs.push(this.inline(template.content))
    })
    await Promise.all(jobs)
  }

  private async resourceDataURL(value: string, base = runtimeDocumentBaseURL()) {
    if(value.startsWith("#") || /^data:/i.test(value)) return value
    const url = new URL(value, base)
    const fragment = url.hash
    url.hash = ""
    return await this.blobDataURL(await (await fetchOfflineResource(url.href)).blob()) + fragment
  }

  private async inlineResourceAttribute(element: Element, attribute: string) {
    const original = element.getAttribute(attribute)
    if(!original || /^data:/i.test(original)) return
    try {
      let data: string
      if(element.namespaceURI === "http://www.w3.org/2000/svg") {
        const response = await fetchOfflineResource(original)
        const blob = await response.blob()
        // A nested SVG may itself fetch external resources. Keep that case
        // explicit until its dependency graph can be bundled recursively.
        if(!/^image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon|vnd.microsoft.icon)$/i.test(blob.type)) {
          throw new Error("Offline export only embeds raster SVG image references. Use HTML format for nested SVG resources.")
        }
        data = await this.blobDataURL(blob) + new URL(original, runtimeDocumentBaseURL()).hash
      }
      else data = await this.resourceDataURL(original)
      element.setAttribute(originalURLAttribute(attribute), original)
      if(attribute === "xlink:href") element.setAttributeNS("http://www.w3.org/1999/xlink", attribute, data)
      else element.setAttribute(attribute, data)
    }
    catch(error) {
      throw new Error(`Could not inline ${original} for offline export: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async inlineSrcset(element: HTMLElement) {
    const original = element.getAttribute("srcset")
    if(!original) return
    // URLs may contain commas (notably data URLs). A candidate URL ends at
    // whitespace; only trailing commas or commas after descriptors separate it.
    const inlined: string[] = []
    let offset = 0
    while(offset < original.length) {
      while(/[\t\n\f\r ,]/.test(original[offset] ?? "") && offset < original.length) offset++
      const start = offset
      while(offset < original.length && !/[\t\n\f\r ]/.test(original[offset])) offset++
      let url = original.slice(start, offset)
      if(!url) break
      let descriptors = ""
      if(url.endsWith(",")) url = url.replace(/,+$/, "")
      else {
        const descriptorStart = offset
        let parentheses = 0
        while(offset < original.length) {
          const character = original[offset]
          if(character === "," && !parentheses) break
          if(character === "(") parentheses++
          if(character === ")") parentheses = Math.max(0, parentheses - 1)
          offset++
        }
        descriptors = original.slice(descriptorStart, offset).trim()
        offset++
      }
      inlined.push(`${await this.resourceDataURL(url)}${descriptors ? ` ${descriptors}` : ""}`)
    }
    element.setAttribute(originalURLAttribute("srcset"), original)
    element.setAttribute("srcset", inlined.join(", "))
  }

  private async inlineScript(script: HTMLScriptElement) {
    const original = script.getAttribute("src")
    const embedded = !!original && /^data:/i.test(original)
    try {
      const source = embedded ? dataURLText(original!) : original ? await (await fetchOfflineResource(original)).text() : script.textContent ?? ""
      if(source === null) throw new Error("Invalid embedded script")
      const type = script.type.trim().toLowerCase()
      if(!type || type === "module" || /^(?:text|application)\/(?:java|ecma)script$/.test(type)) {
        if(await hasOfflineModuleImports(source)) throw new Error("Offline export cannot bundle this module dependency graph. Use HTML format for this document.")
      }
      if(!original || embedded) return
      script.setAttribute(originalURLAttribute("src"), original)
      // Keep external script semantics and avoid HTML raw-text terminators in
      // JavaScript strings being interpreted as markup on reopening.
      script.src = await this.blobDataURL(new Blob([source], {type: "text/javascript"}))
      script.textContent = ""
    }
    catch(error) {
      throw new Error(`Could not inline ${original || "inline script"} for offline export: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async inlineStylesheet(link: HTMLLinkElement) {
    const original = link.getAttribute("href")
    if(!original) return
    try {
      const response = await fetchOfflineResource(original)
      const base = response.url || resolvedResourceURL(original)
      const css = await this.inlineCSS(await response.text(), base, new Set([base]))
      link.setAttribute(originalURLAttribute("href"), original)
      link.href = await this.blobDataURL(new Blob([css], {type: "text/css"}))
      // The embedded stylesheet has different bytes after its URLs are changed.
      if(link.hasAttribute("integrity")) {
        link.setAttribute(originalURLAttribute("integrity"), link.getAttribute("integrity")!)
        link.removeAttribute("integrity")
      }
    }
    catch(error) {
      throw new Error(`Could not inline stylesheet ${original} for offline export: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async inlineStyleAttribute(element: HTMLElement) {
    const original = element.getAttribute("style")
    if(!original) return
    const rewritten = await this.inlineCSS(original, runtimeDocumentBaseURL())
    if(rewritten === original) return
    element.setAttribute(originalURLAttribute("style"), original)
    element.setAttribute("style", rewritten)
  }

  private async inlineStyleElement(style: HTMLStyleElement) {
    const original = style.textContent ?? ""
    const rewritten = await this.inlineCSS(original, runtimeDocumentBaseURL())
    if(rewritten === original) return
    style.setAttribute(originalURLAttribute("text"), original)
    style.textContent = rewritten
  }

  private async inlineCSS(css: string, base: string, ancestors = new Set<string>()): Promise<string> {
    // Tokenization handles escapes, comments, quoted parentheses and modern
    // @import qualifiers without normalizing any unrelated authored CSS.
    const tokens = tokenizeCSS({css}).filter(token => ![TokenType.Whitespace, TokenType.Comment, TokenType.EOF].includes(token[0]))
    const replacements: Array<Promise<{start: number, end: number, value: string} | null>> = []
    // Token values are unescaped; quote them again for a CSS string.
    const cssURL = (value: string) => `url("${value.replace(/[\\"\n\r\f]/g, character => `\\${character.charCodeAt(0).toString(16)} `)}")`
    const functions: string[] = []
    for(let index = 0; index < tokens.length; index++) {
      let token = tokens[index]
      let end = token[3] + 1
      const previous = tokens[index - 1]
      const isImport = previous?.[0] === TokenType.AtKeyword && previous[4].value.toLowerCase() === "import"
      let value: string | undefined
      if(token[0] === TokenType.URL) value = token[4].value
      else if(token[0] === TokenType.Function && token[4].value.toLowerCase() === "url") {
        const argument = tokens[index + 1]
        const close = tokens[index + 2]
        if(argument?.[0] === TokenType.String && close?.[0] === TokenType.CloseParen) {
          value = argument[4].value
          end = close[3] + 1
          index += 2
        }
      }
      else if(token[0] === TokenType.String && (isImport || /^(?:-webkit-)?image-set$/.test(functions.at(-1) ?? ""))) {
        value = token[4].value
      }
      if(value !== undefined) {
        const start = token[2]
        const url = value
        replacements.push((async () => {
          if(!isImport) {
            const data = await this.resourceDataURL(url, base)
            // Data and fragment URLs stay as authored.
            return data === url ? null : {start, end, value: cssURL(data)}
          }
          const href = resolvedResourceURL(url, base)
          let imported = ""
          if(!ancestors.has(href)) {
            const response = await fetchOfflineResource(href)
            const redirected = response.url || href
            if(!ancestors.has(redirected)) {
              imported = await this.inlineCSS(await response.text(), redirected, new Set([...ancestors, href, redirected]))
            }
          }
          const data = await this.blobDataURL(new Blob([imported], {type: "text/css"}))
          return {start, end, value: cssURL(data)}
        })())
      }
      else if(token[0] === TokenType.Function) functions.push(token[4].value.toLowerCase())
      else if(token[0] === TokenType.OpenParen) functions.push("")
      else if(token[0] === TokenType.CloseParen) functions.pop()
    }
    const resolved = await Promise.all(replacements)
    let result = css
    resolved.reverse().forEach(replacement => {
      if(replacement) result = result.slice(0, replacement.start) + replacement.value + result.slice(replacement.end)
    })
    return result
  }
}
