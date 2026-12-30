---
tags: [distributed-systems, api-design]
---

# Idempotency

An operation is idempotent if doing it twice has the same effect as doing it once.

Networks drop responses, so clients retry, and retries must not charge a card
twice. Common pattern: the client sends an **idempotency key**; the server stores
the result per key and returns the stored result on a repeat.

Connects to:

- [[Eventual consistency]]: retries are normal there.
- [[Testing pyramid#Integration tests]]: test the retry path explicitly.
- [[Chaos engineering]]: inject dropped responses and check nothing doubles.

#reliability
