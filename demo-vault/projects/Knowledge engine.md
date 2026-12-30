---
tags: [project, rag]
---

# Knowledge engine

My RAG pipeline over an Obsidian vault: markdown, then chunks, then embeddings,
stored in LanceDB, and searched by meaning.

## Design notes

- Every embedding model gets its own table, so switching models never overwrites an index.
- Re-indexing must be safe to repeat, an [[Idempotency]] concern.
- Read consistency mattered: a long-lived server must see rows written by the
  indexer, a small [[Eventual consistency]] lesson.
- Tested with a [[Testing pyramid]] of unit tests plus an end-to-end smoke run.

Used in [[Fly.io Hack-mas 2026]]. #rag #typescript
