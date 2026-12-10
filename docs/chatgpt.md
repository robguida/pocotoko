# Using PocoToko in ChatGPT

## ChatGPT in a browser

Open your ChatGPT Project, open **Project settings**, and append the [project instructions](../src/core/chatgpt/project-instructions.txt) to its Instructions field. Start a chat in that Project, do some work and ask **“Give me a PocoToko handoff.”** Paste the note into a fresh chat in the same Project. Attach any files it identifies that the new chat needs.

For plugin distribution, [the portable core](../src/core/chatgpt/) contains a root manifest and two skills, `handoff` and `model-routing`. Package the manifest and the skills directory at the root of a ZIP and include the repository license. This version returns the handoff in chat. The routing skill gives advice for the controls available in the current client and explains OpenAI API prompt caching.

## Local desktop installation

Use Node.js 22 or later installed outside the project. From the checkout, run:

```sh
node scripts/build-chatgpt.mjs
```

The last output line is the absolute path to a new local marketplace. Keep that folder on this machine. The builder pins the local Node executable for search and the meter. Rebuild after moving Node or switching computers. On Windows the builder writes the hook's Windows command (`commandWindows`) in PowerShell form. Run the builder with `--windows-cmd` to write it in Command Prompt form instead. Which shell the host uses for that command is not documented yet (see "Not yet proven").

With the Codex CLI, substitute the printed path for the placeholder below. The packaging guide accepts a local folder as a marketplace source.

```sh
codex plugin marketplace add "<printed marketplace path>"
```

Restart the desktop app so the marketplace appears. In the Plugins Directory, choose the **PocoToko** marketplace as the source and install `pocotoko`. The host skips plugin hooks until you review and trust them, so trust its local hooks when asked, then open a fresh local thread. Install `pocotoko-search` separately if you want local search. The build command only creates the packages. Registration and installation are separate actions.

### Chat meter

After a completed main-thread model request, the meter records the reported input count. It displays a threshold warning at the next prompt. The warning describes the last measured request. Failed and cancelled attempts do not add to the count. A request that the host marks as a helper call does not add to the count either. A completed request with unavailable usage clears the sample. A post-compaction event clears the old sample and rearms warnings. Which token counts the host reports, and whether it marks every helper or compaction request, is not documented yet (see "Not yet proven").

Defaults are a first warning at 100,000 input tokens, a handoff suggestion at 150,000 and a repeat interval of 50,000. To customize, put `meter-config.json` at the root of the core plugin's data folder, the folder that the host's `PLUGIN_DATA` variable names. The host docs do not say where that folder is on disk. After the first completed request the meter has made a `state` folder inside it, holding a `sessions` folder with `sample-*.json` files, so you can find the data folder by searching for those files. Supported options are `soft_tokens`, `hard_tokens`, `repeat_every_tokens` and `handoff_note`. Handoffs appear directly in the conversation. The browser Project instructions provide on-demand handoffs without this meter.

### Enable one project for search

Create a `.pocotoko/search` directory under your user home and a `search-config.json` file inside it. Use an absolute path for each folder you authorize. The example shows the structure. Replace the example with the actual folder where the local session starts. On Windows a drive-qualified path using forward slashes also works.

```json
{
  "projects": ["/absolute/path/to/project"],
  "never_folders": ["private-notes"]
}
```

In this file every list must be a JSON array of non-empty text entries: `projects`, `never_folders`, `never_globs` and `never_terms`. A list written any other way turns search off, with a warning in the status tool. For example, `"projects": "/a,/b"` (one comma-separated string) turns search off. It is not read as two folders.

Start a new local thread in that exact folder and ask **“Use the local search status tool. Which folder is bound?”** The server binds once to its launch working directory. If the host starts it elsewhere, it stays off for that project. Which folder the host starts it in, and whether a per-project `cwd` setting works, is not proven yet (see "Not yet proven"). Avoid pinning one project's folder in a shared configuration.

Search stores an unencrypted text index in `.pocotoko/search/indexes` under your home directory. Returned excerpts enter the chat. The file exclusions and best-effort secret scan are described in the [search guide](search.md). Remove a folder from `projects` and restart to disable indexing for it. An `OFF` file in this search data directory disables search. Disabling a project leaves its existing index on disk. After stopping the server, you can remove its index. Keep any settings you want to reuse.

## Verification

Run the portable package, stdio search and hook checks from the checkout:

```sh
node --test tests/chatgpt/port.test.cjs tests/search/golden.test.cjs
```

The tests launch the packaged search entry, check that it starts disabled, retrieve an opted-in note by result ID, and verify that an excluded note stays out of the index. They exercise desktop request and compaction events using controlled inputs in an isolated profile. These checks do not include a signed-in ChatGPT installation.

## Not yet proven

Neither the host docs nor the tests here settle these points, and no signed-in ChatGPT installation has checked them yet.

- **PENDING:** which fields the host puts inside `token_usage`. The hook docs list `token_usage` as "token counts for the attempt" and name no fields in it. The meter reads `input_tokens`. If the host uses another name, every request clears the sample and the meter never warns. Whether that count already includes cached input is not documented either.
- **PENDING:** whether the host sends a `kind` field. The hook docs list none. The meter measures a completed request with no `kind`, and skips one whose `kind` is not `sampling`. Without that field, a compaction request cannot be told apart, so it may count as the last measured request. The docs also do not give the order of a compaction request's `PostModelRequest` and the `PostCompact` event. If `PostCompact` comes first, the compaction request's count stays as the last measured request until the next completed request replaces it.
- **PENDING:** whether every helper request carries `agent_id` or `agent_type`. The docs say these arrive "when available".
- **PENDING:** which shell runs the hook's Windows command. The docs describe `commandWindows` as an optional Windows-only override and do not name the shell. The default build writes PowerShell form; `--windows-cmd` writes Command Prompt form.
- **PENDING:** where the core plugin's data folder (`PLUGIN_DATA`) is on disk. The docs call it the plugin's writable data directory and give no path.
- **PENDING:** which folder the host starts the search server in. `mcp.json` sets no `cwd`, because search binds to the folder it starts in. The vendor's example sets `cwd` to the plugin folder. If the host does that, or defaults to it, search stays off in every project, and the status tool reports "refused: the folder is the plugins folder or inside it". Whether a client's per-project stdio configuration can set `cwd` to the authorized folder is not proven either.

Platform references: [plugin packaging](https://developers.openai.com/plugins/build/plugins), [local MCP servers](https://developers.openai.com/plugins/deploy/desktop-only), [hook events](https://learn.chatgpt.com/docs/hooks), [Projects](https://help.openai.com/en/articles/10169521-projects-in-chatgpt), [model and effort controls](https://developers.openai.com/codex/subagents), and [API prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching).
