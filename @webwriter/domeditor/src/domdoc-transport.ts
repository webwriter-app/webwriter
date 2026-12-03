import {peekVarUint} from "lib0/decoding"
import type {Awareness} from "y-protocols/awareness"
import {messageYjsUpdate} from "y-protocols/sync"
import {messageSync, WebsocketProvider} from "y-websocket"
import type * as Y from "yjs"

export function createSharedDOMTransport(serverUrl: string, sessionId: string, doc: Y.Doc, awareness: Awareness,
  params: Record<string, string> | undefined, callbacks: {
    flushLocalChanges: () => void,
    receivingLiveUpdate: (receiving: boolean) => void,
    disconnected: () => void,
    synced: (synced: boolean) => void,
  }) {
  const provider = new WebsocketProvider(serverUrl, sessionId, doc as any, {
    awareness,
    params,
    // Wait for the room's first snapshot before proposing an initial tree.
    // BroadcastChannel sync does not establish that server boundary.
    disableBc: true,
    connect: false,
  })
  const handleSyncMessage = provider.messageHandlers[messageSync]
  provider.messageHandlers[messageSync] = (...args) => {
    // Local DOM edits need their own transaction origin so the provider will
    // broadcast them before the incoming update opens a remote transaction.
    callbacks.flushLocalChanges()
    callbacks.receivingLiveUpdate(args[3] && peekVarUint(args[1]) === messageYjsUpdate)
    try { handleSyncMessage(...args) }
    finally { callbacks.receivingLiveUpdate(false) }
  }
  provider.on("status", ({status}: {status: string}) => {
    if(status === "disconnected") callbacks.disconnected()
  })
  provider.on("sync", callbacks.synced)
  return provider
}
