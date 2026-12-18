import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Ikkanċellat.",
  notAllowed: "Ikkanċellat. Dan m'għadux permess hawn.",
  fileTooLarge: size => `Il-fajl huwa kbir wisq. Id-daqs massimu huwa ${size}.`,
} satisfies Catalog<SharedMessages>
