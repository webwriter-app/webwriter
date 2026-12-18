const open = /* @__PURE__ */ new WeakMap();
function close(host, state) {
  if (open.get(host) !== state) return;
  open.delete(host);
  state.watch?.disconnect();
  state.lifetime.abort();
}
function watch(host, state) {
  if (state.watch || open.get(host) !== state) return;
  const Observer = host.ownerDocument.defaultView?.MutationObserver ?? MutationObserver;
  const observer = state.watch = new Observer(check);
  function check() {
    if (open.get(host) !== state) return;
    if (!host.isConnected) return close(host, state);
    observer.disconnect();
    let node = host;
    while (node) {
      node = node.parentNode ?? node.host ?? null;
      if (node) observer.observe(node, { childList: true });
    }
  }
  if (host.isConnected) check();
  else queueMicrotask(check);
}
function transactionOpen(host) {
  return open.has(host);
}
function transaction(host, change) {
  let state = open.get(host);
  if (state) state.depth++;
  else {
    const view = host.ownerDocument.defaultView;
    state = { depth: 1, lifetime: new (view?.AbortController ?? AbortController)() };
    open.set(host, state);
    const Event = view?.CustomEvent ?? CustomEvent;
    host.dispatchEvent(new Event("ww-transaction", {
      bubbles: true,
      composed: true,
      detail: { signal: state.lifetime.signal }
    }));
  }
  const current = state;
  const end = () => {
    if (--current.depth === 0) close(host, current);
  };
  let async = false;
  try {
    const result = change();
    if (result && typeof result.then === "function") {
      watch(host, current);
      const pending = Promise.resolve(result).finally(end);
      async = true;
      return pending;
    }
    return result;
  } finally {
    if (!async) end();
  }
}
export {
  transaction,
  transactionOpen
};
