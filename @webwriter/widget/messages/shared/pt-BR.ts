import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Cancelado.",
  notAllowed: "Cancelado. Isso não é mais permitido aqui.",
  fileTooLarge: size => `O arquivo é muito grande. O tamanho máximo é de ${size}.`,
} satisfies Catalog<SharedMessages>
