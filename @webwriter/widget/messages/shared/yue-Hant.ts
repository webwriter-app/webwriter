import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "已經取消。",
  notAllowed: "已經取消。呢度而家唔准咁做。",
  fileTooLarge: size => `檔案太大。上限係 ${size}。`,
} satisfies Catalog<SharedMessages>
