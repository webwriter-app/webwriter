/** Anthropic's Messages API, translated to the chat-completions shape used by the editor. */

type RecordValue = Record<string, unknown>
type Message = {role: "user" | "assistant", content: RecordValue[]}

const record = (value: unknown): RecordValue =>
  value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {}
const records = (value: unknown): RecordValue[] => Array.isArray(value) ? value.map(record) : []
const string = (value: unknown) => typeof value === "string" ? value : ""
const tokens = (value: unknown) => typeof value === "number" ? value : 0
const isThinking = (type: unknown) => type === "thinking" || type === "redacted_thinking"

/** A trimmed or rewritten conversation invalidates earlier thinking signatures. Keep the
 * original non-thinking blocks in order, particularly tool-use IDs and their arguments. */
export function withoutAnthropicThinking(message: RecordValue): RecordValue {
  const items = records(message.reasoning_items)
  if(!items.some(item => item.type === "anthropic_message")) return message
  return {...message, reasoning_items: items.map(item => item.type === "anthropic_message"
    ? {...item, content: records(item.content).filter(block => !isThinking(block.type))}
    : item)}
}

function messageParts(content: unknown): RecordValue[] {
  if(typeof content === "string") return content.length ? [{type: "text", text: content}] : []
  return records(content).flatMap((part): RecordValue[] => {
    if(part.type === "text" && string(part.text)) return [{type: "text", text: part.text}]
    if(part.type !== "image_url") return []
    const url = typeof part.image_url === "string" ? part.image_url : string(record(part.image_url).url)
    const image = /^data:(image\/(?:jpeg|png|gif|webp));base64,(.+)$/i.exec(url)
    if(image) return [{type: "image", source: {type: "base64", media_type: image[1].toLowerCase(), data: image[2]}}]
    if(/^https?:\/\//i.test(url)) return [{type: "image", source: {type: "url", url}}]
    return []
  })
}

function assistantParts(message: RecordValue) {
  // Anthropic requires signed thinking blocks to be passed back unchanged and in their original order.
  const native = records(message.reasoning_items).find(item => item.type === "anthropic_message")
  if(native) return records(native.content)
  const calls = records(message.tool_calls).map(call => {
    const fn = record(call.function)
    const input = typeof fn.arguments === "string" ? JSON.parse(fn.arguments) : fn.arguments
    return {type: "tool_use", id: call.id, name: fn.name, input: record(input)}
  })
  return [...messageParts(message.content), ...calls]
}

/** Keep only the stable first system message and preceding tool definitions inside the cache breakpoint. */
export function anthropicMessagesRequest(body: RecordValue, cache: boolean): RecordValue {
  const system: RecordValue[] = []
  const messages: Message[] = []
  records(body.messages).forEach((message, index) => {
    if(message.role === "system") {
      const blocks = messageParts(message.content).filter(part => part.type === "text")
      if(cache && index === 0 && blocks.length) blocks[blocks.length - 1].cache_control = {type: "ephemeral"}
      system.push(...blocks)
      return
    }
    const role = message.role === "assistant" ? "assistant" : "user"
    const content = message.role === "tool"
      ? [{type: "tool_result", tool_use_id: message.tool_call_id, content: typeof message.content === "string"
        ? message.content : JSON.stringify(message.content ?? "")}]
      : role === "assistant" ? assistantParts(message) : messageParts(message.content)
    if(!content.length) return
    const previous = messages.at(-1)
    // Multiple tool results belong to the same user turn, immediately after their tool uses.
    if(previous?.role === role) previous.content.push(...content)
    else messages.push({role, content})
  })
  const tools = records(body.tools).filter(tool => tool.type === "function").map(tool => {
    const fn = record(tool.function)
    return {name: fn.name, description: fn.description, input_schema: fn.parameters}
  })
  const effort = body.reasoning_effort
  // Haiku 5.5 enables adaptive thinking by default and supports each effort offered by the editor.
  const haiku55 = /^claude-haiku-5-5(?:-\d{8})?$/.test(string(body.model))
  return {
    model: body.model,
    max_tokens: body.max_completion_tokens ?? body.max_tokens,
    stream: body.stream,
    messages,
    ...system.length ? {system} : {},
    ...tools.length ? {tools, tool_choice: {type: "auto"}} : {},
    ...haiku55 && (effort === "low" || effort === "medium" || effort === "high") ? {output_config: {effort}} : {},
  }
}

export function chatCompletionFromAnthropic(value: unknown) {
  const response = record(value)
  const content = records(response.content)
  const text = content.filter(block => block.type === "text").map(block => string(block.text)).join("")
  const toolCalls = content.filter(block => block.type === "tool_use").map(block => ({
    id: block.id,
    type: "function",
    function: {name: block.name, arguments: JSON.stringify(block.input ?? {})},
  }))
  const usage = record(response.usage)
  const cacheReads = tokens(usage.cache_read_input_tokens)
  const cacheWrites = tokens(usage.cache_creation_input_tokens)
  const prompt = tokens(usage.input_tokens) + cacheReads + cacheWrites
  const completion = tokens(usage.output_tokens)
  const finishReason = response.stop_reason === "max_tokens" ? "length" : response.stop_reason === "tool_use" ? "tool_calls" : "stop"
  return {
    choices: [{
      finish_reason: finishReason,
      message: {
        role: "assistant", content: text || null,
        ...toolCalls.length && finishReason !== "length" ? {tool_calls: toolCalls} : {},
        ...content.some(block => isThinking(block.type)) ? {reasoning_items: [{type: "anthropic_message", content}]} : {},
      },
    }],
    ...response.usage ? {usage: {
      prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion,
      prompt_tokens_details: {cached_tokens: cacheReads, cache_write_tokens: cacheWrites},
    }} : {},
  }
}

type Progress = "thinking" | "tool" | "writing"

export class AnthropicMessageStream {
  private blocks = new Map<number, {content: RecordValue, partialInput?: string, stopped?: boolean}>()
  private usage: RecordValue = {}
  private stopReason: unknown
  finished = false

  add(value: unknown): Progress | undefined {
    const event = record(value)
    if(event.type === "message_start") {
      this.usage = record(record(event.message).usage)
      return
    }
    if(event.type === "message_delta") {
      this.stopReason = record(event.delta).stop_reason ?? this.stopReason
      Object.assign(this.usage, record(event.usage))
      return
    }
    if(event.type === "message_stop") {
      this.finished = true
      return
    }
    if(typeof event.index !== "number") return
    if(event.type === "content_block_start") {
      const content = {...record(event.content_block)}
      this.blocks.set(event.index, {content})
      if(content.type === "tool_use") return "tool"
      if(isThinking(content.type)) return "thinking"
      if(content.type === "text" && string(content.text)) return "writing"
      return
    }
    const block = this.blocks.get(event.index)
    if(!block) return
    if(event.type === "content_block_stop") {
      block.stopped = true
      return
    }
    if(event.type !== "content_block_delta") return
    const delta = record(event.delta)
    if(delta.type === "input_json_delta") {
      block.partialInput = (block.partialInput ?? "") + string(delta.partial_json)
      return "tool"
    }
    if(delta.type === "text_delta") {
      block.content.text = string(block.content.text) + string(delta.text)
      return "writing"
    }
    if(delta.type === "thinking_delta") {
      block.content.thinking = string(block.content.thinking) + string(delta.thinking)
      return "thinking"
    }
    if(delta.type === "signature_delta") {
      block.content.signature = string(block.content.signature) + string(delta.signature)
    }
  }

  result() {
    const content = [...this.blocks.entries()].sort(([left], [right]) => left - right)
      .flatMap(([, block]) => {
        if(block.content.type !== "tool_use") return [block.content]
        if(this.stopReason === "max_tokens") return []
        if(!block.stopped) throw new Error("Claude returned an incomplete tool call.")
        if(!block.partialInput) return [block.content]
        return [{...block.content, input: JSON.parse(block.partialInput)}]
      })
    return chatCompletionFromAnthropic({content, stop_reason: this.stopReason, usage: this.usage})
  }
}
