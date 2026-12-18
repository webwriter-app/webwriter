import {bindOptions} from "@webwriter/widget/base"
import {computed} from "@angular/core"
import {ExerciseCore} from "@webwriter/widget/exercise"
import {injectModule, injectRendered} from "./base.js"
import {injectWidgetHost} from "./index.js"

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
 * Binds the Exercise helper. The binding declares the widget's `options` on the
 * host (the fixed instance controls and the helper's own, with their current
 * availability) and gives the host the methods `check()`, `reset()` and
 * `showSolution()` that the editor calls, unless the class defines them.
 * A widget with a form value extends `withExercise(Base)`.
 *
 * The state is read through signals: `locked()`, `result()`, `summary()`,
 * `revealed()`, `checked()`, `mode()`, `editing()`.
 */
export function injectExercise(options) {
  const host = injectWidgetHost()
  const snapshot = injectModule(ExerciseCore, {rendered: injectRendered(), ...options, declareOptions: false}, core => {
    const unbind = bindOptions(host, () => core.options)
    const methods = {check: () => core.check(), reset: () => core.reset(), showSolution: show => core.showSolution(show)}
    const defined = Object.keys(methods).filter(name => typeof host[name] !== "function")
    for(const name of defined) Object.defineProperty(host, name, {value: methods[name], configurable: true, writable: true})
    return () => {
      unbind()
      for(const name of defined) delete host[name]
    }
  })
  const {core} = snapshot
  const part = name => computed(() => snapshot()[name])
  const api = {
    core,
    snapshot,
    editing: part("editing"),
    locked: part("locked"),
    mode: part("mode"),
    revealed: part("revealed"),
    checked: part("checked"),
    submitted: part("submitted"),
    result: computed(() => (snapshot(), core.result)),
    summary: computed(() => (snapshot(), core.summary)),
    text: computed(() => (snapshot(), core.text)),
    seed: core.seed,
    internals: core.internals,
    available: name => (snapshot(), core.available(name)),
    check: () => core.check(),
    reset: () => core.reset(),
    showSolution: show => core.showSolution(show),
    respond: response => core.respond(response),
    answer: value => core.answer(value),
  }
  return api
}
