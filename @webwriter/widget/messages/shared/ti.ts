import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "ተሰሪዙ።",
  notAllowed: "ተሰሪዙ። እዚ ኣብዚ ደሓር ኣይፍቀድን።",
  fileTooLarge: size => `እቲ ፋይል ኣዝዩ ዓቢ እዩ። እቲ ዝለዓለ መጠን ${size} እዩ።`,
} satisfies Catalog<SharedMessages>
