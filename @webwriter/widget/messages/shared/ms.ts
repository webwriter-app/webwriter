import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Dibatalkan.",
  notAllowed: "Dibatalkan. Perkara ini tidak lagi dibenarkan di sini.",
  fileTooLarge: size => `Fail terlalu besar. Saiz maksimum ialah ${size}.`,
} satisfies Catalog<SharedMessages>
