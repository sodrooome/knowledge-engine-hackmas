---
tags: [testing]
---

# Testing pyramid

Many fast tests at the bottom, few slow ones at the top.

## Unit tests

Fast, isolated, run on every save.

## Integration tests

Check components together: database, queues, HTTP. Good place for the retry
behaviour from [[Idempotency]].

## End-to-end tests

Few, slow, brittle, but they catch what users see.

The pyramid assumes one process. For distributed systems add
[[Property-based testing]] and [[Chaos engineering]] on top.

#testing #quality
