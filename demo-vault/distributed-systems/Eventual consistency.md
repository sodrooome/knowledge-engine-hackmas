---
tags: [distributed-systems]
---

# Eventual consistency

If no new writes happen, all replicas eventually return the same value.
It's the AP side of the [[CAP theorem]].

Conflicts are resolved with last-writer-wins, [[Vector clocks]], or CRDTs.
Clients should make writes safe to retry: see [[Idempotency]].

Real-world feel: a profile picture update that shows up on one device a few
seconds before another. #consistency
