/** The signal ends one undo group. Aborting it does not roll back the edit. */
export type TransactionDetail = {readonly signal: AbortSignal}

type Open = {
  depth: number
  lifetime: AbortController
  watch?: MutationObserver
}

const open = new WeakMap<Element, Open>()

function close(host: Element, state: Open) {
  if(open.get(host) !== state) return
  open.delete(host)
  state.watch?.disconnect()
  state.lifetime.abort()
}

/** Observe removal during async work, including removal of an enclosing shadow host. */
function watch(host: Element, state: Open) {
  if(state.watch || open.get(host) !== state) return
  const Observer = host.ownerDocument.defaultView?.MutationObserver ?? MutationObserver
  const observer = state.watch = new Observer(check)
  function check() {
    if(open.get(host) !== state) return
    if(!host.isConnected) return close(host, state)
    // A synchronous move can also cross shadow roots. Watch the new path,
    // without observing unrelated mutations throughout the document.
    observer.disconnect()
    let node: Node | null = host
    while(node) {
      node = node.parentNode ?? (node as ShadowRoot).host ?? null
      if(node) observer.observe(node, {childList: true})
    }
  }
  if(host.isConnected) check()
  else queueMicrotask(check)
}

/** True during a change and until any nested async changes have settled. */
export function transactionOpen(host: Element): boolean {
  return open.has(host)
}

/**
 * Run one undo step. The outermost change dispatches one bubbling, composed
 * ww-transaction. Its signal aborts on completion, failure or disconnection.
 * A synchronous move within the document keeps the transaction open.
 */
export function transaction<T>(host: Element, change: () => T): T {
  let state = open.get(host)
  if(state) state.depth++
  else {
    const view = host.ownerDocument.defaultView
    state = {depth: 1, lifetime: new (view?.AbortController ?? AbortController)()}
    open.set(host, state)
    const Event = view?.CustomEvent ?? CustomEvent
    host.dispatchEvent(new Event<TransactionDetail>("ww-transaction", {
      bubbles: true, composed: true, detail: {signal: state.lifetime.signal},
    }))
  }
  const current = state
  const end = () => {
    if(--current.depth === 0) close(host, current)
  }
  let async = false
  try {
    const result = change()
    if(result && typeof (result as Partial<PromiseLike<unknown>>).then === "function") {
      watch(host, current)
      const pending = Promise.resolve(result).finally(end)
      async = true
      return pending as T
    }
    return result
  }
  finally {
    if(!async) end()
  }
}
