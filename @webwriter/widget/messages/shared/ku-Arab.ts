import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "هاتە بەتالکرن.",
  notAllowed: "هاتە بەتالکرن. ئێدی ل ڤێرێ مفا نینە.",
  fileTooLarge: size => `پەڕگەکە زۆر گەورەیە. گەورەترین قەبارە ${size} ـە.`,
} satisfies Catalog<SharedMessages>
