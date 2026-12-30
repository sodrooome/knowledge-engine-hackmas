---
tags: [testing, distributed-systems, reliability]
---

# Chaos engineering

Deliberately break things in a controlled way to learn how the system behaves:
kill nodes, add latency, cut the network.

1. Define steady state (e.g. error rate under 0.1%).
2. Form a hypothesis: "losing one node keeps steady state".
3. Inject the fault, small blast radius first.
4. Compare, fix, repeat.

It's how you verify your [[CAP theorem]] choice and that retries are safe
([[Idempotency]]). It sits above the [[Testing pyramid]].
