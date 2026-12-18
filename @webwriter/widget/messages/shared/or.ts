import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "ବାତିଲ କରାଯାଇଛି।",
  notAllowed: "ବାତିଲ କରାଯାଇଛି। ଏଠାରେ ଏହା ଆଉ ଅନୁମୋଦିତ ନୁହେଁ।",
  fileTooLarge: size => `ଫାଇଲଟି ବହୁତ ବଡ଼। ସର୍ବାଧିକ ଆକାର ${size}।`,
} satisfies Catalog<SharedMessages>
