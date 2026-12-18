import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "تم الإلغاء.",
  notAllowed: "تم الإلغاء. لم يعد هذا مسموحًا هنا.",
  fileTooLarge: size => `الملف كبير جدًا. الحد الأقصى هو ${size}.`,
} satisfies Catalog<SharedMessages>
