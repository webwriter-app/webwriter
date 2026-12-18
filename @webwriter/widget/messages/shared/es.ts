import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Cancelado.",
  notAllowed: "Cancelado. Ya no se permite aquí.",
  fileTooLarge: size => `El archivo es demasiado grande. El tamaño máximo es de ${size}.`,
} satisfies Catalog<SharedMessages>
