import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "ਰੱਦ ਕੀਤਾ ਗਿਆ।",
  notAllowed: "ਰੱਦ ਕੀਤਾ ਗਿਆ। ਇੱਥੇ ਹੁਣ ਇਸ ਦੀ ਇਜਾਜ਼ਤ ਨਹੀਂ ਹੈ।",
  fileTooLarge: size => `ਫ਼ਾਈਲ ਬਹੁਤ ਵੱਡੀ ਹੈ। ਵੱਧ ਤੋਂ ਵੱਧ ਆਕਾਰ ${size} ਹੈ।`,
} satisfies Catalog<SharedMessages>
