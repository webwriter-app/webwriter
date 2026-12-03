/** Native popup attachment with flipping and a full-width positioning area
 * when neither inline alignment fits. The anchor utility installs the tries. */
export function popupAnchorCSS(gap = 4) {
  return `inset:auto;position-area:bottom span-right;justify-self:start;align-self:start;margin:${gap}px 0;
    max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px);
    position-try-fallbacks:flip-block,flip-inline,flip-block flip-inline,--ww-ui-popup-below,--ww-ui-popup-above;
    position-visibility:anchors-visible;`
}

export type FixedPopupPosition = {left: number, top: number}

/** Measures the border join after native positioning has finished. */
export function popupJoinGeometry(trigger: DOMRectReadOnly, popup: DOMRectReadOnly,
  {radius = "0.35rem", overlap = 1, edgeTolerance = .5} = {}) {
  const sameEdge = (actual: number, expected: number) => actual === expected || Math.abs(actual - expected) < edgeTolerance
  const below = Math.abs(popup.top - trigger.bottom + overlap) < .5
  if(!below && !sameEdge(popup.bottom, trigger.top + overlap)) return null
  const leftAligned = sameEdge(popup.left, trigger.left)
  const rightAligned = sameEdge(popup.right, trigger.right)
  return {
    placement: below ? "below" : "above",
    left: trigger.left - popup.left,
    width: trigger.width - 2,
    borderRadius: below
      ? `${leftAligned ? "0" : radius} ${rightAligned ? "0" : radius} ${radius} ${radius}`
      : `${radius} ${radius} ${rightAligned ? "0" : radius} ${leftAligned ? "0" : radius}`,
  }
}

/** Match the ribbon buttons' shared border after a popup has been positioned. */
export function connectPopup(trigger: HTMLElement, popup: HTMLElement, radius = ".35rem", overlap = 1) {
  const join = popupJoinGeometry(trigger.getBoundingClientRect(), popup.getBoundingClientRect(), {radius, overlap})
  if(!join) {
    trigger.removeAttribute("data-connected")
    popup.removeAttribute("data-connected")
    return
  }
  trigger.setAttribute("data-connected", join.placement)
  popup.setAttribute("data-connected", join.placement)
  popup.style.setProperty("--popup-join-left", `${join.left}px`)
  popup.style.setProperty("--popup-join-width", `${Math.max(0, join.width)}px`)
  popup.style.setProperty("--popup-border-radius", join.borderRadius)
}

/** Place a fixed popup beside its trigger, keeping its origin inside the viewport. */
export function fixedPopupPosition(
  trigger: Pick<DOMRectReadOnly, "left" | "top" | "bottom">,
  popup: Pick<DOMRectReadOnly, "width" | "height">,
  viewport: {width: number, height: number},
  margin = 8,
  gap = 4,
  preferredSide: "below" | "above" = "below",
): FixedPopupPosition {
  const left = Math.min(
    Math.max(margin, trigger.left),
    Math.max(margin, viewport.width - popup.width - margin),
  )
  const below = trigger.bottom + gap
  const above = trigger.top - popup.height - gap
  const fitsBelow = below + popup.height <= viewport.height - margin
  const placeAbove = !fitsBelow || (preferredSide === "above" && above >= margin)
  const top = placeAbove ? Math.max(margin, above) : below
  return {left, top}
}
