import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "Ακυρώθηκε.",
  notAllowed: "Ακυρώθηκε. Αυτό δεν επιτρέπεται πλέον εδώ.",
  fileTooLarge: size => `Το αρχείο είναι πολύ μεγάλο. Το μέγιστο μέγεθος είναι ${size}.`,
} satisfies Catalog<SharedMessages>
