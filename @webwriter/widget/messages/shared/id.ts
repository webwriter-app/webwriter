import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Dibatalkan.",
  notAllowed: "Dibatalkan. Hal ini tidak diizinkan lagi di sini.",
  fileTooLarge: size => `Berkas terlalu besar. Ukuran maksimum adalah ${size}.`,
} satisfies Catalog<SharedMessages>
