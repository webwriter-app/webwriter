import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Hate betalkirin.",
  notAllowed: "Hate betalkirin. Êdî li vir destûr tune ye.",
  fileTooLarge: size => `Pel pir mezin e. Mezinahiya herî zêde ${size} e.`,
} satisfies Catalog<SharedMessages>
