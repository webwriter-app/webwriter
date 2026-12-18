import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "An soke.",
  notAllowed: "An soke. Ba a ƙara yarda da wannan a nan ba.",
  fileTooLarge: size => `Fayil ɗin ya yi girma sosai. Iyakar girman fayil ita ce ${size}.`,
} satisfies Catalog<SharedMessages>
