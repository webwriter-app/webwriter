import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Yu rausim.",
  notAllowed: "Yu rausim. Em i no inap mekim long hia nau.",
  fileTooLarge: size => `Fail i bikpela tumas. Em i no ken winim ${size}.`,
} satisfies Catalog<SharedMessages>
