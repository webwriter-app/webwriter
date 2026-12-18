import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "បានបោះបង់។",
  notAllowed: "បានបោះបង់។ មិនអនុញ្ញាតឱ្យធ្វើបែបនេះនៅទីនេះទៀតទេ។",
  fileTooLarge: size => `ឯកសារធំពេក។ ទំហំអតិបរមាគឺ ${size}។`,
} satisfies Catalog<SharedMessages>
