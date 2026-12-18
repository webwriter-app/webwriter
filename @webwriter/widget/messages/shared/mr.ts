import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "रद्द केले.",
  notAllowed: "रद्द केले. येथे आता हे करण्यास परवानगी नाही.",
  fileTooLarge: size => `फाइल खूप मोठी आहे. कमाल आकार ${size} आहे.`,
} satisfies Catalog<SharedMessages>
