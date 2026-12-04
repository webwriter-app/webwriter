/** Browser-side allowances shared by every provider. Token estimates include message and tool
 * framing. Media are charged separately because providers tokenize their contents, not base64. */
export const AI_INPUT_TOKENS = 24_000
export const AI_OUTPUT_TOKENS = 8_192
export const AI_HISTORY_TOKENS = 8_000
export const AI_TOOL_TOKENS = 5_000
export const AI_HTML_CHARACTERS = 12_000

export class AIOutputLimitError extends Error {
  /** `unanswered`: the model spent the limit reasoning and wrote nothing, so a smaller edit would not help. */
  constructor(readonly unanswered = false) {
    super(unanswered ? "The model used its whole output limit for reasoning before answering. Try a lower effort."
      : "The model reached its output limit before finishing. Try a smaller edit or lower effort.")
  }
}

const utf8 = new TextEncoder()
export const estimateAITextTokens = (text: string) => Math.ceil(utf8.encode(text).length / 3)

type APIMessage = Record<string, unknown>

export function estimateAIMessageTokens(message: APIMessage): number {
  let mediaTokens = 0
  const json = JSON.stringify(message, (key, value) => {
    if(key === "image_url" || key === "file_data") {
      mediaTokens += key === "image_url" ? 2_500 : 8_000
      return undefined
    }
    // Encrypted OpenAI reasoning is replayed with its call, but the ciphertext itself
    // is not model input text. Reserve space for its underlying reasoning instead.
    if(key === "encrypted_content") {
      mediaTokens += 1_000
      return undefined
    }
    return value
  })
  return 12 + mediaTokens + estimateAITextTokens(json)
}

/** Drop earlier exchanges as a unit so function calls, results and provider reasoning stay paired. */
export function fitAIExchanges(exchanges: APIMessage[][], available: number): APIMessage[][] {
  let start = exchanges.length
  while(start > 0) {
    const cost = exchanges[start - 1].reduce((sum, message) => sum + estimateAIMessageTokens(message), 0)
    if(cost > available) break
    available -= cost
    start--
  }
  return exchanges.slice(start)
}

export function isAIContextLimitError(error: unknown): boolean {
  if(!(error instanceof Error)) return false
  const {status, code} = error as Error & {status?: number, code?: string}
  if(status !== undefined && status !== 400 && status !== 413 && status !== 422) return false
  return code === "context_length_exceeded" || /context_length_exceeded|context window|maximum context length|input (?:is )?too long|prompt (?:is )?too long|too many input tokens|input tokens (?:exceed|limit)/i.test(error.message)
}
