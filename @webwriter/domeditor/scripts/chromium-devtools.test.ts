// @vitest-environment node
import {EventEmitter} from "node:events"
import {PassThrough} from "node:stream"
import {expect, it} from "vitest"
import {connectDevToolsPipe} from "./chromium-devtools.mjs"

function pipeFixture() {
  const input = new PassThrough()
  const output = new PassThrough()
  const child = Object.assign(new EventEmitter(), {stdio: [null, null, null, input, output]})
  const messages: object[] = []
  input.setEncoding("utf8")
  input.on("data", message => messages.push(JSON.parse(message.slice(0, -1))))
  return {child, messages, output}
}

it("keeps piped DevTools messages associated with their requests across frame and UTF-8 boundaries", async () => {
  const {child, messages, output} = pipeFixture()
  const devtools = connectDevToolsPipe(child)
  const page = devtools.call("Page.enable", {}, "page-session")
  const version = devtools.call("Browser.getVersion")
  expect(messages).toEqual([
    {id: 1, method: "Page.enable", params: {}, sessionId: "page-session"},
    {id: 2, method: "Browser.getVersion", params: {}},
  ])
  const response = Buffer.from('{"id":2,"result":{"product":"É"}}\0{"id":1,"result":{}}\0')
  const boundary = response.indexOf(Buffer.from("É")) + 1
  output.write(response.subarray(0, boundary))
  output.write(response.subarray(boundary))
  await expect(page).resolves.toEqual({})
  await expect(version).resolves.toEqual({product: "É"})
  devtools.close()
})

it("rejects pending and subsequent commands when Chromium closes its pipe", async () => {
  const {child, messages} = pipeFixture()
  const devtools = connectDevToolsPipe(child)
  const pending = expect(devtools.call("Page.enable")).rejects.toThrow("Chrome debugging connection closed")
  child.emit("close")
  await pending
  await expect(devtools.call("Page.enable")).rejects.toThrow("Chrome debugging connection closed")
  expect(messages).toHaveLength(1)
})
