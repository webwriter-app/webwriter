// Two editor tabs can load the same two offline keys. Identities stand
// for immutable Yjs edits. Reading a checkpoint and its tail is set union.
module WidgetStorage {
  pure val tabs = Set(1, 2)
  pure val widgetKeys = Set("a", "b")
  pure val maxEdits = 2
  type Edit = (int, int, str)
  type Queues = int -> List[Edit]
  type State = {
    seed: str -> int, seen: int -> (str -> int),
    issued: Queues, pending: Queues, writing: Queues, committed: Queues,
    checkpoint: str -> Set[Edit], tail: str -> Set[Edit]
  }
  var s: State

  pure val empty: Queues = tabs.mapBy(_ => [])
  pure val unopened = widgetKeys.mapBy(_ => 0)
  pure val start: State = {
    seed: unopened, seen: tabs.mapBy(_ => unopened),
    issued: empty, pending: empty, writing: empty, committed: empty,
    checkpoint: widgetKeys.mapBy(_ => Set()), tail: widgetKeys.mapBy(_ => Set())
  }
  val initial = s == start
  action init = s' = start

  // #load reads and, only if empty, seeds the key in one readwrite transaction.
  action openKey(p, k) = {
    val creator = if (s.seed.get(k) == 0) p else s.seed.get(k)
    all {
      s.seen.get(p).get(k) == 0,
      s' = { ...s, seed: s.seed.set(k, creator), seen: s.seen.set(p, s.seen.get(p).set(k, creator)) }
    }
  }

  // A new edit can arrive during an earlier flush.
  action edit(p, k) = {
    val id = (p, s.issued.get(p).length() + 1, k)
    all {
      s.seen.get(p).get(k) != 0, s.issued.get(p).length() < maxEdits,
      s' = { ...s, issued: s.issued.set(p, s.issued.get(p).append(id)),
        pending: s.pending.set(p, s.pending.get(p).append(id)) }
    }
  }
  action begin(p) = all {
    s.pending.get(p) != [], s.writing.get(p) == [],
    s' = { ...s, writing: s.writing.set(p, s.pending.get(p)) }
  }
  action abort(p) = all {
    s.writing.get(p) != [],
    s' = { ...s, writing: s.writing.set(p, []) }
  }

  pure def forKey(batch, k): (List[Edit], str) => Set[Edit] =
    batch.indices().filter(i => batch[i]._3 == k).map(i => batch[i])

  // Any modified key can compact, abstracting the byte/count thresholds.
  // Read the persisted tail inside the committing transaction. Another tab
  // may have appended or compacted since begin.
  action commit(p) = {
    val batch = s.writing.get(p)
    val combined = widgetKeys.mapBy(k => s.tail.get(k).union(forKey(batch, k)))
    nondet compact = widgetKeys.filter(k => forKey(batch, k) != Set()).powerset().oneOf()
    all {
      batch != [],
      s' = { ...s,
        checkpoint: widgetKeys.mapBy(k =>
          if (compact.contains(k)) s.checkpoint.get(k).union(combined.get(k)) else s.checkpoint.get(k)),
        tail: widgetKeys.mapBy(k => if (compact.contains(k)) Set() else combined.get(k)),
        committed: s.committed.set(p, s.committed.get(p).concat(batch)),
        pending: s.pending.set(p, s.pending.get(p).slice(batch.length(), s.pending.get(p).length())),
        writing: s.writing.set(p, []) }
    }
  }
  action step = any {
    {
      nondet p = tabs.oneOf()
      any {
        begin(p), commit(p), abort(p),
        { nondet k = widgetKeys.oneOf() any { openKey(p, k), edit(p, k) } }
      }
    },
    all { s.pending == empty, s' = s }
  }

  invariant OneSeed = tabs.forall(p => widgetKeys.forall(k =>
    s.seen.get(p).get(k) == 0 or s.seen.get(p).get(k) == s.seed.get(k)))
  invariant PendingPrefix = tabs.forall(p => and {
    s.committed.get(p).concat(s.pending.get(p)) == s.issued.get(p),
    s.writing.get(p) == s.pending.get(p).slice(0, s.writing.get(p).length())
  })

  // A crash leaves exactly the committed edits recoverable, even if the
  // live tabs had additional uncommitted changes.
  val committedIDs = tabs.map(p => s.committed.get(p).indices().map(i => s.committed.get(p)[i])).flatten()
  invariant Recovery = widgetKeys.forall(k => and {
    s.checkpoint.get(k).intersect(s.tail.get(k)) == Set(),
    s.checkpoint.get(k).union(s.tail.get(k)) == committedIDs.filter(id => id._3 == k)
  })
  // Retries continue and storage eventually permits a commit.
  temporal Drain = tabs.forall(p => begin(p).weakFair(s) and commit(p).strongFair(s)) implies
    eventually(always(s.committed == s.issued))
}
