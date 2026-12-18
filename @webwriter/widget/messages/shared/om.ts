import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Haqameera.",
  notAllowed: "Haqameera. Kun asitti ammas hin hayyamamu.",
  fileTooLarge: size => `Faayilichi baay’ee guddaadha. Hammichi guddaan hayyamamu ${size} dha.`,
} satisfies Catalog<SharedMessages>
