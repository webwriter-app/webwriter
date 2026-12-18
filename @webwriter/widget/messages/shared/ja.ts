import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "キャンセルしました。",
  notAllowed: "キャンセルしました。ここでは、この操作はできなくなりました。",
  fileTooLarge: size => `ファイルが大きすぎます。上限は ${size} です。`,
} satisfies Catalog<SharedMessages>
