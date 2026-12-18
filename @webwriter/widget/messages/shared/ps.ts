import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "لغوه شو.",
  notAllowed: "لغوه شو. دا دلته نور اجازه نلري.",
  fileTooLarge: size => `دوتنه ډېره لویه ده. تر ټولو لوی منل شوی حجم ${size} دی.`,
} satisfies Catalog<SharedMessages>
