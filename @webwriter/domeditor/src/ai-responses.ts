import {AIOutputLimitError} from "./ai-context"

/**
 * OpenAI's Responses API in the shape of chat completions. OpenAI's current
 * reasoning models accept function tools with reasoning only there, so the
 * editor sends OpenAI requests as Responses and reads the answers back as the
 * chat-completions messages the rest of the conversation uses. Responses are
 * not stored at OpenAI (`store: false`), so each round's encrypted reasoning
 * travels on the assistant message (`reasoning_items`) and goes back with the
 * next request, as OpenAI asks for stateless conversations with reasoning.
 */

type ChatMessage = {role?: unknown, content?: unknown, tool_calls?: unknown, tool_call_id?: unknown, reasoning_items?: unknown}
type ChatTool = {type?: unknown, function?: {name?: unknown, description?: unknown, parameters?: unknown}}

/** Chat message content as Responses content parts: text, images and files such as PDFs. */
function contentParts(content: unknown, role: string) {
  if(typeof content === "string" || content == null) return content ?? ""
  if(!Array.isArray(content)) return String(content)
  const textType = role === "assistant" ? "output_text" : "input_text"
  return content.flatMap((part): Record<string, string>[] => {
    if(!part || typeof part !== "object") return []
    const {type, text, image_url, file} = part as {type?: unknown, text?: unknown, image_url?: {url?: unknown} | string, file?: {filename?: unknown, file_data?: unknown}}
    if(type === "text" && typeof text === "string") return [{type: textType, text}]
    if(type === "file" && typeof file?.file_data === "string") return [{type: "input_file", filename: String(file.filename ?? "attachment"), file_data: file.file_data}]
    const url = typeof image_url === "string" ? image_url : image_url?.url
    if(type === "image_url" && typeof url === "string") return [{type: "input_image", image_url: url}]
    return []
  })
}

/** A chat-completions request body as a Responses request body. */
export function responsesRequest(body: Record<string, unknown>) {
  const input: unknown[] = []
  for(const message of (body.messages as ChatMessage[] | undefined) ?? []) {
    const role = String(message.role)
    if(role === "tool") {
      input.push({type: "function_call_output", call_id: String(message.tool_call_id), output: typeof message.content === "string" ? message.content : JSON.stringify(message.content)})
      continue
    }
    const content = contentParts(message.content, role)
    if(role === "assistant" && Array.isArray(message.reasoning_items)) input.push(...message.reasoning_items)
    if(role !== "assistant" || (Array.isArray(content) ? content.length : content)) input.push({role, content})
    if(role === "assistant" && Array.isArray(message.tool_calls)) for(const call of message.tool_calls as {id?: unknown, function?: {name?: unknown, arguments?: unknown}}[]) {
      input.push({type: "function_call", call_id: String(call.id), name: String(call.function?.name), arguments: typeof call.function?.arguments === "string" ? call.function.arguments : JSON.stringify(call.function?.arguments ?? {})})
    }
  }
  const tools = ((body.tools as ChatTool[] | undefined) ?? []).flatMap(tool => tool?.type === "function" && tool.function
    ? [{type: "function", name: tool.function.name, description: tool.function.description, parameters: tool.function.parameters}] : [])
  return {
    model: body.model, input, store: false,
    ...typeof body.max_completion_tokens === "number" ? {max_output_tokens: body.max_completion_tokens} : {},
    ...typeof body.prompt_cache_key === "string" ? {prompt_cache_key: body.prompt_cache_key} : {},
    ...tools.length ? {tools, tool_choice: body.tool_choice ?? "auto"} : {},
    ...typeof body.reasoning_effort === "string" ? {reasoning: {effort: body.reasoning_effort}, include: ["reasoning.encrypted_content"]} : {},
  }
}

/** A Responses answer as a chat-completions answer with one assistant message. */
export function chatCompletionFromResponse(value: unknown) {
  const response = value && typeof value === "object" ? value as {output?: unknown, usage?: Record<string, unknown>, error?: unknown, incomplete_details?: {reason?: string}} : {}
  const output = Array.isArray(response.output) ? response.output as {type?: unknown, content?: unknown, call_id?: unknown, name?: unknown, arguments?: unknown}[] : []
  if(response.incomplete_details?.reason === "max_output_tokens") {
    throw new AIOutputLimitError(!output.some(item => item.type === "message" || item.type === "function_call"))
  }
  const text = output.filter(item => item.type === "message").flatMap(item => Array.isArray(item.content) ? item.content as {type?: unknown, text?: unknown}[] : [])
    .filter(part => part.type === "output_text" && typeof part.text === "string").map(part => part.text as string).join("")
  const toolCalls = output.filter(item => item.type === "function_call").map(item => ({
    id: String(item.call_id), type: "function", function: {name: String(item.name), arguments: typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments ?? {})},
  }))
  const reasoning = output.filter(item => item.type === "reasoning")
  const usage = response.usage
  return {
    choices: [{message: {role: "assistant", content: text || null, ...toolCalls.length ? {tool_calls: toolCalls} : {}, ...reasoning.length ? {reasoning_items: reasoning} : {}}}],
    ...usage ? {usage: {prompt_tokens: usage.input_tokens, completion_tokens: usage.output_tokens, total_tokens: usage.total_tokens,
      ...usage.input_tokens_details ? {prompt_tokens_details: usage.input_tokens_details} : {},
    }} : {},
  }
}
