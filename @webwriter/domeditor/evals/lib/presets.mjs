// The provider endpoints the editor uses (src/ai-provider.ts, AI_PROVIDER_PRESETS), for the plain
// Node scripts of the evaluations. evals/presets.test.ts keeps the two in step.
export const AI_PROVIDER_PRESETS = {
  openai: {baseUrl: "https://api.openai.com/v1", auth: "bearer"},
  claude: {baseUrl: "https://api.anthropic.com/v1", auth: "x-api-key"},
}
