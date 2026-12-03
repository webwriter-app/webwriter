/** Seconds as `m:ss` or `h:mm:ss`, rounded to at most three fractional digits. */
export function formatDuration(seconds: number): string {
  if(!Number.isFinite(seconds) || seconds < 0) return ""
  const [whole, fraction = ""] = seconds.toFixed(3).split(".")
  const total = Number(whole)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const rest = fraction.replace(/0+$/, "")
  const head = hours ? `${hours}:${String(minutes).padStart(2, "0")}` : String(minutes)
  return `${head}:${String(total % 60).padStart(2, "0")}${rest ? `.${rest}` : ""}`
}

/** Read seconds or a colon-separated duration, with an optional fractional part. */
export function parseDuration(text: string): number | undefined {
  const parts = text.trim().split(":")
  const fits = (part: string, index: number) => (index === parts.length - 1 ? /^\d+(?:\.\d+)?$/ : /^\d+$/).test(part)
  if(parts.length > 3 || !parts.every(fits)) return undefined
  const numbers = parts.map(Number)
  if(numbers.slice(1).some(number => number >= 60)) return undefined
  const seconds = numbers.reduce((total, part) => total * 60 + part, 0)
  return Number.isFinite(seconds) ? seconds : undefined
}
