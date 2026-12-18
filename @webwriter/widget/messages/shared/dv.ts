import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "ކެންސަލް ކުރެވުނު.",
  notAllowed: "ކެންސަލް ކުރެވުނު. މިތަނުގައި މިކަން އިތުރަށް ހުއްދަ ނުވެއެވެ.",
  fileTooLarge: size => `ފައިލު މާ ބޮޑުވެއްޖެ. އެންމެ ބޮޑު ސައިޒަކީ ${size} އެވެ.`,
} satisfies Catalog<SharedMessages>
