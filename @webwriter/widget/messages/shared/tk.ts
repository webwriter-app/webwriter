import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Ýatyryldy.",
  notAllowed: "Ýatyryldy. Munuň üçin bu ýerde indi rugsat ýok.",
  fileTooLarge: size => `Faýl örän uly. Iň uly rugsat edilýän ölçeg ${size}.`,
} satisfies Catalog<SharedMessages>
