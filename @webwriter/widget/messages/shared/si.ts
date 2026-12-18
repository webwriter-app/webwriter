import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "අවලංගු කරන ලදී.",
  notAllowed: "අවලංගු කරන ලදී. මෙහි මෙය තවදුරටත් අවසර නැත.",
  fileTooLarge: size => `ගොනුව ඉතා විශාලයි. උපරිම ප්‍රමාණය ${size} වේ.`,
} satisfies Catalog<SharedMessages>
