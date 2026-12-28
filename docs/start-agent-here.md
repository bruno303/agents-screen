# Start Agent Here — design note

This note records the design of the **Start Agent Here** action added for
[issue #4](https://github.com/bruno303/agents-screen/issues/4).

## Decision

`launchCommand` is an optional field on each agent definition in the
extension's user-level `scripts.json` file (and in the `worktreeAgents.agents`
VS Code setting fallback). `launchCommands` in `scripts.json` `default` and
`projects` overrides the command by agent id, so it can vary per project. The
built-in `Claude Code` and `OpenCode` definitions set it to `claude` and
`opencode`; a custom entry without it (or with a blank/invalid value) is still
used for detection but is not offered by **Start Agent Here**. A blank or
non-string value is reported as a configuration warning and leaves the entry
detection-only, so a typo cannot silently remove a running agent from the view;
when another agent is launchable, **Start Agent Here** also shows those
configuration errors as a warning before starting the valid agent.

`scripts.json` is the primary home for the extension's configuration
(`terminalLocation`, `pollIntervalMs`, `deleteBranchOnRemove`, `agents` and
per-project launch commands as well as setup/teardown); VS Code settings remain
as a fallback, and `ConfigFileSettings` layers the file over them.

A separate launcher setting was rejected because it would duplicate agent
identity and allow launching commands the detection does not recognise. The
command is not pre-checked against `PATH`: shell aliases, nvm and the
interactive shell's PATH can differ from the extension host's, so a false
negative is worse than letting the terminal show `command not found`.

With one launchable agent the command starts it directly. With more than one,
it shows a QuickPick labelled `Start Agent`; cancelling does nothing. A project
row targets its primary worktree, matching **Open Terminal Here**. The
notification shown after creating a worktree offers **Start Agent** next to
**Open Terminal**.

Once the terminal is created and shown, the command is typed into it with
`Terminal.sendText(command, true)` so the existing agent detection picks up
the resulting process on the next poll/terminal event.

## Components

```mermaid
flowchart LR
  UI["commands.ts<br/>startAgent + post-create action"] --> SA["StartAgent<br/>launchable / execute"]
  SA --> DOM["domain/agents.ts<br/>launchCommand + launchableAgents"]
  SA --> OWT["OpenWorktreeTerminal"]
  OWT --> PORT["TerminalOpener.open(command?)"]
  OWT --> POL["TerminalPolicy"]
  PORT --> VT["VscodeTerminals<br/>createTerminal + show + sendText"]
  SA --> SET["ConfigFileSettings<br/>scripts.json over VS Code settings"]
  EXT["extension.ts<br/>composition root"] -.-> UI
  EXT -.-> SA
```

## Sequence

```mermaid
sequenceDiagram
  actor User
  participant Cmd as commands.startAgent
  participant SA as StartAgent
  participant OWT as OpenWorktreeTerminal
  participant Policy as TerminalPolicy
  participant Term as VscodeTerminals
  participant VS as VS Code and shell

  User->>Cmd: click Start Agent Here (project or worktree)
  alt project
    Cmd->>Cmd: use primary worktree; none -> info message
  else worktree
    Cmd->>Cmd: use the node worktree
  else other node
    Cmd-->>User: "Select a project or worktree..."
  end

  Cmd->>SA: launchable(project.path)
  SA->>SA: filter await settings.agents(project.path) with launchCommands
  alt none launchable
    SA-->>Cmd: empty list
    Cmd-->>User: NoLaunchCommandError (clear message via guarded)
  else one launchable
    Cmd->>Cmd: select the only agent
  else several launchable
    Cmd->>User: QuickPick with label and launchCommand
    User-->>Cmd: choice or cancel
  end

  Cmd->>SA: execute(project, worktree, agentId)
  SA->>SA: resolve launchable agent by id
  alt invalid id or no launchCommand
    SA-->>Cmd: AgentNotLaunchableError
    Cmd-->>User: logged and shown error
  else valid
    SA->>OWT: execute(project, worktree, command)
    alt worktree prunable
      OWT-->>Cmd: PrunableWorktreeError
      Cmd-->>User: logged and shown error
    else openable
      OWT->>Policy: maximizePanelOnOpen(project.path) when location=panel
      OWT->>Term: open({name, cwd, location, maximizePanel, command})
      Term->>VS: createTerminal, panel commands, show, sendText(command, true)
      Note over VS: existing detection lists the agent on the next poll/event
    end
  end
```
