import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Wedi'i ganslo.",
  notAllowed: "Wedi'i ganslo. Nid yw hyn yn cael ei ganiatáu yma mwyach.",
  fileTooLarge: size => `Mae’r ffeil yn rhy fawr. Y maint mwyaf yw ${size}.`,
} satisfies Catalog<SharedMessages>
