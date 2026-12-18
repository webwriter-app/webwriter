import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Imeghairiwa.",
  notAllowed: "Imeghairiwa. Hii hairuhusiwi tena hapa.",
  fileTooLarge: size => `Faili ni kubwa mno. Ukubwa wa juu unaoruhusiwa ni ${size}.`,
} satisfies Catalog<SharedMessages>
