import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Cealaithe.",
  notAllowed: "Cealaithe. Níl sé seo ceadaithe anseo a thuilleadh.",
  fileTooLarge: size => `Tá an comhad rómhór. Is é ${size} an t-uasmhéid.`,
} satisfies Catalog<SharedMessages>
