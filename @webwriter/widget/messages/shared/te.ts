import type {Catalog} from "../../messages.js"
import type {SharedMessages} from "./index.js"

export default {
  cancelled: "రద్దు చేయబడింది.",
  notAllowed: "రద్దు చేయబడింది. ఇక్కడ ఇది ఇకపై అనుమతించబడదు.",
  fileTooLarge: size => `ఫైల్ చాలా పెద్దది. గరిష్ఠ పరిమాణం ${size}.`,
} satisfies Catalog<SharedMessages>
