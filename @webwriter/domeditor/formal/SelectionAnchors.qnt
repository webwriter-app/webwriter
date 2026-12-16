// Exact sibling selections. An item has a stable identity, while a range
// records offsets in the current parent. A peer can insert two fresh items
// at any gaps or delete any live items in any order.
module SelectionAnchors {
  type Range = { lo: int, hi: int }
  type State = {
    chosen: Set[int], backwards: bool, items: List[int], nextId: int,
    ranges: List[Range], reversed: bool, painted: Set[int]
  }
  var s: State

  pure val initialRanges = [{ lo: 0, hi: 1 }, { lo: 1, hi: 2 }, { lo: 2, hi: 3 }]
  pure val choices = Set(1, 2, 3).powerset().filter(subset => subset != Set())
  pure val starts: Set[State] = choices.map(chosen => Bool.map(backwards => {
    chosen: chosen, backwards: backwards, items: [1, 2, 3], nextId: 4,
    ranges: initialRanges.select(r => chosen.contains(r.hi)),
    reversed: backwards, painted: chosen
  })).flatten()
  val initial = starts.contains(s)
  action init = { nondet start = starts.oneOf() s' = start }

  // An exact range associates its start with the following item and its end
  // with the preceding item. A caret has both ends on the same side.
  pure def insertEdge(r, gap): (Range, int) => Range = {
    lo: if (gap <= r.lo) r.lo + 1 else r.lo,
    hi: if (gap < r.hi or (gap == r.hi and r.lo == r.hi)) r.hi + 1 else r.hi
  }
  pure def cut(offset, i) = if (i < offset) offset - 1 else offset

  // Keep a collapsed primary if nothing survives. A promoted range takes
  // its own forward order, never the direction of the vanished primary.
  def resolve(edges): (List[Range]) => State = {
    val live = edges.select(r => r.lo < r.hi)
    { ...s, ranges: if (live == []) [edges[0]] else live,
      reversed: s.reversed and edges[0].lo < edges[0].hi }
  }
  action insert = {
    nondet gap = 0.to(s.items.length()).oneOf()
    val edges = s.ranges.foldl([], (out, r) => out.append(insertEdge(r, gap)))
    val items = s.items.slice(0, gap).append(s.nextId).concat(s.items.slice(gap, s.items.length()))
    all {
      s.nextId <= 5,
      s' = { ...resolve(edges), items: items, nextId: s.nextId + 1 }
    }
  }
  action remove = {
    nondet i = s.items.indices().oneOf()
    val edges = s.ranges.foldl([], (out, r) => out.append({ lo: cut(r.lo, i), hi: cut(r.hi, i) }))
    s' = { ...resolve(edges), items: s.items.slice(0, i).concat(s.items.slice(i + 1, s.items.length())) }
  }

  // Copy and deletion read the live ranges. A queued selectionchange may
  // coalesce several peer edits before the visible markers catch up.
  val selected = s.ranges.indices().map(j => {
    val r = s.ranges[j]
    r.lo.to(r.hi - 1).map(k => s.items[k])
  }).flatten()
  action refresh = all { s.painted != selected, s' = { ...s, painted: selected } }
  action step = any { insert, remove, refresh, s' = s }

  // The reference answer depends only on identities, never on offset math.
  val survivors = s.chosen.intersect(s.items.indices().map(i => s.items[i]))
  invariant Targets = selected == survivors
  invariant ExactRanges = and {
    s.ranges.indices().forall(j => and {
      s.ranges[j].lo <= s.ranges[j].hi,
      s.ranges[j].hi <= s.items.length(),
      j == 0 or s.ranges[j - 1].hi <= s.ranges[j].lo
    }),
    if (survivors == Set()) s.ranges.length() == 1 and s.ranges[0].lo == s.ranges[0].hi
    else s.ranges.length() == survivors.size() and
      s.ranges.indices().forall(j => s.ranges[j].hi == s.ranges[j].lo + 1)
  }
  val primarySurvives = survivors.exists(i => s.chosen.forall(j => i <= j))
  invariant Direction = s.reversed == (s.backwards and primarySurvives)
  temporal Settled = refresh.weakFair(s) implies eventually(always(s.painted == survivors))
}
