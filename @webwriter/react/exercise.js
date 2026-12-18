import {bindOptions} from "@webwriter/widget/base"
import {useLayoutEffect, useMemo} from "react"
import {ExerciseCore} from "@webwriter/widget/exercise"
import {useCore} from "./base.js"

export {
  withExercise,
  exerciseAggregate,
  exerciseMessages,
  exerciseOptions,
  firstOrder,
  parseWidget,
  scoreOf,
} from "@webwriter/widget/exercise"
export {isObfuscated, obfuscate, obfuscated, reveal} from "@webwriter/widget/obfuscate"

/**
 * React binding of the Exercise helper. The class is
 * `class extends withExercise(createReactWidget(Order)) {}`.
 *
 *     const exercise = useExercise(host, {response, respond, solution, record, score})
 *
 * The host gets the `check`, `reset` and `showSolution` methods and the
 * `options` declaration (the instance field and the helper’s actions)
 * while the component is mounted. The platform's form callbacks reach the
 * helper through `createReactWidget()`.
 */
export function useExercise(host, options) {
  const {core, snapshot} = useCore(
    host,
    (o, rendered) => new ExerciseCore(host, {rendered, ...o, declareOptions: false}),
    options,
  )
  useLayoutEffect(() => bindOptions(host, () => core.options), [host, core])
  useLayoutEffect(() => {
    const methods = ["check", "reset", "showSolution"].filter(name => !(name in host))
    for(const name of methods) {
      Object.defineProperty(host, name, {configurable: true, writable: true, value: (...args) => core[name](...args)})
    }
    return () => { for(const name of methods) delete host[name] }
  }, [host, core])
  return useMemo(() => ({
    internals: core.internals,
    seed: core.seed,
    editing: snapshot.editing,
    locked: snapshot.locked,
    mode: snapshot.mode,
    revealed: snapshot.revealed,
    result: core.result,
    summary: core.summary,
    text: core.text,
    options: core.options,
    available: (name) => core.available(name),
    check: () => core.check(),
    reset: () => core.reset(),
    showSolution: (show) => core.showSolution(show),
    respond: (response) => core.respond(response),
    answer: (value) => core.answer(value),
  }), [core, snapshot])
}
