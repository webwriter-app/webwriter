import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Ofgebrach.",
  notAllowed: "Ofgebrach. Dat ass hei net méi erlaabt.",
  fileTooLarge: size => `De Fichier ass ze grouss. Déi maximal Gréisst ass ${size}.`,
} satisfies Catalog<SharedMessages>
