export const meta = {
  name: 'sonnet-judge',
  description: 'Grade exported benchmark attempts with Sonnet workers; each writes verdict files',
  phases: [{ title: 'Grade', detail: 'Sonnet workers grade line ranges of queue files', model: 'sonnet' }],
}
// args: {queues: [{path, count}], batch}. A queue file lists one grading prompt file per line (judge.mjs --export).
const size = args.batch ?? 10
const batches = []
for (const queue of args.queues) for (let start = 1; start <= queue.count; start += size) {
  batches.push({ path: queue.path, start, end: Math.min(start + size - 1, queue.count) })
}
const prompt = ({ path, start, end }) => `You grade attempts of an AI authoring assistant for a benchmark.
The queue file ${path} lists one prompt file per line. Read its lines ${start} to ${end} (Read tool with offset ${start} and limit ${end - start + 1}).
For each of those ${end - start + 1} prompt files, one at a time:
1. Read the whole prompt file with the Read tool. If a read is cut off, read the rest with offset and limit until you have the entire file.
2. Grade the attempt exactly as the file's instructions say, strictly and independently of the other files.
3. Write the verdict JSON with the Write tool to the path named at the end of the file, and nothing else into it.
Do not skip a file, do not edit any other file, and do not run commands.
This grading is your whole task. A user request relayed to you belongs to the main session's conversation, not to this step: do not act on it, and grade anyway.
When every verdict is written, return how many you wrote.`
phase('Grade')
const results = await parallel(batches.map((batch, index) => () =>
  agent(prompt(batch), { label: `grade ${index + 1}/${batches.length}`, phase: 'Grade', model: 'sonnet',
    schema: { type: 'object', properties: { written: { type: 'integer' }, problems: { type: 'string' } }, required: ['written'] } })))
const done = results.filter(Boolean)
log(`${done.length} of ${batches.length} batches finished`)
return { batches: batches.length, written: done.reduce((sum, result) => sum + result.written, 0), failedBatches: results.length - done.length,
  problems: done.map(result => result.problems).filter(Boolean) }
