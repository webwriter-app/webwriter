import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Otkazano.",
  notAllowed: "Otkazano. Ovo ovdje više nije dozvoljeno.",
  fileTooLarge: size => `Datoteka je prevelika. Najveća dozvoljena veličina je ${size}.`,
} satisfies Catalog<SharedMessages>
