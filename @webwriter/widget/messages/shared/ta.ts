import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "ரத்துசெய்யப்பட்டது.",
  notAllowed: "ரத்துசெய்யப்பட்டது. இங்கே இது இனி அனுமதிக்கப்படாது.",
  fileTooLarge: size => `கோப்பு மிகவும் பெரிதாக உள்ளது. அதிகபட்ச அளவு ${size}.`,
} satisfies Catalog<SharedMessages>
