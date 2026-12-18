import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Cancel·lat.",
  notAllowed: "Cancel·lat. Ja no es permet aquí.",
  fileTooLarge: size => `El fitxer és massa gran. La mida màxima és de ${size}.`,
} satisfies Catalog<SharedMessages>
