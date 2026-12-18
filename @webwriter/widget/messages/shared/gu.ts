import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "રદ કર્યું.",
  notAllowed: "રદ કર્યું. અહીં હવે આની મંજૂરી નથી.",
  fileTooLarge: size => `ફાઇલ ખૂબ મોટી છે. મહત્તમ કદ ${size} છે.`,
} satisfies Catalog<SharedMessages>
