import {describe, expect, it} from "vitest"
import {chatCompletionFromResponse, responsesRequest} from "./ai-responses"

describe("OpenAI Responses as chat completions", () => {
  it("sends the conversation with images and files, tools and reasoning effort as a Responses request that OpenAI does not store", () => {
    expect(responsesRequest({
      model: "gpt-6-luna", tool_choice: "auto", reasoning_effort: "medium", stream: true,
      tools: [{type: "function", function: {name: "read_current_document", description: "Read.", parameters: {type: "object"}}}],
      messages: [
        {role: "system", content: "Contract"},
        {role: "user", content: [{type: "text", text: "Add a quiz"}, {type: "image_url", image_url: {url: "data:image/png;base64,AAA"}}, {type: "file", file: {filename: "notes.pdf", file_data: "data:application/pdf;base64,JVBE"}}]},
        {role: "assistant", content: null, reasoning_items: [{type: "reasoning", id: "rs-1", summary: [], encrypted_content: "opaque"}], tool_calls: [{id: "call-1", type: "function", function: {name: "read_current_document", arguments: "{}"}}]},
        {role: "tool", tool_call_id: "call-1", content: "{\"target\":\"t1\"}"},
      ],
    })).toEqual({
      model: "gpt-6-luna", store: false, tool_choice: "auto", reasoning: {effort: "medium"}, include: ["reasoning.encrypted_content"],
      tools: [{type: "function", name: "read_current_document", description: "Read.", parameters: {type: "object"}}],
      input: [
        {role: "system", content: "Contract"},
        {role: "user", content: [{type: "input_text", text: "Add a quiz"}, {type: "input_image", image_url: "data:image/png;base64,AAA"}, {type: "input_file", filename: "notes.pdf", file_data: "data:application/pdf;base64,JVBE"}]},
        {type: "reasoning", id: "rs-1", summary: [], encrypted_content: "opaque"},
        {type: "function_call", call_id: "call-1", name: "read_current_document", arguments: "{}"},
        {type: "function_call_output", call_id: "call-1", output: "{\"target\":\"t1\"}"},
      ],
    })
  })

  it("reads text, function calls and token counts back as one assistant message", () => {
    expect(chatCompletionFromResponse({
      output: [
        {type: "reasoning", id: "rs-1", summary: []},
        {type: "message", role: "assistant", content: [{type: "output_text", text: "Reading "}, {type: "output_text", text: "first."}]},
        {type: "function_call", id: "fc-1", call_id: "call-2", name: "inspect_elements", arguments: "{\"selector\":\"p\"}"},
      ],
      usage: {input_tokens: 100, output_tokens: 20, total_tokens: 120},
    })).toEqual({
      choices: [{message: {role: "assistant", content: "Reading first.", tool_calls: [{id: "call-2", type: "function", function: {name: "inspect_elements", arguments: "{\"selector\":\"p\"}"}}], reasoning_items: [{type: "reasoning", id: "rs-1", summary: []}]}}],
      usage: {prompt_tokens: 100, completion_tokens: 20, total_tokens: 120},
    })
    expect(chatCompletionFromResponse({output: []})).toEqual({choices: [{message: {role: "assistant", content: null}}]})
  })
})
