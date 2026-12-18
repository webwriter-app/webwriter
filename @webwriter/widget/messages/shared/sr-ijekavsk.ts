import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Отказано.",
  notAllowed: "Отказано. Ово овдје више није дозвољено.",
  fileTooLarge: size => `Датотека је превелика. Највећа дозвољена величина је ${size}.`,
} satisfies Catalog<SharedMessages>
