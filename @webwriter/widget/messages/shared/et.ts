import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Tühistatud.",
  notAllowed: "Tühistatud. Siin pole see enam lubatud.",
  fileTooLarge: size => `Fail on liiga suur. Suurim lubatud maht on ${size}.`,
} satisfies Catalog<SharedMessages>
