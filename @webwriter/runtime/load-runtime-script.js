/** A signed classic script publishes its value to the reader's shadow appendix. */
export function loadRuntimeScript(appendix, src, integrity, eventType, priority) {
  return new Promise((resolve, reject) => {
    const loader = document.createElement("script")
    loader.src = src
    loader.integrity = integrity
    loader.crossOrigin = "anonymous"
    loader.referrerPolicy = "no-referrer"
    if(priority) loader.setAttribute("fetchpriority", priority)
    let value
    const receive = event => { value = event.detail }
    appendix.addEventListener(eventType, receive, {once: true})
    const complete = () => {
      appendix.removeEventListener(eventType, receive)
      loader.remove()
      if(typeof value === "function") resolve(value)
      else reject(new Error(`Could not load ${src}`))
    }
    loader.addEventListener("load", complete, {once: true})
    loader.addEventListener("error", complete, {once: true})
    appendix.append(loader)
  })
}
