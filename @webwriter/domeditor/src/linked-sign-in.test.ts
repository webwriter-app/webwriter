// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import {cloudServiceApi, linkedSignInError, linkedSignInFor} from "./linked-sign-in"
import type {CloudService} from "./cloud-services"

const oidc = {issuer: "http://localhost:8080/realms/edumix", clientId: "webwriter"}
const session = {
  kind: "webwriter-cloud-service", version: 1, authentication: "bearer", oidc,
  apiBaseUrl: "http://localhost:3000/api", collaborationUrl: "ws://localhost:3000", adminUrl: "http://localhost:3000/admin",
  capabilities: ["documents"], user: null,
}
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: {"Content-Type": "application/json"},
})
const api = "http://localhost:3000/api"

describe("signing in for a document link", () => {
  it("offers the identity provider of a service it does not know yet, asking its session without credentials", async () => {
    const fetch = vi.fn().mockResolvedValue(response(session))
    const needed = await linkedSignInFor(api, [], {fetchImplementation: fetch})
    expect(needed).toMatchObject({host: "localhost:8080", service: {type: "url", url: api, username: "", oidc}})
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][0]).toBe(`${api}/session`)
    expect(fetch.mock.calls[0][1]).toMatchObject({credentials: "omit"})
    expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined()
  })

  it("keeps a known service, also the edumix preset, and skips the question when it knows the provider", async () => {
    const known: CloudService = {id: "edumix", type: "url", url: "http://localhost:3000", username: "", oidc}
    const fetch = vi.fn()
    await expect(linkedSignInFor(api, [known], {fetchImplementation: fetch})).resolves.toEqual({service: known, host: "localhost:8080"})
    expect(fetch).not.toHaveBeenCalled()
    const expired = {...known, accessToken: "old", expiresAt: 1000}
    await expect(linkedSignInFor(api, [expired], {fetchImplementation: fetch, now: 2000})).resolves.toMatchObject({service: {id: "edumix"}})
  })

  it("offers nothing for a service with a token, one without sign-in, one with a password or one that does not answer", async () => {
    const signedIn: CloudService = {id: "a", type: "url", url: api, username: "", oidc, accessToken: "t", expiresAt: 5000}
    await expect(linkedSignInFor(api, [signedIn], {now: 1000})).resolves.toBeNull()
    const open: CloudService = {id: "b", type: "url", url: api, username: "", authentication: "none"}
    await expect(linkedSignInFor(api, [open])).resolves.toBeNull()
    const password = vi.fn().mockResolvedValue(response({...session, oidc: undefined, signInUrl: `${api}/sign-in`}))
    await expect(linkedSignInFor(api, [], {fetchImplementation: password})).resolves.toBeNull()
    const down = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"))
    await expect(linkedSignInFor(api, [], {fetchImplementation: down})).resolves.toBeNull()
  })

  it("names a blocked sign-in window", () => {
    expect(linkedSignInError(new Error("Attempted to navigate on a disposed window"))).toContain("Allow pop-ups")
    expect(linkedSignInError(new Error("Token request failed"))).toBe("Token request failed")
    expect(cloudServiceApi({id: "x", type: "url", url: "https://edumix.eu/", username: ""})).toBe("https://edumix.eu/api")
  })
})
