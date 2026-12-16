import {unsafeSVG} from "lit/directives/unsafe-svg.js"
import arrowRight from "@tabler/icons/outline/arrow-right.svg?raw"
import arrowBigRight from "@tabler/icons/outline/arrow-big-right.svg?raw"
import arrowRotaryRight from "@tabler/icons/outline/arrow-rotary-right.svg?raw"
import plus from "@tabler/icons/outline/plus.svg?raw"
import trash from "@tabler/icons/outline/trash.svg?raw"
import vector from "@tabler/icons/outline/vector.svg?raw"
import polygon from "@tabler/icons/outline/polygon.svg?raw"
import vectorBezier from "@tabler/icons/outline/vector-bezier.svg?raw"
import rectangle from "@tabler/icons/outline/rectangle.svg?raw"
import scribble from "@tabler/icons/outline/scribble.svg?raw"
import x from "@tabler/icons/outline/x.svg?raw"

/** Standalone keyboards share these icons without loading the authoring ribbon. */
export const keyboardIcons = {
  ArrowRight: arrowRight,
  ArrowBigRight: arrowBigRight,
  ArrowRotaryRight: arrowRotaryRight,
  Plus: plus,
  Delete: trash,
  Graphic: vector,
  Lines: polygon,
  Curves: vectorBezier,
  Geometry: rectangle,
  Freehand: scribble,
  Reject: x,
}

export const keyboardIcon = (label: keyof typeof keyboardIcons) => unsafeSVG(keyboardIcons[label])
