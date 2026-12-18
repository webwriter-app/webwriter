import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Geannuleerd.",
  notAllowed: "Geannuleerd. Dit is hier niet meer toegestaan.",
  fileTooLarge: size => `Het bestand is te groot. De maximale grootte is ${size}.`,
} satisfies Catalog<SharedMessages>
