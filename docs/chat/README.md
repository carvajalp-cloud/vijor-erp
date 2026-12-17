# docs/chat — hand-off from the Claude chat (claude.ai)

Pablo also works with Claude in the claude.ai chat (sales, marketing, documents, specs). That chat cannot run
the WSL dev stack, the tests or a deploy, so everything it produces arrives here, on a `chat/<date>-<topic>`
branch pushed to GitHub, and Claude Code in VS Code applies it.

## How it works

1. The chat pushes a branch `chat/<date>-<topic>`. It holds:
   - its deliverables under `docs/chat/` (PDFs, JSON, specs);
   - one task file per request under `docs/chat/tareas/`;
   - an updated `docs/chat/PENDIENTES.md`.
2. Claude Code, at the start of a session, or when the work in progress is finished and committed:
   1. runs `git fetch origin` and lists `git branch -r --list 'origin/chat/*'`;
   2. merges each new `chat/*` branch into `main` (docs only; no code changes come from the chat);
   3. works the open items of `PENDIENTES.md` in order, one phase branch each, under the normal rules of
      `CLAUDE.md` (tests, demo, the owner's «aprobado»);
   4. ticks each item with the commit hash.
3. **Deploys:** none without the owner's explicit confirmation, as everywhere else in this repo. The chat never deploys
   and never pushes to `main`.
4. **Conflicts:** if a task contradicts the code or `CLAUDE.md`, Claude Code stops and asks Pablo. It does not guess.
   The code and `CLAUDE.md` win over the chat's assumptions about file paths.

## Folders

- `PENDIENTES.md`: the queue (Spanish summary + links).
- `tareas/`: one file per request, with what, where and how to verify.
- `fichas/`: service datasheets (PDF, one per service + catalogue).
  - `servicios-vijor.json` is the single source of their copy (tratamiento «tú», as `CLAUDE.md` requires).
- `documentos/`: other documents the owner approved in the chat:
  - service flows and architecture spec;
  - the saleswoman's 90-day plan.
