import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Megszakítva.",
  notAllowed: "Megszakítva. Ez itt már nem engedélyezett.",
  fileTooLarge: size => `A fájl túl nagy. A legnagyobb megengedett méret ${size}.`,
} satisfies Catalog<SharedMessages>
