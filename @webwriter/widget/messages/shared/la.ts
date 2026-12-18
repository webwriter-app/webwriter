import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Omissum est.",
  notAllowed: "Omissum est. Hoc hic iam non licet.",
  fileTooLarge: size => `Fasciculus nimis magnus est. Magnitudo maxima est ${size}.`,
} satisfies Catalog<SharedMessages>
