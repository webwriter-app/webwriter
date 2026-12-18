import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "ပယ်ဖျက်လိုက်ပါပြီ။",
  notAllowed: "ပယ်ဖျက်လိုက်ပါပြီ။ ဤနေရာတွင် ၎င်းကို ဆက်၍ ခွင့်မပြုတော့ပါ။",
  fileTooLarge: size => `ဖိုင်ကြီးလွန်းနေသည်။ အများဆုံး အရွယ်အစားမှာ ${size} ဖြစ်သည်။`,
} satisfies Catalog<SharedMessages>
