import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Бас тартылды.",
  notAllowed: "Бас тартылды. Бұған енді мұнда рұқсат жоқ.",
  fileTooLarge: size => `Файл тым үлкен. Ең үлкен рұқсат етілген өлшем — ${size}.`,
} satisfies Catalog<SharedMessages>
