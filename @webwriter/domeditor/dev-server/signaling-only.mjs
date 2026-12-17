// The static image only needs the relay. Do not mount any development APIs.
import {WebSocketServer} from "ws"
import {installLiveSignaling} from "./live-signaling.mjs"

const origins = new Set([process.env.APP_ORIGIN, process.env.EDITOR_ORIGIN].filter(Boolean))
const server = new WebSocketServer({
  host: "127.0.0.1", port: 8100, path: "/live-signaling", maxPayload: 65536,
  verifyClient: ({origin}) => origins.has(origin),
})
installLiveSignaling(server)
const alive = new Set()
server.on("connection", socket => {
  alive.add(socket)
  socket.on("pong", () => alive.add(socket))
  socket.on("close", () => alive.delete(socket))
})
setInterval(() => {
  for(const socket of server.clients) {
    if(!alive.delete(socket)) socket.terminate()
    else socket.ping()
  }
}, 30000).unref()
