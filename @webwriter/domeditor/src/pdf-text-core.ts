/**
 * The text of a PDF, page by page, with pdf.js. The browser runs it in a
 * worker (pdf-text-worker.ts); the evaluations run it in Node.
 */
type PdfJs = Pick<typeof import("pdfjs-dist"), "getDocument">

export type PdfText = {text: string, pages: number}

/** At most `maximum` characters of the PDF's text, each page under its number. */
export async function extractPdfText(pdfjs: PdfJs, data: Uint8Array, maximum = 200_000): Promise<PdfText> {
  // Text extraction needs no font rendering. (pdf.js 6 evaluates no code at all.)
  const task = pdfjs.getDocument({data, disableFontFace: true})
  try {
    const document = await task.promise
    const pages: string[] = []
    let length = 0
    for(let number = 1; number <= document.numPages && length < maximum; number++) {
      const page = await document.getPage(number)
      const content = await page.getTextContent()
      const text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("")
        .replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").trim()
      page.cleanup()
      if(text) {
        pages.push(`Page ${number}\n${text}`)
        length += text.length
      }
    }
    return {text: pages.join("\n\n").slice(0, maximum), pages: document.numPages}
  }
  finally { await task.destroy() }
}

/** The bytes of a data URL, or of the PDF's base64 text. */
export function pdfBytes(data: string) {
  const base64 = data.startsWith("data:") ? data.slice(data.indexOf(",") + 1) : data
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0))
}
