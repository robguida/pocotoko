# Using PocoToko in ChatGPT

## ChatGPT in a browser

Open your ChatGPT Project, open **Project settings**, and append the [project instructions](../src/core/chatgpt/project-instructions.txt) to its Instructions field. Start a chat in that Project, do some work and ask **“Give me a PocoToko handoff.”** Paste the note into a fresh chat in the same Project. Attach any files it identifies that the new chat needs.

For plugin distribution, [the portable core](../src/core/chatgpt/) contains a root manifest and two skills, `handoff` and `model-routing`. Package the manifest and the skills directory at the root of a ZIP and include the repository license. This version returns the handoff in chat. The routing skill gives advice for the controls available in the current client and explains OpenAI API prompt caching.

## Local desktop installation

Use Node.js 22 or later installed outside the project. From the checkout, run:

```sh
node scripts/build-chatgpt.mjs
```

The last output line is the absolute path to a new local marketplace. Keep that folder on this machine. The builder pins the local Node executable for search and the meter. Rebuild after moving Node or switching computers. On Windows the meter defaults to PowerShell. If your hook runner uses Command Prompt, run the builder with `--windows-cmd`.

In a local client with the Codex CLI, substitute the printed path for the placeholder below. You can also use the desktop Plugins Directory's local marketplace option where available.

```sh
codex plugin marketplace add "<printed marketplace path>"
```

In the desktop Plugins Directory, select **PocoToko** as the source and install `pocotoko`. Review and trust its local hooks if prompted, then open a fresh local thread. Install `pocotoko-search` separately if you want local search. The build command only creates the packages. Registration and installation are separate actions.

### Chat meter

After a completed main-thread model request, the meter records the reported input count. It displays a threshold warning at the next prompt. The warning describes the last measured request. Cached input is already included. Failed attempts, helper calls and compaction requests do not add to the count. A completed request with unavailable usage clears the sample. A post-compaction event clears the old sample and rearms warnings.

Defaults are a first warning at 100,000 input tokens, a handoff suggestion at 150,000 and a repeat interval of 50,000. To customize, put `meter-config.json` at the root of the desktop host's `PLUGIN_DATA` directory for the core plugin. Supported options are `soft_tokens`, `hard_tokens`, `repeat_every_tokens` and `handoff_note`. Handoffs appear directly in the conversation. The browser Project instructions provide on-demand handoffs without this meter.

### Enable one project for search

Create a `.pocotoko/search` directory under your user home and a `search-config.json` file inside it. Use an absolute path for each folder you authorize. The example shows the structure. Replace the example with the actual folder where the local session starts. On Windows a drive-qualified path using forward slashes also works.

```json
{
  "projects": ["/absolute/path/to/project"],
  "never_folders": ["private-notes"]
}
```

Start a new local thread in that exact folder and ask **“Use the local search status tool. Which folder is bound?”** The server binds once to its launch working directory. If the host starts it elsewhere, it stays off for that project. A client with a per-project stdio configuration can set the server's `cwd` to the authorized folder. Avoid pinning one project's folder in a shared configuration.

Search stores an unencrypted text index in `.pocotoko/search/indexes` under your home directory. Returned excerpts enter the chat. The file exclusions and best-effort secret scan are described in the [search guide](search.md). Remove a folder from `projects` and restart to disable indexing for it. An `OFF` file in this search data directory disables search. Disabling a project leaves its existing index on disk. After stopping the server, you can remove its index. Keep any settings you want to reuse.

## Verification

Run the portable package, stdio search and hook checks from the checkout:

```sh
node --test tests/chatgpt/port.test.cjs tests/search/golden.test.cjs
```

The tests launch the packaged search entry, check that it starts disabled, retrieve an opted-in note by result ID, and verify that an excluded note stays out of the index. They exercise desktop request and compaction events using controlled inputs in an isolated profile. These checks do not include a signed-in ChatGPT installation.

Platform references: [plugin packaging](https://developers.openai.com/plugins/build/plugins), [local MCP servers](https://developers.openai.com/plugins/deploy/desktop-only), [hook events](https://learn.chatgpt.com/docs/hooks), [Projects](https://help.openai.com/en/articles/10169521-projects-in-chatgpt), [model and effort controls](https://developers.openai.com/codex/subagents), and [API prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching).
