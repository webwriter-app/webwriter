import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Anulat.",
  notAllowed: "Anulat. Acest lucru nu mai este permis aici.",
  fileTooLarge: size => `Fișierul este prea mare. Dimensiunea maximă este de ${size}.`,
} satisfies Catalog<SharedMessages>
