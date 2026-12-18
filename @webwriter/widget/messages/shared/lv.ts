import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Atcelts.",
  notAllowed: "Atcelts. Šeit tas vairs nav atļauts.",
  fileTooLarge: size => `Fails ir pārāk liels. Maksimālais izmērs ir ${size}.`,
} satisfies Catalog<SharedMessages>
