import {connectDevToolsPipe} from "./chromium-devtools.mjs"

export const selectionInputChecks = new Map([
])

// dispatchEvent() cannot start a real text transfer or extend the native
// selection after capture is released. Send input to this run's tab only.
export async function checkSelectionInput(browser, url, names) {
  const pipe = connectDevToolsPipe(browser)
  try {
    const {targetInfos} = await pipe.call("Target.getTargets")
    const page = targetInfos.find(target => target.type === "page" && target.url === url)
    if(!page) throw new Error("Missing browser smoke tab")
    const {sessionId} = await pipe.call("Target.attachToTarget", {targetId: page.targetId, flatten: true})
    const send = (method, params) => pipe.call(method, params, sessionId)
    const evaluate = async expression => {
      const {result, exceptionDetails} = await send("Runtime.evaluate", {expression, awaitPromise: true, returnByValue: true})
      if(exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value
    }
    const results = []
    for(const name of names) {
      process.stdout.write(`Running: ${name}\n`)
      try {
        await selectionInputChecks.get(name)(send, evaluate)
        results.push({name})
      }
      catch(error) { results.push({name, error: String(error)}) }
    }
    return results
  }
  finally { pipe.close() }
}
