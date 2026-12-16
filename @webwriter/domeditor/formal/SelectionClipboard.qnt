// Two clipboard requests can have identical serialized text and a shared
// primary range, yet refer to different secondary items.
module SelectionClipboard {
  pure val requests = Set(1, 2)
  pure val items = Set(1, 2)
  pure val original = items.mapBy(_ => "original")

  type State = {
    requested: int -> int, choice: int, scene: int -> str,
    generation: int, owner: str, locked: bool,
    pending: Set[int], invalid: Set[int], applied: Set[int], correct: bool
  }
  var s: State

  pure val starts: Set[State] = items.map(second => {
    requested: Map(1 -> 1, 2 -> second), choice: second, scene: original,
    generation: 0, owner: "group", locked: false,
    pending: requests, invalid: Set(), applied: Set(), correct: true
  })
  val initial = starts.contains(s)
  action init = { nondet start = starts.oneOf() s' = start }

  // This independent oracle remembers which commands have lost their
  // original item or content. Changes elsewhere must leave them valid.
  action change = {
    nondet i = items.oneOf()
    nondet kind = Set("clone", "edited").oneOf()
    all {
      s.scene.get(i) == "original",
      s' = { ...s, scene: s.scene.set(i, kind),
        invalid: s.invalid.union(requests.filter(r => s.requested.get(r) == i)) }
    }
  }
  action restart = all {
    s.generation == 0,
    s' = { ...s, generation: 1, invalid: requests }
  }
  action reselect = {
    nondet chosen = items.oneOf()
    nondet owner = Set("group", "section").oneOf()
    all { s.owner != "caret", s' = { ...s, choice: chosen, owner: owner } }
  }
  action lock = s' = { ...s, locked: not(s.locked) }

  // The actual guard checks both identity and text immediately after
  // the last await. A clone changes identity while preserving text.
  pure def snapshot(scene, i, epoch, mode) = {
    generation: epoch, owner: mode, nodes: (0, i, scene.get(i) == "clone"),
    text: if (scene.get(i) == "edited") "AB!" else "AB"
  }
  def current(r) = not(s.locked) and
    snapshot(s.scene, s.choice, s.generation, s.owner) == snapshot(original, s.requested.get(r), 0, "group")

  action complete(r, ok) = {
    val commit = ok and current(r)
    val expected = ok and not(s.locked) and s.owner == "group"
      and s.requested.get(r) == s.choice and not(s.invalid.contains(r))
    all {
      s.pending.contains(r),
      s' = { ...s, pending: s.pending.exclude(Set(r)),
        applied: if (commit) s.applied.union(Set(r)) else s.applied,
        owner: if (commit) "caret" else s.owner,
        invalid: if (commit) requests else s.invalid,
        correct: s.correct and (commit == expected) }
    }
  }
  action respond = {
    nondet r = requests.oneOf()
    nondet ok = Bool.oneOf()
    complete(r, ok)
  }
  action step = if (s.pending == Set()) s' = s
    else any { respond, restart, reselect, lock, change }

  invariant SingleEdit = s.applied.size() <= 1
  invariant RightTarget = s.correct
  temporal Drained = respond.weakFair(s) implies eventually(s.pending == Set())
}
