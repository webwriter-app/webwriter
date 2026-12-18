import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Болиулсан.",
  notAllowed: "Болиулсан. Энд үүнийг хийхийг больж зөвшөөрөхгүй.",
  fileTooLarge: size => `Файл хэт том байна. Зөвшөөрөгдөх дээд хэмжээ нь ${size}.`,
} satisfies Catalog<SharedMessages>
