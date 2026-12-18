import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Atšaukta.",
  notAllowed: "Atšaukta. Čia to daugiau daryti negalima.",
  fileTooLarge: size => `Failas per didelis. Didžiausias leidžiamas dydis yra ${size}.`,
} satisfies Catalog<SharedMessages>
