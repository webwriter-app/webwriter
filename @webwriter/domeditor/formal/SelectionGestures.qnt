// Two pointer IDs, three screen positions and two scroll offsets. A marquee
// covers consecutive items on one axis. Moving to a different row exceeds
// the touch tap radius. Only one gesture can own the selection at a time.
module SelectionGestures {
  pure val ids = Set(1, 2)
  pure val rows = 0.to(2)
  pure val modes = Set("text", "box", "touch")
  pure val idle = { id: 0, mode: "idle", start: 0, row: 0, moved: false }
  pure val empty = (0, 0)
  type Range = (int, int)
  type State = {
    input: { id: int, mode: str, start: int, row: int, moved: bool },
    prior: Range, scroll: int, owner: int, live: Range, preview: Set[int], pending: bool
  }
  var s: State

  // input records the physical gesture, prior the last completed selection.
  // The renderer tracks owner, live range, preview and a coalesced frame.
  pure val start: State = {
    input: idle, prior: (2, 1), scroll: 0, owner: 0, live: (2, 1), preview: Set(), pending: false
  }
  val initial = s == start
  action init = s' = start

  // Compute the expected span from the two edges. Independently, the
  // renderer checks containment of each unit-width item in screen space.
  pure def span(a, b) = if (a < b) (a + 1).to(b) else (b + 1).to(a)
  pure val cells = 1.to(3)
  pure def enclosed(a, row, offset) = cells.filter(i =>
    (a - offset <= i - 1 - offset and i - offset <= row) or
    (row <= i - 1 - offset and i - offset <= a - offset))
  pure def rangeOf(items) = if (items == Set()) empty else (
    items.fold(cells.size(), (lo, i) => if (i < lo) i else lo) - 1,
    items.fold(0, (hi, i) => if (i > hi) i else hi)
  )
  val text = (s.input.start, if (s.input.moved) s.input.row + s.scroll else s.input.start)

  action press = {
    nondet p = ids.oneOf()
    nondet mode = modes.oneOf()
    nondet row = rows.oneOf()
    val a = row + s.scroll
    all {
      s.input == idle,
      s' = { ...s, input: { id: p, mode: mode, start: a, row: row, moved: false },
        owner: p, live: if (mode == "text") (a, a) else s.live }
    }
  }
  val dragging = Set("text", "box").contains(s.input.mode)
  action move(p, row) = all {
    dragging, s.input.moved or row + s.scroll != s.input.start,
    s' = { ...s,
      input: if (p == s.input.id) { ...s.input, row: row, moved: true } else s.input,
      live: if (p == s.owner and s.input.mode == "text") (s.live._1, row + s.scroll) else s.live,
      preview: if (p != s.owner) s.preview
        else if (s.input.mode == "box") enclosed(s.input.start, row, s.scroll) else Set(),
      pending: p != s.owner and s.pending }
  }
  action scrollViewport = {
    val offset = 1 - s.scroll
    all {
      dragging,
      s' = { ...s, scroll: offset, pending: s.input.mode == "box",
        live: if (s.input.mode == "text" and s.input.moved)
          (s.live._1, s.live._2 + offset - s.scroll) else s.live }
    }
  }
  action paint = all {
    s.pending,
    s' = { ...s, preview: enclosed(s.input.start, s.input.row, s.scroll), pending: false }
  }

  // Cancellation keeps a live text range but discards a marquee and a tap.
  // Release can arrive before paint or at a different screen position.
  def result(up, row) = {
    val a = s.input.start
    val b = row + s.scroll
    if (s.input.mode == "text") text
    else if (not(up)) s.prior
    else if (s.input.mode == "touch") (if (row == s.input.row) (a, a) else s.prior)
    else if (a == b) empty else if (a < b) (a, b) else (b, a)
  }
  def released(up, row) = {
    val b = row + s.scroll
    if (up and s.input.mode == "box") rangeOf(enclosed(s.input.start, row, s.scroll))
    else if (up and s.input.mode == "touch" and b == s.input.start) (b, b)
    else s.live
  }
  action finish(p, up, row) = all {
    s.input != idle,
    s' = { ...s, input: if (p == s.input.id) idle else s.input,
      prior: if (p == s.input.id) result(up, row) else s.prior,
      owner: if (p == s.owner) 0 else s.owner,
      live: if (p == s.owner) released(up, row) else s.live,
      preview: if (p == s.owner) Set() else s.preview,
      pending: p != s.owner and s.pending }
  }
  action step = any {
    press, scrollViewport, paint,
    { nondet p = ids.oneOf() nondet row = rows.oneOf() any { move(p, row), finish(p, true, row) } },
    // pointercancel, early capture loss, blur and touch panning.
    { nondet p = ids.oneOf() finish(p, false, 0) }
  }

  invariant Ownership = s.owner == s.input.id
  invariant Selection = s.live == (if (s.input.mode == "text") text else s.prior)
  invariant Preview = if (s.input.mode == "box")
    s.pending or s.preview == span(s.input.start, s.input.row + s.scroll)
    else not(s.pending) and s.preview == Set()
  temporal Refresh = paint.weakFair(s) implies always(eventually(not(s.pending)))
}
