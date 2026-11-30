import {CloudProviderSignIn, connectCloudService} from "./backend-client"
import {cloudServiceExpired, type CloudOIDC, type CloudService} from "./cloud-services"

// Opening a document link (`?open=<apiBaseUrl>/documents/<id>`) of a cloud
// service WebWriter is not signed in to. A service that signs in on an
// identity provider (edumix: Keycloak) can be signed in right there: the
// editor asks once, and the click opens the provider's sign-in window, which
// a browser allows only inside a click. Services with a password, and
// services WebWriter cannot reach, still go through Settings.

/** A sign-in that would let WebWriter open the link: the service with its provider, and the provider's host to name. */
export type LinkedSignIn = {service: CloudService & {oidc: CloudOIDC}, host: string}

/** The API base a service answers under, as a link names it. */
export const cloudServiceApi = (service: CloudService) => {
  const base = service.url.replace(/\/$/, "")
  return base.endsWith("/api") ? base : `${base}/api`
}

/**
 * The sign-in a link to `apiBaseUrl` needs, or null when there is none to
 * offer: the service is unknown and does not answer, needs no sign-in, still
 * has a token, or signs in with a password. A known service keeps its id, so
 * its stored settings are updated rather than duplicated.
 */
export async function linkedSignInFor(apiBaseUrl: string, services: readonly CloudService[],
  options: {fetchImplementation?: typeof fetch, signal?: AbortSignal, now?: number} = {}): Promise<LinkedSignIn | null> {
  const known = services.find(service => cloudServiceApi(service) === apiBaseUrl)
  const service: CloudService = known ?? {id: crypto.randomUUID(), type: "url", url: apiBaseUrl, username: ""}
  if(service.authentication === "none") return null
  if(service.accessToken && !cloudServiceExpired(service, options.now)) return null
  let oidc = service.oidc
  if(!oidc) {
    try {
      // The session tells how to sign in; with a password ("") it never sends one.
      await connectCloudService(service, {password: "", signal: options.signal, fetchImplementation: options.fetchImplementation})
      return null
    }
    catch(error) {
      if(!(error instanceof CloudProviderSignIn)) return null
      oidc = error.oidc
    }
  }
  return {service: {...service, oidc}, host: new URL(oidc.issuer).host}
}

/** Words for a sign-in that failed: a blocked window is the usual cause. */
export function linkedSignInError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /disposed window|popup|window/i.test(message)
    ? "The sign-in window could not open. Allow pop-ups for WebWriter and try again."
    : message || "Signing in failed."
}
