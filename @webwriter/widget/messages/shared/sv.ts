import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Avbrutet.",
  notAllowed: "Avbrutet. Det här är inte längre tillåtet här.",
  fileTooLarge: size => `Filen är för stor. Den största tillåtna storleken är ${size}.`,
} satisfies Catalog<SharedMessages>
