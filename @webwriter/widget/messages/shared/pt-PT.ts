import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Cancelado.",
  notAllowed: "Cancelado. Já não é permitido aqui.",
  fileTooLarge: size => `O ficheiro é demasiado grande. O tamanho máximo é de ${size}.`,
} satisfies Catalog<SharedMessages>
