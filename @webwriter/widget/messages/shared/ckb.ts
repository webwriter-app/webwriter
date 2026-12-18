import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "هەڵوەشێنرایەوە.",
  notAllowed: "هەڵوەشێنرایەوە. ئەمە چیتر لێرە ڕێگەپێدراو نییە.",
  fileTooLarge: size => `فایلەکە زۆر گەورەیە. گەورەترین قەبارە ${size} ـە.`,
} satisfies Catalog<SharedMessages>
