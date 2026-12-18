import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Anuluar.",
  notAllowed: "Anuluar. Kjo nuk lejohet më këtu.",
  fileTooLarge: size => `Skedari është shumë i madh. Madhësia maksimale është ${size}.`,
} satisfies Catalog<SharedMessages>
