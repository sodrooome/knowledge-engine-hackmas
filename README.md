# knowledge-engine-hackmas

A personal agent that answers questions from my Obsidian vault, with citations.
It runs on a [Fly.io Sprite](https://fly.io/sprites/), and the agent's Claude calls go through a Sprites connector, so the Anthropic key never sits on the machine.
Built for [Hack-mas 2026](https://fly.io/hackmas/).

## What's new here vs. what's reused

- **Reused:** [`knowledge-engine`](https://github.com/sodrooome/knowledge-engine), my existing library
  (markdown parsing, chunking, embeddings, LanceDB store, MCP `search_vault` tool), installed from npm.
- **Built during Hack-mas (this repo):** running it on a Sprite, routing the agent's Claude calls through
  the Fly.io Anthropic connector, and wiring Claude Code on the Sprite into a personal agent over the vault.

## Run it on a Sprite

1. In the Fly.io dashboard: **Sprites → Connectors → Add connector** (Anthropic). Access policy:
   name prefix `prod-flyio-hackmas`, label `env:production`. Name the Sprite to match.
2. On the Sprite:

   ```bash
   git clone <this repo> && cd knowledge-engine-hackmas
   npm ci
   cp .env.example .env              # connector base URL + embedding key
   # put your vault at ./vault (git clone, rsync, ...)
   npm run index -- ./vault
   npm run query -- "When have I written about eventual consistency?"
   ```

3. Start the agent: `npm run agent`. It runs Claude Code with the connector env, and Claude Code picks up
   `.mcp.json`, which gives it the `search_vault` tool.
