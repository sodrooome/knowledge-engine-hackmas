---
tags: [distributed-systems, algorithms]
---

# Consensus with Raft

Raft keeps a replicated log identical on a cluster of nodes.

## Leader election

Nodes start as followers. If a follower hears no heartbeat before its election
timeout, it becomes a candidate and asks for votes. A majority makes it leader
for that **term**.

## Log replication

The leader appends client commands to its log and sends them to followers.
An entry is **committed** once a majority stores it.

## Why majorities

Any two majorities overlap in at least one node, so a new leader always knows
every committed entry. This is why a 5-node cluster survives 2 failures, and why
Raft is a CP system in [[CAP theorem]] terms.

Testing tip: Raft bugs hide in timing; see [[Property-based testing]] and [[Chaos engineering]].
