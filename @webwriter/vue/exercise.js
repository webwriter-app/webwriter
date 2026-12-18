import {nextTick, onBeforeUnmount, onMounted, proxyRefs} from "vue"
import {bindOptions, warnOnce} from "@webwriter/widget/base"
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

export function useExercise({host, ...options}) {
  const {core, snapshot} = useCore(
    ({host, root, rendered}) => new ExerciseCore(host, {rendered, ...options, declareOptions: false, root}),
    host,
  )
  const element = core.host
  const unbind = bindOptions(element, () => core.options)
  onMounted(() => nextTick(() => {
    // A component's methods reach the host through defineExpose(), which Vue applies after the first mount.
    if(typeof element.check !== "function" || typeof element.reset !== "function") {
      warnOnce(element.constructor, "exercise:methods", `<${element.localName}>: the host has no check() and reset(). Add defineExpose({check: exercise.check, reset: exercise.reset}) to the component.`)
    }
  }))
  onBeforeUnmount(unbind)
  // The core's answers change with its snapshot: reading it in a render subscribes the component.
  const live = name => (void snapshot.value, core[name])
  return proxyRefs({
    core,
    internals: core.internals,
    seed: core.seed,
    get editing() {
      return live("editing")
    },
    get locked() {
      return live("locked")
    },
    get mode() {
      return live("mode")
    },
    get result() {
      return live("result")
    },
    get summary() {
      return live("summary")
    },
    get text() {
      return live("text")
    },
    get revealed() {
      return live("revealed")
    },
    get options() {
      return live("options")
    },
    available: name => (void snapshot.value, core.available(name)),
    check: () => core.check(),
    reset: () => core.reset(),
    showSolution: show => core.showSolution(show),
    respond: response => core.respond(response),
    answer: value => core.answer(value),
  })
}
