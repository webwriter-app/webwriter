import {expect, it} from "vitest"
import {AI_PROVIDER_PRESETS as editorPresets} from "../src/ai-provider"
import {AI_PROVIDER_PRESETS as evalPresets} from "./lib/presets.mjs"

it("the evaluation scripts call providers where the editor does", () => {
  for(const [name, preset] of Object.entries(evalPresets)) {
    expect(preset).toEqual({baseUrl: editorPresets[name as keyof typeof editorPresets].baseUrl, auth: editorPresets[name as keyof typeof editorPresets].auth})
  }
})
