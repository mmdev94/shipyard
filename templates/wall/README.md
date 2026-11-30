# {{SITE_NAME}}

[![Deploy to ms.computer](https://github.com/{{OWNER}}/{{REPO}}/actions/workflows/ms-computer.yml/badge.svg)](https://github.com/{{OWNER}}/{{REPO}}/actions/workflows/ms-computer.yml)

Live on [ms.computer](https://ms.computer) — every push to `main` redeploys it at the same address, and the notes come along.
Started from a [Shipyard](https://github.com/mmdev94/shipyard) template.

- `index.html` — the page.
- `store.config.json` — what it keeps. `own`: only whoever wrote an entry can change it. `shared`: anyone can. Put your device key in `admins` (the page prints it with `store.me` in the browser console) to be able to remove anyone’s entry with `store.moderate('notes', owner, key)`, or all of theirs with `store.moderateAll('notes', owner)`.
- `shipyard-store/` — the storage library. Plain JavaScript, no dependencies.

Everything stored is public: no passwords or private data.
