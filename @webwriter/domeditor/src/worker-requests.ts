/** Tracks requests for one worker. Callers own the message format and decide
 * which worker errors require restarting it. */
export function trackWorkerRequests<Result>(worker: Worker, timeout: number, timeoutMessage: string, onStop?: () => void) {
  const pending = new Map<number, {resolve: (result: Result) => void, reject: (error: unknown) => void, timer: ReturnType<typeof setTimeout>}>()
  let sequence = 0
  let stopped: {reason: unknown} | null = null

  const stop = (reason: unknown) => {
    if(stopped) return
    stopped = {reason}
    worker.onmessage = worker.onerror = worker.onmessageerror = null
    onStop?.()
    worker.terminate()
    for(const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(reason)
    }
    pending.clear()
  }

  return {
    get stopped() { return stopped },
    request(payload: object): Promise<Result> {
      return new Promise((resolve, reject) => {
        if(stopped) { reject(stopped.reason); return }
        const id = ++sequence
        const timer = setTimeout(() => stop(new Error(timeoutMessage)), timeout)
        pending.set(id, {resolve, reject, timer})
        try { worker.postMessage({...payload, id}) }
        catch(error) { stop(error instanceof Error ? error : new Error(String(error))) }
      })
    },
    reply(id: number, result: Result | Error) {
      const request = pending.get(id)
      if(!request) return false
      pending.delete(id)
      clearTimeout(request.timer)
      if(result instanceof Error) request.reject(result)
      else request.resolve(result)
      return true
    },
    stop,
  }
}
