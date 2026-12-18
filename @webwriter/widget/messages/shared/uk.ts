import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Скасовано.",
  notAllowed: "Скасовано. Тут це більше не дозволено.",
  fileTooLarge: size => `Файл завеликий. Максимальний розмір — ${size}.`,
} satisfies Catalog<SharedMessages>
