import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Gekanselleer.",
  notAllowed: "Gekanselleer. Dit word nie meer hier toegelaat nie.",
  fileTooLarge: size => `Die lêer is te groot. Die limiet is ${size}.`,
} satisfies Catalog<SharedMessages>
