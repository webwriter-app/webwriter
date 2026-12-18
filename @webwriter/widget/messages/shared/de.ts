import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Abgebrochen.",
  notAllowed: "Abgebrochen. Das ist hier nicht mehr erlaubt.",
  fileTooLarge: size => `Die Datei ist zu groß. Die Höchstgröße beträgt ${size}.`,
} satisfies Catalog<SharedMessages>
