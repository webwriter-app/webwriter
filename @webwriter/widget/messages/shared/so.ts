import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Waa la joojiyay.",
  notAllowed: "Waa la joojiyay. Tan halkan mar dambe lama oggola.",
  fileTooLarge: size => `Faylku aad buu u weyn yahay. Cabbirka ugu badan waa ${size}.`,
} satisfies Catalog<SharedMessages>
