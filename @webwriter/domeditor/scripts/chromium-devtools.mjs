import {spawn} from "node:child_process"
import {WebSocket} from "ws"

export function spawnChromium(args, options) {
  return spawn(process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", args, options)
}

export async function stopChromium(child) {
  if(!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise(resolve => child.once("exit", () => resolve(true)))
  let timer
  const grace = new Promise(resolve => { timer = setTimeout(() => resolve(false), 1000) })
  child.kill("SIGTERM")
  const stopped = await Promise.race([exited, grace])
  clearTimeout(timer)
  if(!stopped) {
    child.kill("SIGKILL")
    await exited
  }
}

function connection(write, {timeout = 10_000, timeoutMessage = method => `CDP timeout: ${method}`,
  errorMessage = error => JSON.stringify(error)} = {}) {
  const pending = new Map(), listeners = new Set()
  let sequence = 0, closed
  const disconnect = (error = new Error("Chrome debugging connection closed")) => {
    closed ??= error
    for(const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(closed)
    }
    pending.clear()
  }
  const receive = text => {
    const message = JSON.parse(text)
    if(message.id !== undefined) {
      const request = pending.get(message.id)
      if(!request) return
      pending.delete(message.id)
      clearTimeout(request.timer)
      if(message.error) request.reject(new Error(errorMessage(message.error)))
      else request.resolve(message.result)
    }
    else for(const listener of listeners) listener(message)
  }
  const call = (method, params = {}, sessionId, timeoutMs = timeout) => new Promise((resolve, reject) => {
    if(closed) { reject(closed); return }
    const id = ++sequence
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(timeoutMessage(method)))
    }, timeoutMs)
    pending.set(id, {resolve, reject, timer})
    try { write(JSON.stringify({id, method, params, sessionId: sessionId ?? undefined})) }
    catch(error) {
      pending.delete(id)
      clearTimeout(timer)
      reject(error)
    }
  })
  const onMessage = listener => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  return {call, onMessage, receive, disconnect}
}

export async function connectDevToolsWebSocket(url, options) {
  const socket = new WebSocket(url)
  const client = connection(message => socket.send(message), options)
  socket.on("message", data => client.receive(String(data)))
  socket.on("error", error => client.disconnect(error))
  socket.on("close", () => client.disconnect())
  await new Promise((resolve, reject) => {
    const failed = error => { socket.off("open", ready); reject(error) }
    const ready = () => { socket.off("error", failed); resolve() }
    socket.once("open", ready)
    socket.once("error", failed)
  })
  return {call: client.call, onMessage: client.onMessage,
    get open() { return socket.readyState === WebSocket.OPEN },
    close() { client.disconnect(); socket.close() }}
}

export function connectDevToolsPipe(child, options) {
  const [, , , input, output] = child.stdio
  const client = connection(message => input.write(message + "\0"), options)
  let buffer = ""
  output.setEncoding("utf8")
  output.on("data", chunk => {
    buffer += chunk
    let end
    while((end = buffer.indexOf("\0")) >= 0) {
      const message = buffer.slice(0, end)
      buffer = buffer.slice(end + 1)
      client.receive(message)
    }
  })
  input.on("error", error => client.disconnect(error))
  output.on("error", error => client.disconnect(error))
  child.on("error", error => client.disconnect(error))
  child.once("close", () => client.disconnect())
  return {call: client.call, close: () => client.disconnect()}
}
