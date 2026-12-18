import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "لغو شد.",
  notAllowed: "لغو شد. این کار دیگر در اینجا مجاز نیست.",
  fileTooLarge: size => `فایل خیلی بزرگ است. حداکثر اندازه ${size} است.`,
} satisfies Catalog<SharedMessages>
