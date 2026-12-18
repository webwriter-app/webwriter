import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "منسوخ کر دیا گیا۔",
  notAllowed: "منسوخ کر دیا گیا۔ اب یہاں اس کی اجازت نہیں ہے۔",
  fileTooLarge: size => `فائل بہت بڑی ہے۔ زیادہ سے زیادہ حجم ${size} ہے۔`,
} satisfies Catalog<SharedMessages>
