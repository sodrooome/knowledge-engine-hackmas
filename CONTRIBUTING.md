# Contributing

Thanks for taking the time to help. Bug reports, fixes, and small features are all welcome.

## Before you start

- **Bugs:** open an issue with what you did, what you expected, and what happened. Leave out your notes, questions, keys, and your Sprite URL.
- **Features:** open an issue first for anything bigger than a small fix, so we can agree on the approach before you write it.
- **Security problems:** don't open a public issue. Contact the maintainer privately through GitHub.

## Set up

You need Node.js 20 or later (CI runs Node 24) and an [OpenRouter](https://openrouter.ai/) key for embeddings.

```bash
git clone https://github.com/sodrooome/knowledge-engine-hackmas.git && cd knowledge-engine-hackmas
make install
```

Then follow [Run locally](README.md#run-locally) in the README: `make demo` serves the app on the bundled demo vault at http://localhost:3000. Run `make` to list every target.

## Make your change

1. Branch from `main`: `feat/<topic>`, `fix/<topic>`, or `docs/<topic>`.
2. Keep it small and focused: one fix or feature per pull request.
3. Follow what's already there:
   - **No framework.** The server is plain Node (`server.mjs`), the page is plain ES modules in `public/js/`. Prefer the standard library and native browser features over new dependencies.
   - **Privacy.** Never log question text, note contents, or keys, and never send the BYOK key back to the browser. Keep secrets and connector IDs out of committed files.
   - **Accessibility.** Keep buttons real `<button>`s, keep visible focus, and respect `prefers-reduced-motion` for any animation.
4. Add or update tests for the behavior you changed (`tests/unit/` for pure functions, `tests/integration/` for the server). The tests run offline against fake embedding and Claude services, so they need no keys.
5. Update the README if you change a feature, setting, or endpoint, and add a line under `[Unreleased]` in `CHANGELOG.md`.

## Check before you push

```bash
make format   # Prettier
make check    # syntax check + formatting
make test     # unit + integration tests
```

CI runs `make check` and `npm test` on every pull request, and both must pass.

## Commits and pull requests

- Write commit messages in the [Conventional Commits](https://www.conventionalcommits.org/) style: `feat(ui): …`, `fix(server): …`, `docs: …`, `test: …`, `chore: …`.
- In the pull request, say what changed and why, how you tested it, and add a screenshot or GIF for visible changes.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
