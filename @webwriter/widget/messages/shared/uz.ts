import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Bekor qilindi.",
  notAllowed: "Bekor qilindi. Bunga endi bu yerda ruxsat yo‘q.",
  fileTooLarge: size => `Fayl juda katta. Ruxsat etilgan eng katta hajm ${size}.`,
} satisfies Catalog<SharedMessages>
