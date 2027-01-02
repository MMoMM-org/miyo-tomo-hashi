# Configuration

All settings live under **Settings → MiYo Tomo Hashi**, listed in the settings sidebar with the **橋** icon. The settings tab needs **Obsidian 1.14.4 or newer** (see [Installation](installation.md#requirements)).

The tab opens with a header row — plugin name, version, author, a **Documentation** link, the tagline and the Hashi hanko — followed by four groups, in this order:

1. [Tomo chat](#tomo-chat) — drives the [Session View](session-view.md)
2. [Tomo context](#tomo-context) — drives the loopback [context bridge](context.md)
3. [Instruction executor](#instruction-executor) — drives the [Instruction Executor](instruction-executor.md)
4. [Suggestions editor](#suggestions-editor) — scopes the pickers of the [Suggestions Editor](suggestions-editor.md), followed by the **Location folders** and **Tag filters** lists

Every change is saved as soon as you make it; there is no Save button.

> Screenshot — settings tab overview. *Note: this image shows the layout before Obsidian 1.14.4 and will be re-shot.*
<p align="center">
  <img src="../assets/settings-tab-chat-context.png" alt="MiYo Tomo Hashi settings tab — Tomo chat and Tomo context groups" width="720" />
</p>

## Find a setting with settings search

Every setting in this tab shows up in Obsidian's settings search, so you can type a setting name instead of opening the tab. Search also matches related terms. For example:

| Search for | Finds |
|---|---|
| `docker`, `label`, `instance` | **Container component**, **Connection** |
| `IDE`, `websocket`, `bridge` | Every row in **Tomo context** |
| `preview`, `silent` | **Execution mode** |
| `trash`, `delete` | **Clean up after full apply** |
| `scripts`, `policy` | **Hooks directory**, **Hooks** |
| `picker`, `prefix`, `subfolders` | **Template folder**, **Location folders**, **Tag filters** |

The header row and the individual list entries are not searchable.

---

## Tomo chat

> Screenshot — connection row, Disconnected state showing the **Connect** button. *Note: this image shows the layout before Obsidian 1.14.4 and will be re-shot.*
<p align="center">
  <img src="../assets/settings-connection.png" alt="Tomo chat group in Settings — Connect button and connection status" width="720" />
</p>

| Setting | What it does | Default |
|---|---|---|
| **Container component** | Docker label value matched as `miyo.component=<value>`. Only containers carrying this label appear in the [instance picker](chat.md#picking-a-tomo-instance). Change it to point Hashi chat at a different container fleet (e.g. `stories`) instead of Tomo. Leave blank for the default. | `tomo` |
| **Connection** | Shows the live connection state — *Disconnected*, *Attaching to …*, *Reconnecting to … (attempt N)…*, *Connected to …* — and one button: **Connect** opens the [instance picker](chat.md#picking-a-tomo-instance) when disconnected, **Disconnect** tears the session down when connected. | n/a |

Two more values are persisted but not shown in this tab:

- **`chosenInstanceName`** — the last instance you picked. Used for [auto-reconnect](chat.md#auto-reconnect-on-load) when the plugin loads. Survives Obsidian Sync — see the [Sync warning](chat.md#obsidian-sync-warning). Default `null`.
- **`zoomLevel`** — terminal zoom (0.5× / 1× / 1.5×), set in the chat-view header. Default `1`.

The connection state itself is **not** persisted. A plugin reload always re-attaches via the [auto-reconnect](chat.md#auto-reconnect-on-load) path.

---

## Tomo context

Tomo context is **off by default**. When enabled it runs a loopback-only WebSocket bridge that hands Tomo (Claude Code) your live editor context — active file, cursor, and selection. The full enable and Tomo-wiring walkthrough lives in [Context](context.md).

| Setting | What it does | Default |
|---|---|---|
| **Status** | Live bridge state — *Stopped*, *Running on 127.0.0.1:{port} — N client(s)*, or *Error: …*. | n/a |
| **Enable** | Run the bridge server. Off means no socket is opened at all. | **Off** |
| **Port** | Loopback port for the bridge: 1024–65535, not `23026` (reserved for [Kado](https://github.com/MMoMM-org/miyo-kado)). Locked while the bridge is running — turn **Enable** off to change it. An invalid value shows a message under the field and is not saved. | `23027` |
| **Auth token** | Bearer token (`hashi_<UUID>`) checked in the `x-claude-code-ide-authorization` header before the WebSocket handshake; a wrong or missing token gets HTTP 401. **Copy** puts it on the clipboard; **Regenerate** asks for confirmation, then issues a new token and disconnects connected clients. | Generated the first time the bridge starts |

The bridge binds `127.0.0.1` only, never `0.0.0.0`; it is not reachable from any other host. The token is stored in cleartext in `data.json` (see [Where it's stored](#where-its-stored)) by design — loopback-only, single user. Copying the token and port into Tomo and troubleshooting the connection are covered in [Context](context.md); the inbound-surface trust statement is in [PRIVACY.md](../PRIVACY.md).

---

## Instruction executor

> Screenshot — Instruction executor group. *Note: this image shows the layout before Obsidian 1.14.4 and will be re-shot.*
<p align="center">
  <img src="../assets/settings-tab-instruction-executor.png" alt="Instruction executor group in Settings — Tomo inbox folder, Execution mode, Run log retention, Clean up after full apply, Hooks directory, Hooks, Debug logging" width="720" />
</p>

| Setting | What it does | Default |
|---|---|---|
| **Tomo inbox folder** | Vault-relative path to the folder Hashi watches for `*_instructions.json` files. Checked by the [path safety guard](#path-safety-guard). | *empty* — set this before the first run |
| **Execution mode** | How the executor presents a run before executing: **Confirm before run**, **Auto-run with preview**, or **Silent**. See [execution modes](instruction-executor.md#execution-modes). | **Confirm before run** |
| **Run log retention** | **Always keep** writes a log every run; **Only after failed runs** deletes the log when no action failed. A [refused](instruction-executor.md#stale-write-guards) change counts as failed, so that log is kept. | **Always keep** |
| **Clean up after full apply** | When on, an instruction set is removed once every action is handled — applied, already correct, or dropped by you in the Instruction Fixer (together with what depended on it): its source docs (`tomo.sources`, e.g. the suggestions doc) and the instructions doc (`.md` + `.json`) go to the trash, per Obsidian's *Deleted files* setting. One failed, refused or cancelled action, or one that waits for such an action, keeps the whole set. A source whose deletion was not applied is kept; the other sources are trashed. See [cleanup](instruction-executor.md#cleanup-after-full-apply). | **Off** |
| **Hooks directory** | Vault-relative path scanned for `before-*.cjs` / `after-*.cjs` hook scripts. Checked by the [path safety guard](#path-safety-guard). | `.tomo-hashi/hooks` |
| **Hooks** | Policy for executing user-authored hook scripts: **Enabled**, **Disabled** (the kill switch), or **Ask** (a disclosure modal before a hook file first runs; **Always enable** there is kept across restarts until the file changes). A change applies to the next run. See [hooks policy](hooks.md#policy). | **Ask** |
| **Debug logging** | Write verbose executor output to the developer console (`Cmd/Ctrl+Shift+I`). | **Off** |

### Folder fields

**Tomo inbox folder**, **Hooks directory** and **Template folder** (below) are folder fields: start typing and pick a folder from the suggestions, or type the path in full. Hidden folders — those starting with a dot, like the default `.tomo-hashi/hooks` — are not offered as suggestions; type them.

### Path safety guard

**Tomo inbox folder** and **Hooks directory** reject:

- Absolute paths (`/foo`, `\foo`)
- Windows drive letters (`C:`)
- `..` segments anywhere in the path
- Empty segments (`a//b`)

A rejected path shows a message under the field (for example `Invalid path (absolute path)`) and is not saved; the previous value stays in effect.

---

## Suggestions editor

Three settings scope the fuzzy pickers of the [Suggestions Editor](suggestions-editor.md#settings) so they only offer what's relevant to your vault. **Template folder** sits in the **Suggestions editor** group; **Location folders** and **Tag filters** are lists directly below it.

| Setting | What it does | Default |
|---|---|---|
| **Template folder** | Limit the template picker to this one folder. Empty = default template search. This field has no path check. | *empty* |
| **Location folders** | Limit the location picker to these folders (subfolders included). Empty = all folders. | *empty list* — "All folders are offered." |
| **Tag filters** | Limit the tag picker to these tag prefixes (e.g. `topic/`). Empty = all tags. | *empty list* — "All tags are offered." |

### Edit the lists

**Location folders** and **Tag filters** are lists — one entry per row:

- **Add folder** opens a folder picker. Choosing the vault root or a folder already in the list adds nothing.
- **Add tag filter** opens a prompt (placeholder `topic/`); enter a tag prefix and click **Add**. Surrounding spaces are trimmed, and a prefix already in the list is not added again.
- Remove an entry with its delete control, or reorder entries in place.

Each change is saved immediately. A folder that no longer exists in the vault stays in the list, so you can still delete it.

---

## Where it's stored

All settings live in `<vault>/.obsidian/plugins/miyo-tomo-hashi/data.json`, including the Tomo context **Auth token**. Obsidian Sync replicates this file across devices — the executor settings are device-agnostic, but the persisted `chosenInstanceName` may not match a container that exists on every device. See [Chat / Sync warning](chat.md#obsidian-sync-warning) for the implication.

## Feature compatibility

| Feature | Requires Docker | Requires Tomo container running |
|---|:-:|:-:|
| Open chat view | ✓ | ✓ |
| Force reconnect | ✓ | ✓ |
| Status bar 友 | ✓ | — (icon shows disconnected) |
| Tomo context bridge (opt-in) | — | — (server runs; useful once Tomo connects) |
| Run instruction set (palette / file menu) | — | — |
| Status bar 橋 | — | — |
| Hooks | — | — |

The executor side has zero Docker dependency — you can use Hashi for instruction sets that another tool produced, without ever connecting to a Tomo container.

## Next

- [Session View](session-view.md) and [Chat](chat.md) — Tomo chat
- [Context](context.md) — Tomo context
- [Instruction Executor](instruction-executor.md), [Actions](action-reference.md), [Hooks](hooks.md), [Run Log](run-log.md) — Instruction executor
- [Suggestions Editor](suggestions-editor.md) — Suggestions editor
