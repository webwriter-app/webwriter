import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Չեղարկվեց։",
  notAllowed: "Չեղարկվեց։ Սա այստեղ այլևս թույլատրված չէ։",
  fileTooLarge: size => `Ֆայլը չափազանց մեծ է։ Առավելագույն չափը ${size} է։`,
} satisfies Catalog<SharedMessages>
