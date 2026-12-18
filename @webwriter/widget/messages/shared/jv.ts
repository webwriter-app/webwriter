import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Dibatalake.",
  notAllowed: "Dibatalake. Iki ora diidini maneh ing kene.",
  fileTooLarge: size => `Berkas kegedhèn. Ukuran paling gedhé yaiku ${size}.`,
} satisfies Catalog<SharedMessages>
