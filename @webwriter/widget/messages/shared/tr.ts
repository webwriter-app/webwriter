import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "İptal edildi.",
  notAllowed: "İptal edildi. Buna artık burada izin verilmiyor.",
  fileTooLarge: size => `Dosya çok büyük. En büyük dosya boyutu ${size}.`,
} satisfies Catalog<SharedMessages>
