import {createLayoutPrimitive} from "./document-layout"
import {parseAIFragment} from "./ai-document-validation"

/** Build the native carousel structure from separately supplied slide contents.
 * Parse each source against its slide so HTML errors stay visible to authors. */
export function slideDeckFragment(contents: readonly string[], doc: Document = document) {
  const inert = doc.implementation.createHTMLDocument("")
  const fragment = inert.createDocumentFragment()
  const viewport = createLayoutPrimitive(inert, "viewport")
  for(const html of contents) {
    const slide = createLayoutPrimitive(inert, "slide")
    slide.append(parseAIFragment(html, slide))
    viewport.append(slide)
  }
  fragment.append(viewport)
  return fragment
}
