export type FreeLayoutItem = HTMLElement | SVGSVGElement
type Point = {x: number, y: number}

export const freeLayoutItemGap = 24

export function isFreeLayoutItem(element: Element): element is FreeLayoutItem {
  return element instanceof HTMLElement || element instanceof SVGSVGElement
}

export function placeFreeLayoutItem(item: FreeLayoutItem, {x, y}: Point, inheritedWidth?: string, nonParagraphWidth?: number) {
  const {style} = item
  style.position = "absolute"
  style.left = `${x}px`
  style.top = `${y}px`
  style.right = style.bottom = "auto"
  if(!style.width && inheritedWidth) style.width = inheritedWidth
  if(!item.matches("p:not([is])")) {
    if(!style.width) style.width = "320px"
    if(nonParagraphWidth !== undefined) style.width = `${nonParagraphWidth}px`
  }
}

/** Shift a group by the delta from the center of its rendered border boxes. */
export function centerFreeLayoutItems(items: readonly Element[], offsetAt: (center: Point) => Point) {
  if(!items.length) return
  const rects = items.map(item => item.getBoundingClientRect())
  const {x, y} = offsetAt({
    x: (Math.min(...rects.map(rect => rect.left)) + Math.max(...rects.map(rect => rect.right))) / 2,
    y: (Math.min(...rects.map(rect => rect.top)) + Math.max(...rects.map(rect => rect.bottom))) / 2,
  })
  for(const item of items) if(isFreeLayoutItem(item)) {
    item.style.left = `${parseFloat(item.style.left) + x}px`
    item.style.top = `${parseFloat(item.style.top) + y}px`
  }
}
