# PocoToko

**Context hygiene and model-routing utilities for Claude Code.**

Long sessions degrade reasoning quality and burn tokens on bloated context windows, while `/compact` often drops key implementation details. PocoToko gives you a live token meter, structured session hand-offs, and model-routing rules—with zero external dependencies.

```text
chat 112k getting long (warn 100k/150k)

Work in flight: Added validation to the import form.
Next step: Run the import tests and check the error for an empty file.
Key files: src/import.js, tests/import.test.js
Open decision: Confirm the empty-file message with the maintainer.
```

## Why Use PocoToko?
* **Catch context bloat early.** A live status-line meter warns you before context rot sets in.
* **Reset without amnesia.** Generate a concise hand-off note so a fresh session picks up right where you left off.
* **Cut subagent token burn.** Route helper calls and subagents to faster, lower-cost models automatically.
* **Zero dependencies.** Pure Node.js built-ins; tested across Windows, macOS, and Linux.

## Quick Start
Requires **Node.js 22+** and **Claude Code 2.1.329+**.

```bash
claude plugin install pocotoko --marketplace robguida/pocotoko
```

1. Enable the status-line meter in your project: `/pocotoko:meter-statusline`
2. Before resetting a long session, generate a checkpoint: `/pocotoko:handoff`
3. Open a fresh session and paste the hand-off note (or point Claude to the saved file).

*(Using the VS Code extension or installing manually? See [docs/install.md](docs/install.md).)*

## Optional: Local Doc Search
Install the companion MCP server to run fast keyword searches over opted-in project notes without loading entire files into context:

```bash
claude plugin install pocotoko-search@pocotoko
```

* **Opt-in only.** Nothing is indexed until you add a folder via `/plugin configure`.
* **Local storage.** Indexes live unencrypted in your local Claude plugin data folder—never index secrets or regulated data.
* **Full details.** Read [docs/search.md](docs/search.md) for exclusion rules, Windows permissions, and enterprise MCP notes.

## Documentation
* [Installation & Troubleshooting](docs/install.md) — VS Code setup, manual installs, Windows PATH details, and uninstall steps.
* [Session Limits & Hand-Offs](docs/session-limits.md) — Configuring the meter thresholds and hand-off workflow.
* [Model & Effort Routing](docs/dynamic-modeling.md) — Cutting token usage on helper calls and subagents.
* [Prompt Cache & Token Habits](docs/prompt-cache.md) — Keeping caches warm and sessions lean.
* [ChatGPT & Portable Skills](docs/chatgpt.md) — Using the portable skills and desktop meter outside Claude Code.

## License
MIT — see [LICENSE](LICENSE).
