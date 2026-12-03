import {UserManager} from "oidc-client-ts"
import {language, languageDirection, loadInterfaceTranslations, t} from "./site-language"

// Runs in the sign-in window (cloud-sign-in.ts) after the identity provider returns: hands the
// response to the editor that opened the window, which exchanges the code. The settings below
// are unused here; oidc-client-ts only needs them to construct its manager.
const message = document.getElementById("message")
let messageSource = "Finishing sign-in…"
function localize() {
  const locale = language()
  document.documentElement.lang = locale
  document.documentElement.dir = languageDirection(locale)
  document.title = t("WebWriter sign-in")
  if(message) message.textContent = t(messageSource)
}
localize()
void loadInterfaceTranslations()?.then(localize)

new UserManager({authority: location.origin, client_id: "sign-in-callback", redirect_uri: location.href})
  .signinPopupCallback()
  .catch(() => {
    messageSource = "Sign-in could not reach WebWriter. Close this window and sign in again from WebWriter's settings."
    localize()
  })
