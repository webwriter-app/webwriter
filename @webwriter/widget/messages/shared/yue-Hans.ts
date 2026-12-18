import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "已经取消。",
  notAllowed: "已经取消。呢度而家唔准咁做。",
  fileTooLarge: size => `档案太大。上限系 ${size}。`,
} satisfies Catalog<SharedMessages>
