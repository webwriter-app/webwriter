export type ClipboardContent = {html: string, text: string}

/** Reads the first clipboard item offering the requested text flavor. */
export async function clipboardText(items: readonly ClipboardItem[], type: "text/html" | "text/plain") {
  const item = items.find(item => item.types.includes(type))
  return item ? (await item.getType(type)).text() : null
}

/** Prefer HTML after preparing it for the receiver, then read plain text. */
export async function readClipboardContent(clipboard: Clipboard, prepareHTML: (html: string) => Promise<string>): Promise<ClipboardContent> {
  const items = await clipboard.read()
  const rawHTML = await clipboardText(items, "text/html")
  const html = rawHTML === null ? "" : await prepareHTML(rawHTML)
  const text = html ? "" : await clipboardText(items, "text/plain") ?? ""
  return {html, text}
}

export function clipboardTransferContent(data: DataTransfer | null): ClipboardContent {
  return {html: data?.getData("text/html") ?? "", text: data?.getData("text/plain") ?? ""}
}

export function writeClipboardTransfer(data: DataTransfer | null, html: string, text: string) {
  if(!data) return
  data.setData("text/html", html)
  data.setData("text/plain", text)
}

export function createClipboardItem({html, text}: ClipboardContent) {
  return new ClipboardItem({"text/plain": text, "text/html": html})
}

/** Build plain-text clipboard content without invoking the HTML parser. */
export function plainTextClipboardFragment(owner: Document, text: string) {
  const fragment = owner.createDocumentFragment()
  const lines = text.replace(/\r\n?/g, "\n").split("\n")
  lines.forEach((line, index) => {
    if(index) fragment.append(owner.createElement("br"))
    if(line) fragment.append(owner.createTextNode(line))
  })
  return fragment
}
