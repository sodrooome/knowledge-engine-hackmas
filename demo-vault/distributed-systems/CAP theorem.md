---
tags: [distributed-systems, theory]
---

# CAP theorem

During a network **partition**, a distributed data store must choose between
**consistency** (every read sees the latest write) and **availability** (every
request gets a response).

- CP systems refuse some requests to stay correct, e.g. a [[Consensus with Raft|Raft]] cluster without a majority.
- AP systems keep answering and reconcile later, see [[Eventual consistency]].

Partitions are not optional in real networks, so the real choice is C or A _when_ one happens.
[[Chaos engineering]] is how you find out which one your system actually picks.

Related: [[PACELC]] extends this to the no-partition case (latency vs consistency).

#distributed-systems
