import {decodeLiveBytes, encodeLiveBytes} from "./live-peer"

// The code never travels over the signaling connection. The relay holds
// only an opaque lookup and an authenticated, encrypted learner link.
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
export const newJoinCode = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => alphabet[n % 32]).join("")
export const formatJoinCode = (code: string) => code.match(/.{4}/g)?.join("-") ?? code

export function signalingURL(origin: string) {
  const url = new URL("/live-signaling", origin)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  return url
}

async function invitationKey(input: string) {
  const code = input.toUpperCase().replace(/[-\s]/g, "")
  if(code.length !== 16 || [...code].some(c => !alphabet.includes(c))) throw new Error("Check the session code.")
  const digest = async (label: string) => new Uint8Array(await crypto.subtle.digest("SHA-256",
    new TextEncoder().encode(`webwriter-live-${label}:${code}`)))
  const key = await crypto.subtle.importKey("raw", await digest("key"), "AES-GCM", false, ["encrypt", "decrypt"])
  return {key, lookup: encodeLiveBytes(await digest("lookup"))}
}

export type LearnerInvitation = {id: string, hostPublicKey: string, secret: string}

export async function sealInvitation(code: string, invitation: LearnerInvitation) {
  const {lookup, key} = await invitationKey(code)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt({name: "AES-GCM", iv}, key, new TextEncoder().encode(JSON.stringify(invitation)))
  return {lookup, ciphertext: encodeLiveBytes(new Uint8Array([...iv, ...new Uint8Array(sealed)]))}
}

export async function openInvitation(code: string, fetchInvitation: (lookup: string) => Promise<string>): Promise<LearnerInvitation> {
  const {lookup, key} = await invitationKey(code)
  const payload = decodeLiveBytes(await fetchInvitation(lookup))
  const plain = await crypto.subtle.decrypt({name: "AES-GCM", iv: payload.slice(0, 12)}, key, payload.slice(12))
  return JSON.parse(new TextDecoder().decode(plain))
}

export function lookupInvitation(endpoint: URL, lookup: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(endpoint)
    const timeout = setTimeout(() => socket.close(), 8000)
    socket.onopen = () => socket.send(JSON.stringify({type: "lookup", lookup}))
    socket.onmessage = event => {
      try {
        const {ciphertext} = JSON.parse(String(event.data))
        if(typeof ciphertext === "string" && ciphertext.length <= 1024) resolve(ciphertext)
      }
      catch { reject(new Error("Invalid invitation.")) }
      finally { socket.close() }
    }
    socket.onclose = () => { clearTimeout(timeout); reject(new Error("Session not found.")) }
  })
}
