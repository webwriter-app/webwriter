import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Kinansela.",
  notAllowed: "Kinansela. Hindi na ito pinapayagan dito.",
  fileTooLarge: size => `Masyadong malaki ang file. Ang maximum na laki ay ${size}.`,
} satisfies Catalog<SharedMessages>
