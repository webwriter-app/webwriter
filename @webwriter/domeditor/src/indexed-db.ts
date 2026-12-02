export function openIndexedDatabase(factory: IDBFactory | undefined, name: string, version: number,
  upgrade: (request: IDBOpenDBRequest, event: IDBVersionChangeEvent) => void,
  messages = {unavailable: "IndexedDB is unavailable", open: "Could not open IndexedDB", blocked: "IndexedDB upgrade is blocked"},
): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if(!factory) { reject(new Error(messages.unavailable)); return }
    const request = factory.open(name, version)
    let failed = false
    const fail = (error: Error) => {
      failed = true
      reject(error)
    }
    request.onupgradeneeded = event => upgrade(request, event)
    request.onsuccess = () => {
      if(failed) request.result.close()
      else resolve(request.result)
    }
    request.onerror = () => fail(request.error ?? new Error(messages.open))
    request.onblocked = () => fail(new Error(messages.blocked))
  })
}

/** Use durable transactions for recovery writes when the browser supports the option. */
export function recoveryTransaction(db: IDBDatabase, stores: string[], mode: IDBTransactionMode) {
  if(mode === "readonly") return db.transaction(stores, mode)
  try { return db.transaction(stores, mode, {durability: "strict"}) }
  catch { return db.transaction(stores, mode) }
}

export function transactionDone(tx: IDBTransaction, errorMessage: string, abortMessage = errorMessage): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error(errorMessage))
    tx.onabort = () => reject(tx.error ?? new Error(abortMessage))
  })
}
