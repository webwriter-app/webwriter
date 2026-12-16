// One host journal, two learners and two immutable submission IDs per learner.
// Session metadata is already durable. A learner retains its Y.Doc across
// transport loss and retries the same IDs in a reconnect hello.
module LiveRecovery {
  pure val learners = Set(1, 2)
  pure val limit = 2
  type Id = (int, int)
  type Batch = List[Id]
  type Write = { batch: Batch, through: int }
  type State = {
    local: int -> Batch, connected: Set[int], received: Batch, pending: Batch, writes: List[Write],
    disk: List[Batch], through: int, phase: str, replay: Batch, cursor: int
  }
  var s: State

  pure def ids(xs): (Batch) => Set[Id] = xs.indices().map(i => xs[i])
  pure def flattenBatches(batches): (List[Batch]) => Batch =
    batches.foldl([], (out, batch) => out.concat(batch))
  pure val start: State = {
    local: learners.mapBy(_ => []), connected: learners, received: [], pending: [], writes: [],
    disk: [], through: 0, phase: "open", replay: [], cursor: 0
  }
  val initial = s == start
  action init = s' = start

  action submit(p) = {
    val sent = s.local.get(p)
    all {
      s.phase == "open", sent.length() < limit,
      s' = { ...s, local: s.local.set(p, sent.append((p, sent.length() + 1))) }
    }
  }
  action connection(p, online) = all {
    s.phase == "open", online != s.connected.contains(p),
    s' = { ...s, connected: if (online) s.connected.union(Set(p)) else s.connected.exclude(Set(p)) }
  }

  // Stale or duplicate updates integrate each struct only once. received
  // records first arrival independently of the CRDT presentation order.
  action receive(p, count) = {
    val sent = s.local.get(p)
    val fresh = sent.slice(0, count).select(id => not(ids(s.received).contains(id)))
    all {
      s.phase == "open", s.connected.contains(p), 1.to(sent.length()).contains(count),
      s' = { ...s, received: s.received.concat(fresh), pending: s.pending.concat(fresh) }
    }
  }
  val running = Set("open", "closing").contains(s.phase)
  val stopped = Set("finished", "crashed").contains(s.phase)
  val done = stopped and s.cursor == s.disk.length()

  // flush() splices pending updates synchronously. Its promise queues the
  // write even when a preceding transaction hasn't finished yet.
  action flush = all {
    running, s.pending != [],
    s' = { ...s, writes: s.writes.append({ batch: s.pending, through: s.received.length() }), pending: [] }
  }
  // One atomic IndexedDB transaction for batch and session metadata.
  // through records how many submissions the last completed flush covered.
  action commit = all {
    running, s.writes != [],
    s' = { ...s, disk: s.disk.append(s.writes[0].batch),
      through: s.writes[0].through, writes: s.writes.tail() }
  }
  action finish = all { s.phase == "open", s' = { ...s, phase: "closing" } }

  // A crash may discard volatile work. A clean finish must drain it.
  val drained = s.phase == "closing" and s.writes == [] and s.pending == []
  action stop = all {
    running,
    s' = { ...s, phase: if (drained) "finished" else "crashed", writes: [], pending: [] }
  }
  action read = all {
    stopped, s.cursor < s.disk.length(),
    s' = { ...s, cursor: s.cursor + 1, replay: s.replay.concat(s.disk[s.cursor]) }
  }
  action step = any {
    {
      nondet p = learners.oneOf()
      any {
        submit(p), connection(p, false), connection(p, true),
        { nondet k = 1.to(s.local.get(p).length()).oneOf() receive(p, k) }
      }
    },
    flush, commit, finish, stop, read, all { done, s' = s }
  }

  val persisted = flattenBatches(s.disk)
  val prefix = s.received.slice(0, s.through)
  pure def unique(xs): (Batch) => bool = ids(xs).size() == xs.length()
  invariant ExactlyOnce = and {
    unique(s.received), unique(s.replay),
    ids(s.received).subseteq(learners.map(p => ids(s.local.get(p))).flatten()),
    persisted == prefix,
    s.phase == "finished" implies s.through == s.received.length(),
    s.replay == flattenBatches(s.disk.slice(0, s.cursor)),
    done implies s.replay == prefix
  }
  val queued = s.writes.foldl([], (out, w) => out.concat(w.batch))
  invariant NoGaps = running implies persisted.concat(queued).concat(s.pending) == s.received

  // A disconnected learner eventually reconnects. Full history reaches
  // the live host if delivery is enabled infinitely often.
  action cleanStop = all { drained, stop }
  temporal fair = and {
    learners.forall(p => connection(p, true).weakFair(s) and
      receive(p, s.local.get(p).length()).strongFair(s)),
    flush.weakFair(s), commit.weakFair(s), read.weakFair(s), cleanStop.weakFair(s)
  }
  temporal Drain = fair implies ((s.phase == "closing") leadsTo stopped)
  temporal Recover = fair implies (stopped leadsTo done)
  temporal Delivery = fair implies learners.forall(p => 1.to(limit).forall(n =>
    ids(s.local.get(p)).contains((p, n)) leadsTo (ids(persisted).contains((p, n)) or s.phase != "open")
  ))
}
