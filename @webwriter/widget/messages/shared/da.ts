import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Annulleret.",
  notAllowed: "Annulleret. Det er ikke længere tilladt her.",
  fileTooLarge: size => `Filen er for stor. Den maksimale størrelse er ${size}.`,
} satisfies Catalog<SharedMessages>
