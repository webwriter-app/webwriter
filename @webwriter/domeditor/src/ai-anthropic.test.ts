import {describe, expect, it} from "vitest"
import {AnthropicMessageStream, anthropicMessagesRequest, chatCompletionFromAnthropic} from "./ai-anthropic"

describe("Anthropic Messages requests", () => {
  it("places the cache breakpoint before dynamic context and converts tools and attachments", () => {
    const body = {
      model: "claude-haiku-5-5", max_completion_tokens: 1234, reasoning_effort: "low", stream: true,
      messages: [
        {role: "system", content: "Stable editor guidance"},
        {role: "system", content: "Current todo"},
        {role: "user", content: [{type: "text", text: "Insert this"}, {type: "image_url", image_url: {url: "data:image/png;base64,AQID"}}]},
        {role: "system", content: "Current editor capabilities"},
        {role: "assistant", content: null, tool_calls: [
          {id: "toolu_1", type: "function", function: {name: "read", arguments: '{"target":"body"}'}},
          {id: "toolu_2", type: "function", function: {name: "read", arguments: "{}"}},
        ]},
        {role: "tool", tool_call_id: "toolu_1", content: "Body"},
        {role: "tool", tool_call_id: "toolu_2", content: "Selection"},
      ],
      tools: [{type: "function", function: {name: "read", description: "Read a target", parameters: {type: "object"}}}],
    }
    const request = anthropicMessagesRequest(body, true)
    expect(request).toEqual({
      model: "claude-haiku-5-5", max_tokens: 1234, stream: true, output_config: {effort: "low"},
      system: [
        {type: "text", text: "Stable editor guidance", cache_control: {type: "ephemeral"}},
        {type: "text", text: "Current todo"},
        {type: "text", text: "Current editor capabilities"},
      ],
      tools: [{name: "read", description: "Read a target", input_schema: {type: "object"}}],
      tool_choice: {type: "auto"},
      messages: [
        {role: "user", content: [{type: "text", text: "Insert this"}, {type: "image", source: {type: "base64", media_type: "image/png", data: "AQID"}}]},
        {role: "assistant", content: [{type: "tool_use", id: "toolu_1", name: "read", input: {target: "body"}}, {type: "tool_use", id: "toolu_2", name: "read", input: {}}]},
        {role: "user", content: [{type: "tool_result", tool_use_id: "toolu_1", content: "Body"}, {type: "tool_result", tool_use_id: "toolu_2", content: "Selection"}]},
      ],
    })
    expect(anthropicMessagesRequest({...body, model: "claude-haiku-4-5"}, false)).not.toHaveProperty("output_config")
    expect(anthropicMessagesRequest(body, false)).not.toHaveProperty(["system", "0", "cache_control"])
    expect(anthropicMessagesRequest({messages: body.messages.slice(2)}, true)).not.toHaveProperty(["system", "0", "cache_control"])
  })
})

describe("Anthropic Messages responses", () => {
  it("combines uncached, read and written input tokens and maps the output limit", () => {
    expect(chatCompletionFromAnthropic({
      content: [{type: "text", text: "Partial"}], stop_reason: "max_tokens",
      usage: {input_tokens: 4, cache_creation_input_tokens: 6, cache_read_input_tokens: 8, output_tokens: 9},
    })).toEqual({
      choices: [{finish_reason: "length", message: {role: "assistant", content: "Partial"}}],
      usage: {prompt_tokens: 18, completion_tokens: 9, total_tokens: 27,
        prompt_tokens_details: {cached_tokens: 8, cache_write_tokens: 6}},
    })
  })

  it("assembles streamed text, tool arguments, signatures and usage for a tool follow-up", () => {
    const stream = new AnthropicMessageStream()
    const block = (index: number, content_block: object) => stream.add({type: "content_block_start", index, content_block})
    const delta = (index: number, value: object) => stream.add({type: "content_block_delta", index, delta: value})
    const stop = (index: number) => stream.add({type: "content_block_stop", index})
    stream.add({type: "message_start", message: {usage: {input_tokens: 13, cache_read_input_tokens: 100, output_tokens: 1}}})
    expect(block(0, {type: "text", text: ""})).toBeUndefined()
    expect(delta(0, {type: "text_delta", text: "I’ll read the selection."})).toBe("writing")
    stop(0)
    expect(block(1, {type: "thinking", thinking: "", signature: ""})).toBe("thinking")
    delta(1, {type: "thinking_delta", thinking: "Inspect the selection first."})
    delta(1, {type: "signature_delta", signature: "signature"})
    stop(1)
    expect(block(2, {type: "tool_use", id: "toolu_1", name: "read", input: {}})).toBe("tool")
    delta(2, {type: "input_json_delta", partial_json: '{"target":'})
    delta(2, {type: "input_json_delta", partial_json: '"selection"}'})
    stop(2)
    stream.add({type: "message_delta", delta: {stop_reason: "tool_use"}, usage: {output_tokens: 21}})
    expect(stream.finished).toBe(false)
    stream.add({type: "message_stop"})
    expect(stream.finished).toBe(true)
    const result = stream.result()
    const [{message, finish_reason}] = result.choices
    expect(finish_reason).toBe("tool_calls")
    expect(message.content).toBe("I’ll read the selection.")
    expect(message.tool_calls).toEqual([{type: "function", id: "toolu_1", function: {name: "read", arguments: '{"target":"selection"}'}}])
    expect(result.usage).toMatchObject({prompt_tokens: 113, completion_tokens: 21, total_tokens: 134})
    expect(anthropicMessagesRequest({messages: [message]}, false).messages).toEqual([{
      role: "assistant",
      content: [
        {type: "text", text: "I’ll read the selection."},
        {type: "thinking", thinking: "Inspect the selection first.", signature: "signature"},
        {type: "tool_use", id: "toolu_1", name: "read", input: {target: "selection"}},
      ],
    }])
  })

  it("does not parse or return a tool call cut off by the output limit", () => {
    const stream = new AnthropicMessageStream()
    stream.add({type: "content_block_start", index: 0, content_block: {type: "tool_use", id: "toolu_1", name: "read", input: {}}})
    stream.add({type: "content_block_delta", index: 0, delta: {type: "input_json_delta", partial_json: '{"tar'}})
    stream.add({type: "message_delta", delta: {stop_reason: "max_tokens"}})
    stream.add({type: "message_stop"})
    expect(stream.result().choices[0]).toEqual({finish_reason: "length", message: {role: "assistant", content: null}})
  })
})
