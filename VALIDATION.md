# Validation

This file holds the end-to-end validation flows for Worktree Agents: what to do in a real VS Code window and what must be observed after each action.

An **automatic validation** executes these flows through the Windows desktop using the `windows-mcp` MCP server. Unit tests and `npm run test:e2e` remain the regression suite, but they do not replace these flows: only a flow proves that a user can perform the action in VS Code and see the expected result.

## Running an automatic validation

An automatic validation always follows this order: open windows-mcp, load VS Code with the extension, then execute the applicable flows.

### 1. Open windows-mcp

Use the `windows-mcp` server for everything that happens in the VS Code UI:

- `Screenshot` for quick visual context; `Snapshot` when element labels, coordinates, or scrollable areas are needed.
- `Click`, `Type`, `Scroll`, `Shortcut`, `Clipboard` to act and to verify copied text.
- `WaitFor` to wait for text or a window instead of polling screenshots.
- `App` to focus or switch windows.
- `ControlStatus` with `release=true` when the desktop work is finished.

The server is configured with `--exclude-tools "PowerShell,Registry"`. Use the WSL shell (`Bash`) for fixture setup, git commands and file inspection, and windows-mcp only for the VS Code UI.

The VS Code UI runs on Windows and is connected to this WSL folder with Remote-WSL, so the extension host runs on Linux (the supported platform, `process.platform === 'linux'`). Keep the validation window focused while waiting for polls: agent polling pauses while the window is unfocused.

### 2. Prepare, load VS Code with the extension

Run from the repository root in WSL:

```bash
bash scripts/make-fixture.sh   # resets .fixtures/demo/{main,wt-a,wt-b}
npm run build
```

Conventions used below:

- `<repo>`: absolute path of this worktree in WSL; `<fixture>`: `<repo>/.fixtures/demo`; `<main>`: `<fixture>/main`; `<wt-a>` / `<wt-b>`: the two linked worktrees.
- Shell snippets run in WSL from `<repo>`; replace the placeholders with absolute paths.
- **One poll**: wait at least 5 seconds (default `worktreeAgents.pollIntervalMs` is 3000 ms plus the debounce) with the VS Code window focused, then inspect with `Screenshot` or `Snapshot`. The first poll of a new agent has no status yet.
- **Fresh fixture**: run `bash scripts/make-fixture.sh`, then click **Refresh** in the Worktree Agents view.

The validation window reads and writes the user's real `~/.config/worktree-agents/scripts.json`. Back it up before the first flow:

```bash
cfg="$HOME/.config/worktree-agents/scripts.json"
if [ -f "$cfg" ]; then cp -p "$cfg" "$cfg.validation-backup"; else rm -f "$cfg.validation-backup"; fi
```

Restore it at the end:

```bash
cfg="$HOME/.config/worktree-agents/scripts.json"
if [ -f "$cfg.validation-backup" ]; then mv "$cfg.validation-backup" "$cfg"; else rm -f "$cfg"; fi
```

Remove `~/.config/worktree-agents/scripts.json` while validating so flows that expect defaults are deterministic (the backup holds the user's real file and is restored only in step 4). Remember the previous values of any **Worktree Agents** user setting a flow changes; for a clean profile they are `panel` and `ask`.

#### Loading VS Code

1. Make sure a VS Code window for this repository is open. If none is, run `code <repo>` from WSL (the Windows VS Code CLI wrapper opens a Remote-WSL window for this folder) and wait for it with windows-mcp (`Screenshot` / `WaitFor`).
2. Focus that window with windows-mcp. Open Run and Debug (`Shortcut` `ctrl+shift+d`), select the launch configuration **Run Extension (demo fixture)**, and press `F5` (or click the green Run button).
3. Wait for the Extension Development Host window: a new window whose title contains `Extension Development Host` and `main`. If VS Code asks whether to trust the authors of the folder, click **Yes, I trust the authors**.
4. In the Extension Development Host, click the **Worktree Agents** icon in the Activity Bar to open its view. Wait for the project `main` and its worktrees to appear.

The launch configuration runs the `npm: build` preLaunchTask. If the build fails, fix it before validating.

### 3. Execute the flows

- A flow passes only when every bullet under **Expected** is observed in the UI after the action. Never mark a flow PASS from unit tests, E2E output, logs or assumption.
- For a change, run every flow whose area the change touches (V01 is the baseline of every run). For a release or when in doubt, run all flows.
- Report each flow as **PASS**, **FAIL** or **SKIP** (with reason). For FAIL, include what was expected, what was observed, and the flow ID.
- Run each flow's **Cleanup** before the next flow. When a flow says **Fresh fixture**, rerun `make-fixture.sh` and click **Refresh**.

### 4. Finish

Close the Extension Development Host (and any auxiliary windows opened by flows), remove the validation `scripts.json` (restoring the backup from step 2 at the end, not between flows), restore the previous values of the settings flows changed, and release desktop control with windows-mcp `ControlStatus` (`release=true`).

---

## V01 — View, project and worktrees

**Actions**

1. Open the Worktree Agents view from the Activity Bar.
2. Collapse and expand the project and its worktrees with the chevrons.
3. Click the **Refresh** button in the view title.

**Expected**

- The view lists one project `main` with its path as description (home shortened to `~`), no error icon.
- Expanding the project shows, in order: `main` (description `primary`, primary/root icon), `feature/a`, `feature/b` (git-branch icon).
- No terminal rows exist yet, and the Activity Bar has no badge on the Worktree Agents icon.
- The view title offers **Add Project…** (`+`), **Refresh**, **Edit Setup/Teardown Scripts** (gear) and, in the overflow `...`, **Show Diagnostics**.
- Collapse/expand and Refresh keep the same rows without errors.

**Cleanup**: none.

## V02 — Open Terminal Here and plain terminal rows

**Actions**

1. Click the terminal button on the `feature/a` worktree row (or right-click the row and choose **Open Terminal Here**).
2. In the terminal, type `pwd` and press Enter.
3. Wait one poll, then `Snapshot` the view.
4. Click the terminal row under `feature/a`, type `echo focused` and press Enter.
5. Click the terminal button on the project `main` row.
6. In the `feature/a` terminal, type `cd /tmp` and press Enter; wait one poll. Then type `cd <wt-a>` and press Enter; wait one poll.
7. Close a terminal from its terminal tab (trash icon); wait one poll.

**Expected**

- With the default `worktreeAgents.terminalLocation = panel`, the terminal opens in the bottom panel titled `main · feature/a`; `pwd` prints `<wt-a>`.
- Under `feature/a` a plain terminal row appears labeled `main · feature/a` with a plain terminal icon (no agent logo or theme color). It is not listed under any other worktree.
- The Activity Bar badge stays absent (only agents count) and `feature/a` has no `1 agent` description.
- Clicking the terminal row focuses its terminal; `echo focused` prints in it.
- The terminal opened from the project row is named `main · main`, starts in `<main>`, and is listed under the primary `main` worktree row.
- After `cd /tmp` the terminal row disappears from the view (the terminal is outside every listed worktree); after `cd <wt-a>` it reappears.
- Closing a terminal removes its row on the next poll.

**Cleanup**: close the opened terminals (tab trash icon).

## V03 — Agent detection, status, focus and badge

**Setup (WSL)**

```bash
mkdir -p <fixture>/fakebin
ln -sf "$(command -v node)" <fixture>/fakebin/claude
ln -sf "$(command -v node)" <fixture>/fakebin/opencode
printf 'setInterval(() => {}, 1000);\n' > <fixture>/hold.js
printf 'const end = Date.now() + 10000;\nwhile (Date.now() < end) {}\nsetInterval(() => {}, 1000);\n' > <fixture>/burn.js
```

**Actions**

1. Open a terminal on `feature/a` (V02) and run the fake agent with absolute paths:
   `<fixture>/fakebin/claude <fixture>/hold.js`
2. Wait two polls, then `Snapshot`.
3. Click the agent row.
4. Press `ctrl+c` in the terminal; wait one poll.
5. Run `<fixture>/fakebin/claude <fixture>/burn.js`; wait for two or three polls, then keep polling until the 10 s busy loop ends.
6. Press `ctrl+c`; wait one poll.
7. Run `<fixture>/fakebin/opencode <fixture>/hold.js`; wait two polls; then `ctrl+c` and wait one poll.

**Expected**

- The plain terminal row under `feature/a` becomes an agent row labeled **Claude Code** with the Claude Code logo.
- After the first sample the status is `idle`: description `main · feature/a · idle`, label in gray (description foreground), no `●` badge.
- The Worktree Agents view shows badge `1`; `feature/a` description includes `1 agent`.
- Clicking the agent row focuses its terminal.
- With `burn.js`, the row shows `working` (label green with a `●` badge) while the CPU is burning; after the loop ends and a later poll, it returns to `idle` (gray, no `●`).
- `ctrl+c` removes the agent: the row returns to a plain terminal `main · feature/a`, the badge disappears, and `1 agent` disappears from `feature/a`.
- Running the `opencode` fake shows an agent row labeled **OpenCode** with the OpenCode logo.

**Cleanup**: stop the agent (`ctrl+c`) and close the terminal.

## V04 — Show Diagnostics

**Actions**

1. With an agent terminal running (for example the `claude` fake from V03), open the Command Palette (`ctrl+shift+p`) and run **Worktree Agents: Show Diagnostics** (also available in the view overflow `...`).
2. Read the **Worktree Agents** Output channel.

**Expected**

- The Output channel opens and contains:
  - `Platform: linux`
  - `Process adapters: ps + /proc`
  - `Git: git version ...`
  - `Agent definitions:` followed by JSON with the default `Claude Code` and `OpenCode` definitions.
  - `Detection at <ISO timestamp>: ... processes, ... ms, ... terminal(s)`
- There is one line per terminal with its id, name, `shell pid` and descendant count.
- The terminal running the fake agent has a `match claude pid <pid>:` line with a redacted, truncated command line and a `cwd: <wt-a> [process]` line.
- Plain terminals show `no agent matched` and their cwd/source.

**Cleanup**: stop the agent terminal.

## V05 — Show Changes panel

**Setup (WSL, fresh fixture)**

```bash
cd <wt-a>
printf 'one\ntwo\n' > notes.txt
git add notes.txt
git -c user.name=Demo -c user.email=demo@example.com commit -qm notes
rm notes.txt
sed -i 's/# demo/# demo changed/' README.md
printf 'staged\n' > staged.txt
git add staged.txt
printf 'draft\n' > draft.txt
```

**Actions**

1. Click the diff icon on the `feature/a` worktree row (**Show Changes**).
2. Inspect the panel that opens beside the editor.
3. Click the `README.md` row.
4. Click the `staged.txt`, `draft.txt` and `notes.txt` rows in turn.
5. With the panel open, click `feature/b` in the worktree tree; wait for the panel to update, then click `feature/a` again.
6. Close the Changes panel tab; select `feature/b` and then `feature/a` in the tree; then click the diff icon on `feature/a` again and click the refresh button (`⟳`) in the panel.

**Expected**

- A panel opens in an editor column beside the editor with title `Changes: feature/a`.
- Summary shows `4 files` and totals `+3 −3`.
- Rows show: `M README.md` `+1 −1`; `A staged.txt` `+1 −0` (tooltip marks it staged); `D notes.txt` `+0 −2`; `U draft.txt` `+1 −0`.
- Clicking `README.md` opens a diff editor titled `README.md (HEAD ↔ Working Tree)` showing the old and new content.
- Clicking `staged.txt` or `draft.txt` opens the file; clicking `notes.txt` opens its content at HEAD (`one` / `two`).
- Selecting `feature/b` retargets the open panel: title `Changes: feature/b`, `0 files`, `No changes.` Selecting `feature/a` returns the four rows. Selecting a worktree while the panel is closed never opens it; the panel opens only from **Show Changes**.
- Reopening and clicking the refresh button reloads the changes.

**Cleanup**: `git -C <wt-a> reset --hard HEAD~1 && git -C <wt-a> clean -fd` (removes the commit and working changes); close the Changes panel.

## V06 — Create worktree from a new branch

**Actions**

1. Click the `+` inline button on the `main` project row (or right-click the project/worktree and choose **Create Worktree…**).
2. In the QuickPick titled `New worktree`, choose **New branch**.
3. In the input titled `New worktree` (prompt `Name of the new branch`), type `bad..name` and press Enter; then replace it with `validation/new` and press Enter.
4. In the QuickPick titled `Create validation/new from` (placeholder `Base reference`), choose `main`.
5. Wait for the notification and the new tree row.
6. Click **Open Terminal** in the notification; in that terminal run `pwd` and `git branch --show-current`.

**Expected**

- The mode QuickPick lists **New branch** (`Create a new local branch from a base ref`) and **Existing branch** (`Check out an existing local or remote branch`).
- The invalid name shows `"bad..name" is not a valid branch name` and cannot be submitted; an existing branch name such as `feature/a` shows `Branch already exists`.
- The base QuickPick lists `main` (`default`) first, then local branches (`feature/a`, `feature/b`), without duplicates.
- Progress notification `Creating worktree validation/new…` is followed by `Created worktree validation/new.` with an **Open Terminal** button.
- A new worktree row `validation/new` appears under the project, is selected/revealed, and `git -C <main> worktree list` lists it with `[validation/new]`.
- The terminal opened from the notification is named `main · validation/new`, starts in the new worktree, prints that path, and `git branch --show-current` prints `validation/new`. A plain terminal row appears under it.

**Cleanup**: close the terminal; right-click `validation/new` → **Remove Worktree** → **Remove**; then `git -C <main> branch -D validation/new`; click **Refresh**.

## V07 — Create worktree from an existing branch

**Setup (WSL, fresh fixture)**

```bash
git -C <main> branch free-local main
git -C <main> remote add origin https://example.invalid/x.git 2>/dev/null || true
git -C <main> update-ref refs/remotes/origin/remote-demo "$(git -C <main> rev-parse main)"
```

**Actions**

1. Click `+` on the `main` project row; choose **Existing branch**.
2. Inspect the QuickPick titled `Check out an existing branch` (placeholder `Branch`). Choose `free-local`.
3. Wait for the notification; inspect `git -C <main> worktree list --porcelain` and confirm the branch in the new worktree.
4. Repeat `+` → **Existing branch** and inspect the list again. Choose `origin/remote-demo`.
5. Wait for the notification; find the new worktree with `git -C <main> worktree list --porcelain` and check its branch and upstream.

**Expected**

- The list contains `free-local` (`local`) and `origin/remote-demo` (`remote`).
- `main`, `feature/a` and `feature/b` are not offered (already checked out in a worktree), and after creating `free-local` that branch is no longer offered.
- Choosing `free-local` creates a worktree row `free-local` and notifies `Created worktree free-local.`; `git branch --show-current` in it prints `free-local`.
- Choosing `origin/remote-demo` creates a local branch `remote-demo` checked out in a new worktree row `remote-demo`; `git branch --show-current` prints `remote-demo` and `git rev-parse --abbrev-ref @{upstream}` prints `origin/remote-demo`. Notification: `Created worktree remote-demo.`
- The remote branch list is not offered as a duplicate local entry once the local branch exists.

**Cleanup**: remove both created worktrees (context menu **Remove Worktree** → **Remove + Delete Branch** or shell `git worktree remove` + `git branch -D free-local remote-demo`); click **Refresh**.

## V08 — Terminal location and maximizePanelOnOpen

**Setup**: fresh fixture; remove `scripts.json` so the VS Code settings fallback and built-in defaults apply; close extra terminals.

**Actions**

1. Open Settings (`ctrl+,`), search `worktreeAgents.terminalLocation`, set it to `editor`.
2. Open a terminal on `feature/b`. Then set the setting back to `panel`.
3. Make the bottom panel visible and not maximized (use the panel maximize/restore control, or Command Palette **View: Toggle Maximized Panel** if needed). Open a terminal on `feature/b`.
4. Write `scripts.json` with `{ "default": { "maximizePanelOnOpen": true } }`. Restore the panel to normal, then open a terminal on `feature/b`.
5. Restore the panel to normal. Run the V03 fake-agent setup, start the `claude` fake from V03 in a terminal under `feature/a`; wait for the agent row; click the agent row.
6. Write `scripts.json` with:
   ```json
   {
     "default": { "maximizePanelOnOpen": true },
     "projects": { "<main>": { "maximizePanelOnOpen": false } }
   }
   ```
   Restore the panel to normal and open a terminal on `feature/b`.
7. Set `maximizePanelOnOpen` back to `true` and `worktreeAgents.terminalLocation` to `editor`; open a terminal on `feature/b`.

**Expected**

- With `terminalLocation = editor`, the terminal opens as an editor tab in the editor area (not in the bottom panel) and still appears as a row under `feature/b`.
- With the default `maximizePanelOnOpen` false, the panel opens at its normal size; the editor area remains visible (not maximized).
- With default `maximizePanelOnOpen: true`, clicking the terminal button on `feature/b` leaves the panel maximized: the terminal fills the window below the title bar and the editor area is hidden. This also holds when the panel was closed before opening.
- Focusing an existing agent row does not change the panel size (it stays normal, not maximized).
- A project entry `"maximizePanelOnOpen": false` overrides default `true`: opening from the view keeps the panel normal.
- With `terminalLocation = editor`, `maximizePanelOnOpen: true` does not maximize or open the panel; the terminal opens as an editor tab.

**Cleanup**: set `worktreeAgents.terminalLocation` back to `panel`; remove the validation `scripts.json`; close terminals.

## V09 — Setup and teardown scripts

**Setup**: fresh fixture; `rm -f "$HOME/.config/worktree-agents/scripts.json"` so creation from the template can be observed.

**Actions**

1. Click the gear button **Edit Setup/Teardown Scripts** in the Worktree Agents view title.
2. In the opened editor, add an unknown top-level key (for example `"bogus": true`) and observe schema validation; then remove it.
3. Replace the file with:
   ```json
   {
     "default": {
       "setup": ["printf '%s|%s|%s' $WORKTREE_PATH $PRIMARY_PATH $BRANCH > $WORKTREE_PATH/setup-marker"],
       "teardown": ["printf '%s|%s' $WORKTREE_PATH $BRANCH > $PRIMARY_PATH/../teardown-marker"]
     }
   }
   ```
4. Create worktree `validation/scripts` via `+` → **New branch** → base `main`. Observe the notification, terminal/task, status bar, and then read `<path>/setup-marker` after finding `<path>` with `git -C <main> worktree list --porcelain`.
5. Right-click `validation/scripts` → **Remove Worktree**. Inspect the modal detail, click **Remove**. The setup script wrote an untracked file inside the worktree, so inspect the data-loss modal and click **Remove and Discard Changes**. Observe the task and notification, then read `<fixture>/teardown-marker`.

**Expected**

- **Edit Setup/Teardown Scripts** creates `~/.config/worktree-agents/scripts.json` from the template (with `default` and the placeholder `/path/to/your/repo`) and opens it in an editor tab. Schema validation flags the unknown key as an error while it is present.
- After choosing the branch and base, the worktree row appears and the view stays usable; setup runs asynchronously in a VS Code task shown as a terminal named `Setup: validation/scripts`.
- On success the status bar briefly (5 s) shows `Setup finished for validation/scripts.` and `<path>/setup-marker` contains `<path>|<main>|validation/scripts`.
- The removal modal is titled `Remove worktree validation/scripts?`; its detail contains the path and `1 teardown command(s) will run first.`; buttons are **Remove** and **Remove + Delete Branch**.
- After clicking **Remove**, the data-loss modal says `Worktree validation/scripts has uncommitted changes.` with detail `Removing it discards them for good, untracked files included. Nothing was removed and no teardown has run.` and button **Remove and Discard Changes** (and Cancel); nothing was removed and no teardown ran yet.
- After clicking **Remove and Discard Changes**, a task terminal `Teardown: validation/scripts` runs; removal waits for it to finish, then the row and folder disappear and the notification `Removed worktree validation/scripts.` appears. `<fixture>/teardown-marker` contains `<path>|validation/scripts`. The branch `validation/scripts` is kept because **Remove** (not **Remove + Delete Branch**) was chosen.

**Cleanup**: `git -C <main> branch -D validation/scripts` if it still exists; remove the validation `scripts.json`; close task terminals.

## V10 — Remove worktree, linked terminals and closeTerminalsOnRemove

**Setup**: fresh fixture; no `scripts.json` (or defaults, `closeTerminalsOnRemove` true); no terminals.

**Actions**

1. Open a terminal on `feature/b` and another on `feature/a`; wait for both rows.
2. Right-click `feature/b` → **Remove Worktree**. Inspect the modal, then dismiss it with `Escape`.
3. Repeat the removal and click **Remove**.
4. Write `scripts.json` with `{ "default": { "closeTerminalsOnRemove": false } }`; make a fresh fixture and click **Refresh**.
5. Open a terminal on `feature/b`; remove `feature/b` and click **Remove**.

**Expected**

- The modal is `Remove worktree feature/b?`; detail contains the worktree path and `1 terminal(s) in this worktree will be closed.`; buttons are **Remove** and **Remove + Delete Branch**.
- Dismissing removes nothing: the worktree row, terminal and folder stay.
- Confirming with **Remove** closes the `feature/b` terminal tab, keeps the `feature/a` terminal open, removes the `feature/b` row and its terminal child, deletes the folder, keeps branch `feature/b`, and shows `Removed worktree feature/b.`.
- With `closeTerminalsOnRemove: false`, the modal detail says `1 terminal(s) in this worktree will not be closed.`; after confirmation the terminal tab stays open while the worktree row, folder and linked terminal row disappear, and the removal succeeds.

**Cleanup**: close remaining terminals; remove the validation `scripts.json`; fresh fixture.

## V11 — Dirty worktree and failing/invalid teardown

**Setup**: fresh fixture; no `scripts.json`.

**Actions — uncommitted changes**

1. Write `scripts.json`:
   ```json
   {
     "default": { "teardown": ["printf '%s' $BRANCH > $PRIMARY_PATH/../dirty-teardown-ran"] }
   }
   ```
2. Create worktree `validation/dirty` via `+` → **New branch** → `main`. Create an untracked file inside it (`printf 'wip\n' > <dirty-path>/wip.txt`).
3. Right-click `validation/dirty` → **Remove Worktree**, click **Remove**; inspect the next modal and dismiss it with `Escape`.
4. Repeat the removal and click **Remove and Discard Changes**.

**Expected**

- The first modal is `Remove worktree validation/dirty?` with `1 teardown command(s) will run first.` in the detail.
- After **Remove**, the modal says `Worktree validation/dirty has uncommitted changes.` with detail `Removing it discards them for good, untracked files included. Nothing was removed and no teardown has run.` and only the button **Remove and Discard Changes**.
- Dismissing leaves the worktree, its folder and `wip.txt` intact; the teardown task did not run and `<fixture>/dirty-teardown-ran` does not exist.
- Confirming **Remove and Discard Changes** runs the teardown (marker contains `validation/dirty`) and then removes the worktree; the notification is `Removed worktree validation/dirty.` and branch `validation/dirty` remains.

**Actions — failing teardown**

1. Write `scripts.json` with `{ "default": { "teardown": ["exit 7"] } }`; create worktree `validation/teardown-fail` from `main`.
2. Remove it and click **Remove**; inspect the modal and dismiss it with `Escape`. Repeat and click **Remove Anyway**.

**Expected**

- The teardown task `Teardown: validation/teardown-fail` runs and fails.
- A modal says `The teardown script failed: it exited with code 7.` with detail `Nothing was removed. Remove the worktree without its teardown?` and only the button **Remove Anyway**.
- Dismissing keeps the worktree and folder. Clicking **Remove Anyway** removes the worktree without rerunning teardown and shows `Removed worktree validation/teardown-fail.`.

**Actions — invalid config**

1. Write invalid JSON (for example `{ "default": }`) to `scripts.json`; create worktree `validation/bad-config` from `main`.
2. Remove it: the first modal has no teardown-count line; click **Remove**.
3. In the modal with **Remove Anyway** and **Edit Scripts**, click **Edit Scripts**. Then repeat the removal and click **Remove Anyway**.

**Expected**

- The failure modal message shows the parse error (starting with `Not valid JSON:` or `Unknown top-level key ...`), with detail `Nothing was removed. Remove the worktree without its teardown?` and buttons **Remove Anyway** and **Edit Scripts**.
- **Edit Scripts** opens `scripts.json` in an editor and nothing is removed.
- **Remove Anyway** removes the worktree and shows `Removed worktree validation/bad-config.`.

**Cleanup**: remove the validation `scripts.json`; delete any remaining validation branches; fresh fixture.

## V12 — Branch deletion on remove

**Setup**: fresh fixture; `scripts.json` removed (so VS Code settings are the fallback); `worktreeAgents.deleteBranchOnRemove` at default `ask`. Create via the view `validation/merged` (New branch from `main`, no commits) and `validation/unmerged` (New branch from `main`). In `validation/unmerged`, add a file and commit:
`printf 'x\n' > <unmerged-path>/x.txt && git -C <unmerged-path> add x.txt && git -C <unmerged-path> -c user.name=Demo -c user.email=demo@example.com commit -qm work`.

**Actions**

1. Right-click `validation/merged` → **Remove Worktree**; inspect the buttons and click **Remove + Delete Branch**.
2. Right-click `validation/unmerged` → **Remove Worktree** → **Remove + Delete Branch**; inspect the second modal and dismiss it with `Escape`.
3. Create `validation/unmerged2` from `main`, commit a file in it as above, remove it and choose **Remove + Delete Branch**; click **Delete Branch Anyway**.
4. In Settings (`ctrl+,`), set `worktreeAgents.deleteBranchOnRemove` to `always`. Create `validation/always` from `main`; remove it and inspect the modal; confirm.
5. Set the setting to `never`. Create `validation/never` from `main`; remove it and inspect the modal; confirm. Set the setting back to `ask`.

**Expected**

- With `ask`, the first modal offers **Remove** and **Remove + Delete Branch**.
- Removing `validation/merged` with **Remove + Delete Branch** shows `Removed the worktree and deleted branch validation/merged.`; `git -C <main> branch --list validation/merged` is empty.
- For `validation/unmerged`, the worktree is removed first; then a modal says `Branch validation/unmerged has commits that are not merged.` with detail `The worktree is already removed. Deleting the branch discards those commits from every branch (a squash-merge also looks unmerged to git).` and button **Delete Branch Anyway**. Dismissing shows `Removed the worktree. Branch validation/unmerged was kept.` and the branch still exists.
- Clicking **Delete Branch Anyway** deletes the branch and shows `Removed the worktree and deleted branch validation/unmerged2.`.
- With `always`, the modal detail contains `Branch validation/always will be deleted too.` and only **Remove** is offered; confirming deletes the branch and shows `Removed the worktree and deleted branch validation/always.`.
- With `never`, only **Remove** is offered and there is no branch line in the detail; after removal the branch `validation/never` still exists and the message is `Removed worktree validation/never.`.
- Default branch protection: for a repository whose default branch is not the primary checkout (for example a repo with primary branch `work` and a free `main`, added as in V14), removing a linked worktree on that default branch never offers **Remove + Delete Branch**; with `always` the detail says `Branch <name> is the default branch and will be kept.` and the notice says `Removed the worktree. Branch <name> was kept because it is the default branch.`.

**Cleanup**: delete leftover branches (`validation/unmerged`, `validation/never`, ...) with `git -C <main> branch -D ...`; confirm setting back to `ask`; fresh fixture.

## V13 — Context actions on projects and worktrees

**Actions**

1. Right-click `feature/a` → **Copy Path**; read the clipboard with windows-mcp `Clipboard` (`mode=get`).
2. Right-click `feature/a` → **Open in New Window**; wait for the new window, then close it.
3. Right-click `feature/a` → **Reveal in File Manager**; observe the file manager window, then close it.
4. Right-click project `main` → inspect the context menu; choose **Copy Path** and read the clipboard.

**Expected**

- **Copy Path** on `feature/a` puts `<wt-a>` on the clipboard; on project `main` it puts `<main>`.
- **Open in New Window** opens a new VS Code window with `wt-a` as the opened folder; closing it does not affect the validation window.
- **Reveal in File Manager** opens the OS file manager on `<wt-a>` (on WSL/Windows via the `\\wsl.localhost\...` path, Explorer opens the parent folder `<fixture>` with `wt-a` selected; on Linux/macOS the file manager opens `<wt-a>` itself).
- Worktree rows offer **Show Changes**, **Open Terminal Here** and **Start Agent Here** as inline buttons, and the context menu offers **Open in New Window**, **Create Worktree…**, **Start Agent Here**, **Copy Path**, **Reveal in File Manager** and (linked only) **Remove Worktree**. Project rows offer **Open Terminal Here**, **Start Agent Here** and **Create Worktree…** as inline buttons, and the context menu offers **Open in New Window**, **Start Agent Here**, **Copy Path** and **Reveal in File Manager**, plus **Remove Project** only when the project comes from the registry (never for a workspace folder).

**Cleanup**: close the auxiliary window(s).

## V14 — Add and remove a project

**Setup (WSL)**

```bash
mkdir -p <fixture>/second
git -C <fixture>/second init -q -b main
git -C <fixture>/second -c user.name=Demo -c user.email=demo@example.com commit --allow-empty -qm init
rm -rf /tmp/worktree-agents-not-git
mkdir -p /tmp/worktree-agents-not-git
```

`<fixture>` is inside this project's working tree, so a `not-git` directory created there would still resolve to the enclosing repository through git; create it outside the repository.

**Actions**

1. Click `+` (**Add Project…**) in the Worktree Agents view title. In the folder dialog pick `<fixture>/second` (if the dialog is a Windows file picker, enter the WSL path or its `\\wsl.localhost\Ubuntu-24.04\...` UNC form) and confirm **Add Project**.
2. Inspect the notification, the new project row and its context menu.
3. Right-click project `second` → **Remove Project**.
4. Add `second` again, then add it a second time; finally add `/tmp/worktree-agents-not-git`.

**Expected**

- The picker allows selecting folders, with button **Add Project**. After selecting `second`, the notification is `Added 1 project(s).` and a project `second` appears with its path and its primary worktree `main`.
- Context menu on `second` includes **Remove Project**; clicking it removes the row immediately and leaves the git repository on disk untouched.
- Adding an already listed repository shows `1 already in the list.` and does not duplicate the row.
- Adding `/tmp/worktree-agents-not-git` shows a warning `/tmp/worktree-agents-not-git is not a git repository` and adds nothing.

**Cleanup**: remove any remaining added project; `rm -rf <fixture>/second /tmp/worktree-agents-not-git` (or fresh fixture).

## V15 — Start Agent Here

**Setup (WSL)**

```bash
mkdir -p <fixture>/fakebin
ln -sf "$(command -v node)" <fixture>/fakebin/claude
ln -sf "$(command -v node)" <fixture>/fakebin/opencode
printf 'setInterval(() => {}, 1000);\n' > <fixture>/hold.js
```

Before the first action, make sure `scripts.json` is removed so the VS Code settings fallback is active, and record the current user value of `worktreeAgents.agents` and `worktreeAgents.terminalLocation` (on a clean profile `worktreeAgents.agents` is unset and the built-in defaults apply; `terminalLocation` is `panel`). Set the user setting to a single launchable agent (edit `settings.json`):

```json
"worktreeAgents.agents": [
  {
    "id": "claude",
    "label": "Claude Code",
    "processNames": ["claude"],
    "ignoreSubcommands": [],
    "argsPatterns": [],
    "launchCommand": "<fixture>/fakebin/claude <fixture>/hold.js"
  }
]
```

**Actions**

1. Click the play button (**Start Agent Here**) on the `feature/a` row. Wait two polls and `Snapshot` the view and the terminal.
2. Press `ctrl+c` in that terminal; wait one poll.
3. Add a second launchable agent to the setting (keep `claude`, add `"opencode"` with `"launchCommand": "<fixture>/fakebin/opencode <fixture>/hold.js"`). Click **Start Agent Here** on the project `main` row; inspect the QuickPick; choose **OpenCode**. Wait two polls and inspect the terminal and the view.
4. Click **Start Agent Here** on the project `main` row again; this time press `Escape` in the QuickPick; wait one poll.
5. Replace the setting with entries that have no `launchCommand` (for example `[ { "id": "claude", "label": "Claude Code", "processNames": ["claude"], "ignoreSubcommands": [], "argsPatterns": [] } ]`); click **Start Agent Here** on the `feature/a` row. Then add a second entry with a blank `launchCommand` (`"id": "opencode"`, `"launchCommand": " "`) next to the valid `claude` entry and click **Start Agent Here** on the `feature/a` row again.
6. Restore the setting to the single launchable Claude Code definition from Setup. Stop any running fake agent (`ctrl+c`), then create a worktree `validation/agent` via `+` → **New branch** → base `main`; in the completion notification click **Start Agent**. Wait two polls and inspect the terminal and the view.
7. Set `worktreeAgents.terminalLocation` to `editor`; click **Start Agent Here** on the `feature/a` row.

**Expected**

- With one launchable agent no QuickPick appears: a terminal named `main · feature/a` opens in the bottom panel (default `terminalLocation = panel`) with its cwd at `<wt-a>`, and the launch command runs in it automatically.
- After two polls the plain terminal row under `feature/a` becomes an agent row labeled **Claude Code** with the Claude Code logo, `feature/a` description includes `1 agent`, and the Activity Bar badge shows `1`.
- After `ctrl+c` the row returns to a plain terminal `main · feature/a` and the badge and `1 agent` disappear.
- With two launchable agents a QuickPick titled `Start Agent` (placeholder `Choose an agent to start in this worktree`) lists `Claude Code` and `OpenCode`, each showing its `launchCommand` as the description. Choosing **OpenCode** opens a terminal named `main · main` in the primary worktree that runs the fake `opencode`; after two polls an **OpenCode** agent row appears under the primary `main` worktree and the badge counts it.
- Pressing `Escape` cancels silently: no new terminal opens and no error is shown.
- With no `launchCommand` configured, a notification reads `Worktree Agents: No launch command is configured. Set "launchCommand" on an agent in scripts.json ("agents") or in worktreeAgents.agents.` and no terminal opens.
- With one valid `launchCommand` and one blank or invalid entry, a warning reads `Worktree Agents: agents[1]: "launchCommand" must be a non-empty string.` and the valid agent still starts in a terminal.
- The notification `Created worktree validation/agent.` offers **Open Terminal** and **Start Agent**; clicking **Start Agent** opens a terminal named `main · validation/agent` in the new worktree, runs the launch command there, and after two polls a **Claude Code** agent row appears under `validation/agent`.
- With `terminalLocation = editor`, **Start Agent Here** opens the terminal as an editor tab in the editor area (not in the bottom panel) and the agent row still appears under `feature/a`.

**Cleanup**: stop the running fake agents (`ctrl+c`) and close every terminal opened by this flow; right-click `validation/agent` → **Remove Worktree** → **Remove**, then `git -C <main> branch -D validation/agent` and click **Refresh**; restore the previous `worktreeAgents.agents` user value (remove it on a clean profile) and set `worktreeAgents.terminalLocation` back to `panel`.

## V16 — Configuration file overrides VS Code settings

**Setup (WSL)**

```bash
mkdir -p <fixture>/fakebin
ln -sf "$(command -v node)" <fixture>/fakebin/claude
printf 'setInterval(() => {}, 1000);\n' > <fixture>/hold.js
rm -f <fixture>/launched
```

Record the previous user values of `worktreeAgents.agents`, `worktreeAgents.terminalLocation` and `worktreeAgents.deleteBranchOnRemove`. Set the VS Code user settings to conflicting values — `worktreeAgents.agents` with a single `Fallback` agent whose `launchCommand` is `echo fallback`, `worktreeAgents.terminalLocation` = `panel`, `worktreeAgents.deleteBranchOnRemove` = `always` — and write this `scripts.json` (replace `<fixture>`):

```json
{
  "terminalLocation": "editor",
  "pollIntervalMs": 2000,
  "deleteBranchOnRemove": "never",
  "agents": [
    { "id": "claude", "label": "Claude Code", "processNames": ["claude"], "ignoreSubcommands": [], "argsPatterns": [], "launchCommand": "<fixture>/fakebin/claude <fixture>/hold.js" }
  ],
  "default": { "launchCommands": { "claude": "<fixture>/fakebin/claude <fixture>/hold.js" } },
  "projects": {
    "<main>": { "launchCommands": { "claude": "printf project > <fixture>/launched && <fixture>/fakebin/claude <fixture>/hold.js" } }
  }
}
```

**Actions**

1. Click **Start Agent Here** on the project `main` row (no QuickPick should appear; there is only one agent from `scripts.json`). Wait two polls, then inspect the terminal, the view and `<fixture>/launched`.
2. Press `ctrl+c` in that terminal and close it. Create a worktree `validation/never` from `main`, then right-click it → **Remove Worktree** and inspect the modal; confirm. Then check the branch `validation/never`.
3. Delete the `scripts.json` file. Click **Start Agent Here** on the `feature/a` row with the conflicting VS Code settings still in place; inspect the QuickPick/terminal; then cancel/close as needed.

**Expected**

- The agent definitions come from `scripts.json`, not the VS Code `Fallback` setting: **Start Agent Here** starts `Claude Code` directly (no QuickPick).
- The terminal opens in the editor area (editor tab), because `scripts.json` `terminalLocation: "editor"` overrides the VS Code `panel` setting.
- After two polls a **Claude Code** agent row appears under the primary `main` worktree; `<fixture>/launched` contains `project`, proving the `projects["<main>"].launchCommands` override was used instead of the `default` command.
- Removing `validation/never` offers only **Remove** (no **Remove + Delete Branch**) and keeps the branch, because `scripts.json` `deleteBranchOnRemove: "never"` overrides the VS Code `always` setting.
- After deleting `scripts.json`, the VS Code settings are the fallback again: **Start Agent Here** uses the `Fallback` agent and the terminal opens in the bottom panel (`terminalLocation = panel`).

**Cleanup**: stop fake agents (`ctrl+c`) and close every terminal; delete `scripts.json`; delete the `validation/never` branch if still present; remove the `launched` file; restore the previous user values of `worktreeAgents.agents`, `worktreeAgents.terminalLocation` and `worktreeAgents.deleteBranchOnRemove`.
