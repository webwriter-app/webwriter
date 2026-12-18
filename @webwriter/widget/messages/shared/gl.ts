import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Cancelado.",
  notAllowed: "Cancelado. Isto xa non está permitido aquí.",
  fileTooLarge: size => `O ficheiro é demasiado grande. O tamaño máximo é de ${size}.`,
} satisfies Catalog<SharedMessages>
