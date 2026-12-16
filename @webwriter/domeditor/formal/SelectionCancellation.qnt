// The physical button can stay down after Escape releases capture.
module SelectionCancellation {
  pure val ids = Set(1, 2)
  pure val offsets = 0.to(2)
  // Directed anchor and focus, including carets. [] means no saved range.
  type Range = List[int]
  pure val ranges = offsets.map(a => offsets.map(b => [a, b])).flatten()

  // held, escaped, wanted, moving and aim describe the input independently
  // of the editor's active drag (owner) and post-Escape pointer guard.
  // moving lasts until paint. aim is the offset under the held pointer.
  // dirty means the browser has yet to report a native extension.
  type State = {
    held: int, escaped: bool, wanted: Range, moving: bool, aim: int, live: Range,
    dirty: bool, owner: int, guard: int, saved: Range, last: int, editOK: bool
  }
  var s: State
  pure val start: State = {
    held: 0, escaped: false, wanted: [0, 0], moving: false, aim: -1, live: [0, 0],
    dirty: false, owner: 0, guard: 0, saved: [], last: -1, editOK: true
  }
  val initial = s == start
  action init = s' = start

  // Enter at the first moved text drag. A fresh press supersedes the
  // previous gesture even if the device reused a cancelled pointer ID.
  action press = {
    nondet p = ids.oneOf()
    nondet r = ranges.oneOf()
    all {
      s.held == 0 or s.escaped,
      s' = { ...start, held: p, owner: p, wanted: r, live: r, editOK: s.editOK }
    }
  }
  action escape = all {
    s.held != 0,
    s' = { ...s, escaped: true, owner: 0, guard: if (s.owner != 0) s.owner else s.guard }
  }

  // Several native updates may arrive before paint. Later, only intercept
  // the original anchor extended to the most recent hit.
  def restore(r) = if (s.saved == []) r
    else if (s.moving or r == [s.saved[0], s.last]) s.saved else r

  action move = {
    nondet p = ids.oneOf()
    nondet t = offsets.oneOf()
    val capture = p == s.guard and not(s.moving)
    all {
      s.escaped,
      s' = { ...s, moving: s.moving or p == s.held,
        aim: if (p == s.held) t else s.aim, last: if (p == s.guard) t else s.last,
        live: if (capture) restore(s.live) else s.live, dirty: not(capture) and s.dirty,
        saved: if (capture) restore(s.live) else s.saved }
    }
  }
  action browserExtend(r) = all {
    s.moving or r == [s.wanted[0], s.aim],
    s' = { ...s, live: r, dirty: true }
  }
  action notify = all { s.dirty, s' = { ...s, live: restore(s.live), dirty: false } }
  action paint = all {
    s.moving, s' = { ...s, live: restore(s.live), dirty: false, moving: false }
  }

  // An independent selection can reuse the same anchor, but must be
  // distinguishable from a late extension.
  action selectRange(r) = all {
    not(s.moving), s.owner == 0, r != s.wanted, r != [s.wanted[0], s.aim],
    s' = { ...s, wanted: r, live: restore(r), dirty: false, aim: -1, saved: [], last: -1 }
  }
  // Pointerup, pointercancel and a move without buttons finish the press.
  // The implicit lostpointercapture after Escape has no effect.
  action release = {
    nondet p = ids.oneOf()
    all {
      s.held != 0,
      s' = { ...s, held: if (p == s.held) 0 else s.held,
        escaped: s.escaped and p != s.held, moving: s.moving and p != s.held,
        aim: if (p == s.held) -1 else s.aim, owner: if (p == s.owner) 0 else s.owner,
        live: if (p == s.guard) restore(s.live) else s.live, dirty: p != s.guard and s.dirty,
        guard: if (p == s.guard) 0 else s.guard, saved: if (p == s.guard) [] else s.saved,
        last: if (p == s.guard) -1 else s.last }
    }
  }

  // A keydown or beforeinput consumes the range before producing its own
  // caret. A subsequent paint must not roll that caret back.
  action edit(r) = all {
    s.escaped,
    s' = { ...start, owner: s.owner, wanted: r, live: r, editOK: restore(s.live) == s.wanted }
  }
  action step = any {
    press, move, release, escape, notify, paint,
    { nondet r = ranges.oneOf() any { browserExtend(r), selectRange(r), edit(r) } }
  }

  invariant Ownership = and {
    s.owner == (if (s.escaped) 0 else s.held),
    s.guard == (if (s.escaped) s.held else 0),
    (s.aim == -1) == (s.saved == [])
  }
  invariant Selection = not(s.dirty) implies s.live == s.wanted
  invariant EditTarget = s.editOK

  // A native transfer from the original node or its non-draggable
  // parent could paste an unintended copy on release.
  def prevent(source) = (s.owner != 0 or s.guard != 0) and Set("text", "parent").contains(source)
  invariant Transfers = and {
    prevent("text") == (s.held != 0), prevent("parent") == (s.held != 0),
    not(prevent("draggable")), not(prevent("unrelated"))
  }
  temporal Settles = (paint.weakFair(s) and notify.weakFair(s)) implies
    always(eventually(not(s.moving) and not(s.dirty)))
}
