# WebWriter Guidance

Guidance for working with WebWriter, for coding agents and for language models.

## Widget documentation and agent skill

The `webwriter-guidance` CLI searches and retrieves WebWriter's widget guides, tutorials and interface
reference, and installs the matching coding agent skill. See [the skill](skills/webwriter-guidance/SKILL.md).

```sh
npx -y @webwriter/guidance search "widget package exports"
```

## AI guidance

`ai-guidance.json` is the didactic guidance that WebWriter's AI follows and that it shares with other systems
writing or planning learning material, such as Edumix's lesson composer. It holds lists of complete sentences,
each usable as one rule in a prompt:

- `learningMaterial`: how material that learners work through is built: its parts, interactive tasks that check
  their answers, varied task types from recall to application.
- `review`: what a result is checked against before it is returned.

Rules that only apply to one system, such as WebWriter's widgets and tools, stay in that system's prompt.

- WebWriter's editor imports the file (`@webwriter/domeditor/src/ai-client.ts`) and adds its editor-specific
  instructions after the shared sentences.
- Edumix's mixing service embeds a copy at a pinned version and syncs it from the npm registry
  (`services/mixing-service/scripts/sync-guidance.sh` in the Edumix repository). A change reaches it with the next
  published version of this package.
