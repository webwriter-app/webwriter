import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Annulé.",
  notAllowed: "Annulé. Ce n’est plus autorisé ici.",
  fileTooLarge: size => `Le fichier est trop volumineux. La taille maximale est de ${size}.`,
} satisfies Catalog<SharedMessages>
