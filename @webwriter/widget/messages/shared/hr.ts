import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Otkazano.",
  notAllowed: "Otkazano. Ovo ovdje više nije dopušteno.",
  fileTooLarge: size => `Datoteka je prevelika. Najveća dopuštena veličina je ${size}.`,
} satisfies Catalog<SharedMessages>
