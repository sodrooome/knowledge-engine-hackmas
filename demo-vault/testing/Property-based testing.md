---
tags: [testing]
---

# Property-based testing

Instead of writing examples, describe a **property** that must always hold, and
let the tool generate hundreds of random inputs, then shrink any failure to the
smallest case.

Example properties:

- `decode(encode(x)) == x`
- sorting twice equals sorting once (that's [[Idempotency]])
- in [[Consensus with Raft|Raft]], two leaders never exist in the same term

Good at finding the edge cases a [[Testing pyramid]] of hand-written examples misses.

#testing
