import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Ezeztatu da.",
  notAllowed: "Ezeztatu da. Hemen ez dago onartuta jada.",
  fileTooLarge: size => `Fitxategia handiegia da. Gehieneko tamaina ${size} da.`,
} satisfies Catalog<SharedMessages>
