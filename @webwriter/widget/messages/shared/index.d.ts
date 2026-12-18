/** Texts that several modules speak. */
export type SharedMessages = {
    /** Spoken when an interaction ends without a change. */
    cancelled: string;
    /** Spoken when a running interaction is cancelled because the reader may no longer do it. */
    notAllowed: string;
    /** The file size limit, including its unit. */
    fileTooLarge: (size: string) => string;
};
/** The shared messages with their catalogs. A module adds them to its own table or reads them through `Messages`. */
export declare const sharedMessages: import("../../messages.js").MessageSource<SharedMessages>;
/**
 * Reject an oversized file before reading any bytes. Await this in an import
 * action before parsing its data. Only an error needs a language catalog.
 * Use a larger limit for embedded media and still check the decoded data.
 */
export declare function checkFileSize(host: Element, file: Blob, limitMiB?: number): Promise<void>;
