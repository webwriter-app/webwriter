/** Seconds as `m:ss` or `h:mm:ss`, rounded to at most three fractional digits. */
export declare function formatDuration(seconds: number): string;
/** Read seconds or a colon-separated duration, with an optional fractional part. */
export declare function parseDuration(text: string): number | undefined;
