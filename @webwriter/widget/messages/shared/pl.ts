import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Anulowano.",
  notAllowed: "Anulowano. To nie jest już tutaj dozwolone.",
  fileTooLarge: size => `Plik jest za duży. Maksymalny rozmiar to ${size}.`,
} satisfies Catalog<SharedMessages>
