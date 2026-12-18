import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Annullato.",
  notAllowed: "Annullato. Qui non è più consentito.",
  fileTooLarge: size => `Il file è troppo grande. La dimensione massima è di ${size}.`,
} satisfies Catalog<SharedMessages>
