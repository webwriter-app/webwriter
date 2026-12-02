import {listDocumentBlobAssets, writeDocumentBlobAssets} from "./document-recovery"
import {openIndexedDatabase, transactionDone} from "./indexed-db"

export type FontFileHandle = {
  readonly name: string
  readonly kind?: string
  getFile(): Promise<File>
  queryPermission?(options: {mode: "read"}): Promise<PermissionState>
  requestPermission?(options: {mode: "read"}): Promise<PermissionState>
}

export type StoredFontFile = {id: string, name: string, handle?: FontFileHandle, file?: File}

const databaseName = "webwriter-fonts"
const storeName = "files"
const fontBlobOwner = "font:"

function isFile(value: unknown): value is File {
  return typeof File !== "undefined" && value instanceof File
}

function isFontFileHandle(value: unknown): value is FontFileHandle {
  if(!value || typeof value !== "object") return false
  const handle = value as Partial<FontFileHandle>
  return typeof handle.name === "string"
    && (handle.kind === undefined || typeof handle.kind === "string")
    && typeof handle.getFile === "function"
}

function isStoredFontFile(value: unknown): value is StoredFontFile {
  if(!value || typeof value !== "object") return false
  const record = value as Partial<StoredFontFile>
  return typeof record.id === "string" && record.id.length > 0
    && typeof record.name === "string" && record.name.length > 0
    && (isFontFileHandle(record.handle) || isFile(record.file))
}

function openDatabase(indexedDatabase: IDBFactory | undefined) {
  return openIndexedDatabase(indexedDatabase, databaseName, 1, ({result}) => {
    if(!result.objectStoreNames.contains(storeName)) result.createObjectStore(storeName, {keyPath: "id"})
  }).catch(() => null)
}

/** Reads imported font references; malformed IndexedDB values are ignored. */
export async function readFontFiles(indexedDatabase = globalThis.indexedDB): Promise<StoredFontFile[]> {
  const database = await openDatabase(indexedDatabase)
  if(!database) return []
  try {
    const records = await new Promise<StoredFontFile[]>(resolve => {
      let settled = false
      const finish = (records: StoredFontFile[]) => {
        if(settled) return
        settled = true
        resolve(records)
      }
      try {
        const transaction = database.transaction(storeName, "readonly")
        const request = transaction.objectStore(storeName).getAll()
        request.onsuccess = () => finish(Array.isArray(request.result) ? request.result.filter(isStoredFontFile) : [])
        request.onerror = transaction.onerror = transaction.onabort = () => finish([])
      }
      catch {
        finish([])
      }
    })
    let stored
    try { stored = await listDocumentBlobAssets(fontBlobOwner, indexedDatabase) }
    catch { return records }
    const files = new Map(stored.flatMap(({owner, assets}) => assets.flatMap(({url: name, blob}) =>
      isFile(blob) ? [[owner.slice(fontBlobOwner.length), {id: owner.slice(fontBlobOwner.length), name, file: blob}] as const] : [])))
    for(const record of records) {
      if(!record.file) continue
      try {
        if(!files.has(record.id)) {
          await writeDocumentBlobAssets(fontBlobOwner + record.id, [{url: record.name, blob: record.file}], indexedDatabase)
        }
        // Leave a concurrently saved handle intact.
        const tx = database.transaction(storeName, "readwrite")
        const store = tx.objectStore(storeName)
        const request = store.get(record.id)
        request.onsuccess = () => { if(isFile(request.result?.file)) store.delete(record.id) }
        await transactionDone(tx, "Could not remove the legacy imported font")
      }
      catch { /* Keep the legacy file available if migration is interrupted. */ }
    }
    return [...records.map(record => files.get(record.id) ?? record),
      ...[...files.values()].filter(file => !records.some(record => record.id === file.id))]
  }
  finally {
    database.close()
  }
}

/** Saves either a structured-cloneable file handle or a File from an input control. */
export async function saveFontFile(record: StoredFontFile, indexedDatabase = globalThis.indexedDB): Promise<void> {
  if(!isStoredFontFile(record)) throw new TypeError("Invalid imported font record")
  if(record.file && !record.handle) {
    await writeDocumentBlobAssets(fontBlobOwner + record.id, [{url: record.name, blob: record.file}], indexedDatabase)
    return
  }
  const database = await openDatabase(indexedDatabase)
  if(!database) throw new Error("IndexedDB is unavailable for imported font storage")
  try {
    const transaction = database.transaction(storeName, "readwrite")
    transaction.objectStore(storeName).put(record)
    await transactionDone(transaction, "Imported font storage transaction failed", "Imported font storage transaction was aborted")
  }
  finally {
    database.close()
  }
}
