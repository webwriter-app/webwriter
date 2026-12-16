// A typing edit has produced text 0. The IME replaces a directed range
// with up to three candidates. 0 matches the original, 1 and 2 differ.
// 3 and 4 identify the preceding and following typing edits.
module SelectionComposition {
  type Entry = { old: int, new: int, before: str, after: str, grouped: bool }
  pure def entry(x, y, a, b, group): (int, int, str, str, bool) => Entry =
    { old: x, new: y, before: a, after: b, grouped: group }
  pure val prior = entry(3, 0, "earlier", "caret", false)
  type State = {
    phase: str, direction: str, candidates: List[int], native: str, pending: bool,
    shared: int, saved: str, grouped: bool, warm: bool, history: List[Entry]
  }
  var s: State

  pure val starts: Set[State] = Set("forward", "backward").map(dir => {
    phase: "prior", direction: dir, candidates: [], native: dir, pending: false,
    shared: 0, saved: "none", grouped: false, warm: true, history: [prior]
  })
  val initial = starts.contains(s)
  action init = { nondet start = starts.oneOf() s' = start }

  action begin = all {
    s.phase == "prior",
    s' = { ...s, phase: "ime", saved: s.native, grouped: true, warm: false }
  }

  // A pause beyond the typing timeout leaves an open group intact.
  action pause = all { s.warm, s' = { ...s, warm: s.grouped } }
  action offer = {
    nondet x = 0.to(2).oneOf()
    nondet selection = Set("marked", "caret").oneOf()
    all {
      s.phase == "ime", not(s.pending), s.candidates.length() < 3,
      s' = { ...s, candidates: s.candidates.append(x), pending: true, native: selection }
    }
  }

  // Browsers reselect an existing candidate in forward order. The first
  // offer may have produced no Yjs change and hence no history item.
  val current = if (s.candidates == []) 0 else s.candidates[s.candidates.length() - 1]
  val before = if (s.candidates.length() <= 1) s.direction else "forward"

  def record(x, a, b) = {
    val last = s.history.length() - 1
    if (x == s.shared) s.history
    else if (s.warm) s.history.replaceAt(last, { ...s.history[last], new: x, after: b })
    else s.history.append(entry(s.shared, x, a, b, s.grouped))
  }
  action sync = all {
    s.pending,
    s' = { ...s, pending: false, history: record(current, before, s.native),
      warm: s.warm or current != s.shared, shared: current }
  }

  // End, blur or an interrupting command synchronizes the last mutation.
  // Only an item created by this group may receive the final endpoints.
  action finish = {
    val caret = if (s.candidates == []) s.direction else "caret"
    val h = if (s.pending) record(current, before, caret) else s.history
    val last = h.length() - 1
    val closed = if (h[last].grouped)
      h.replaceAt(last, { ...h[last], before: s.saved, after: caret }) else h
    all {
      s.phase == "ime",
      s' = { ...s, phase: "finished", native: caret, history: closed,
        shared: current, pending: false, grouped: false, warm: false }
    }
  }

  action typeNext = all {
    s.phase == "finished",
    s' = { ...s, phase: "typed", history: record(4, s.native, "caret"),
      shared: 4, native: "caret", warm: true }
  }
  action step = any {
    begin, pause, offer, sync, finish, typeNext, all { s.phase == "typed", s' = s }
  }

  // Independent oracle from the input sequence. An edit that returned to
  // the original text still has an undo item if any candidate changed it.
  val changed = s.candidates.indices().exists(i => s.candidates[i] != 0)
  val expected = [prior]
    .concat(if (changed) [entry(0, current, s.direction, "caret", true)] else [])
    .concat(if (s.phase == "typed")
      [entry(current, 4, if (s.candidates == []) s.direction else "caret", "caret", false)] else [])
  val done = Set("finished", "typed").contains(s.phase)

  invariant AdjacentEdits = s.history[0] == prior
  invariant OneReplacement = done implies s.history == expected
  invariant Released = done implies not(s.grouped) and not(s.pending)
  temporal Settled = (begin.weakFair(s) and finish.weakFair(s)) implies eventually(done)
}
