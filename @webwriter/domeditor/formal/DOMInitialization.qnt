// Both tabs receive the same provider snapshot before the first true sync.
// False syncs, retransmissions and duplicate callbacks can stutter. Peer IDs
// also give the Y.Map tie-break order for competing "document" assignments.
module DOMInitialization {
  pure val peers = Set(1, 2)
  pure val none = 3
  pure val allScopes = Set("body", "head", "language", "attributes")

  type Tree = { owner: int, scopes: str -> Set[int], changes: Set[str] }
  type State = {
    content: Set[str], marked: Set[str], synced: Set[int],
    flags: int -> Set[str], tree: int -> Tree,
    review: int, displayed: Tree, accepted: int, edited: int
  }
  var s: State

  // Each scope holds the identities of its seeds. 0 denotes legacy
  // top-level types. Missing legacy scopes must never import placeholders.
  pure def legacy(content): (Set[str]) => Tree = {
    owner: 0, scopes: allScopes.mapBy(k => if (content.contains(k)) Set(0) else Set()), changes: Set()
  }
  pure def proposal(p): (int) => Tree = {
    owner: p, scopes: allScopes.mapBy(_ => Set(p)), changes: Set()
  }
  pure val starts: Set[State] = allScopes.powerset().map(content =>
    allScopes.powerset().map(marked => {
      content: content, marked: marked, synced: Set(),
      flags: peers.mapBy(_ => marked), tree: peers.mapBy(_ => legacy(content)),
      review: none, displayed: legacy(content), accepted: none, edited: none
    })).flatten()
  val initial = starts.contains(s)
  action init = { nondet start = starts.oneOf() s' = start }

  // #initializeSharedDOM writes all four scopes and flags in one Yjs transaction.
  action sync(p) = {
    val tree = s.tree.get(p)
    val seed = s.flags.get(p) == Set() and allScopes.forall(k => tree.scopes.get(k) == Set())
    val updated = if (seed) proposal(p) else tree
    all {
      not(s.synced.contains(p)),
      s' = { ...s, synced: s.synced.union(Set(p)), flags: s.flags.set(p, allScopes),
        tree: s.tree.set(p, updated), displayed: if (p == 1) updated else s.displayed }
    }
  }

  // Edits to one mirror commute. Competing mirrors are whole map values,
  // so the losing proposal is never appended to the winning DOM.
  pure def merge(a, b): (Tree, Tree) => Tree =
    if (a.owner == b.owner) { ...a, changes: a.changes.union(b.changes) }
    else if (a.owner > b.owner) a else b

  action deliver(p, q) = {
    val updated = merge(s.tree.get(p), s.tree.get(q))
    all {
      s.synced.contains(p), p != q,
      s' = { ...s, flags: s.flags.set(q, s.flags.get(q).union(s.flags.get(p))),
        tree: s.tree.set(q, updated),
        displayed: if (q == 1 and s.review == none) updated else s.displayed }
    }
  }
  val source = s.tree.get(1)
  val remote = s.tree.get(2)
  val draft = { ...source, changes: source.changes.union(Set("draft")) }

  // Tab 2 edits the source while tab 1 may be rendering a private branch.
  action edit = all {
    s.synced.contains(2), s.edited == none,
    s' = { ...s, edited: remote.owner, tree: s.tree.set(2,
      { ...remote, changes: remote.changes.union(Set("remote")) }) }
  }
  action openReview = all {
    s.synced.contains(1), s.review == none, s.accepted == none,
    s' = { ...s, review: source.owner, displayed: draft }
  }

  // SharedDOMHistory.finish resumes from the latest source. A preview of
  // an obsolete mirror is unavailable even when the user requests acceptance.
  action finish(accept) = {
    val publish = accept and s.review == source.owner
    val updated = if (publish) draft else source
    all {
      s.review != none,
      s' = { ...s, accepted: if (publish) s.review else s.accepted, review: none,
        tree: s.tree.set(1, updated), displayed: updated }
    }
  }
  action step = any {
    { nondet p = peers.oneOf() sync(p) },
    { nondet p = peers.oneOf() nondet q = peers.oneOf() deliver(p, q) },
    edit, openReview, finish(true), finish(false)
  }

  val existing = s.content != Set() or s.marked != Set()
  invariant OneSeed = s.synced.forall(p => {
    val tree = s.tree.get(p)
    s.flags.get(p) == allScopes and
      (if (existing) tree.owner == 0 and tree.scopes == legacy(s.content).scopes
       else peers.contains(tree.owner) and tree.scopes == proposal(tree.owner).scopes)
  })
  invariant Private = and {
    if (s.review == none) s.displayed == source
    else s.displayed.owner == s.review and s.displayed.changes.contains("draft"),
    peers.forall(p => s.tree.get(p).changes.contains("draft") implies s.accepted == s.tree.get(p).owner)
  }
  invariant Preserved = and {
    s.accepted == source.owner implies source.changes.contains("draft"),
    s.edited == remote.owner implies remote.changes.contains("remote")
  }
  temporal Converge = peers.forall(p =>
    sync(p).weakFair(s) and peers.forall(q => deliver(p, q).weakFair(s))
  ) implies eventually(always(s.synced == peers and source == remote))
}
