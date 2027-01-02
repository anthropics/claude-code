# diff

The diff pane as a plugin: `/diff` opens the session's uncommitted changes
beside the transcript, one row per changed file and every file's hunks
beneath, and closes it again; each toggle leaves `Diff panel shown` or
`Diff panel hidden` in the transcript. Docked in a terminal, the header says
`/diff to close` when it has room and the prompt has the keyboard. From the
first docked open to the end of the session, `/diff` runs at once even while
Claude is working, and the transcript line follows when the turn ends;
without the fullscreen layout `/diff` waits for the turn to end. The header,
the file list and its
toggles stay put while the wheel moves the hunks under them three rows a
tick, or the list a file a tick while the wheel is over a list longer than
its eight rows (the plugin answers the pane's `ui.scroll` itself); a row's
click puts that file's hunks at the top; the list also scrolls under the
built-in's list keys (`ctrl+up`/`ctrl+down`, `opt+up`/`opt+down`), and
`ctrl+x b` moves the comparison base on, as the built-in's chord does: both
through Buttons that declare the engine's own actions. The pane refreshes
as Claude edits and runs shell commands, and while it is open it polls
the repository's HEAD so a commit or checkout made elsewhere shows too.
The main loop's first successful edit of a session opens the pane by
itself, as the built-in panel opens on its first checkpoint: where the
layout docks it beside the transcript (the fullscreen layout, which each
drawing's `viewport` says), the terminal is wide enough (144 columns when
the person never chose, 110 when they kept it open before; a person who
closed it is left alone) and file checkpointing is on; a subagent's edit or
a shell command never makes the first ask, and where the surface does not
say, or the session started in no repository, nothing opens by itself. A
docked pane fetches before it opens, as the built-in panel primes its data,
so it lands on `Loading diff…` only when a fetch was already running.

A background session is fullscreen even where the `tui` setting is
`default`. There the pane opens by itself only if the person kept it open
before; `/diff` opens it as anywhere.

An open nobody asked for starts its own fetch, after any fetch already
running. It opens the pane only if that fetch succeeds and lists a file, and
the person has not opened or closed the pane in the meantime, so it never
lands on an empty state such as `No changes this session` or
`Diff unavailable`. If it does not open, it asks again when that fetch ends
if an edit or shell command landed during it, and otherwise at the next edit
or shell command that lands. Either ask holds during the wait after a slow
fetch, described below. An open the engine leaves waiting undrawn is
withdrawn, so no later resize seats it, and the next edit or shell command
that lands asks again. An open answered `no-surface` (nothing is attached
that draws it yet, as before a host's page attaches) is kept instead:
`/diff` says so, nothing polls or refreshes while no one sees the pane, and
its first drawing reads the repository again and counts it shown. A session
resumed or continued whose transcript already holds such an edit opens the
pane on the same terms as soon as the width is known. The built-in opens on
the history it restores even when the tree lists nothing; this one leaves
that case to the next edit or shell command that lands.

Under the fullscreen layout a terminal under 110 columns gets the
built-in's line asking for a wider one and nothing opens. Without that
layout (`CLAUDE_CODE_NO_FLICKER=0`, which `/diff` learns from the command's
`presentation`) the pane opens inline at any width, focused and as tall
as its content (the open's `rows`), in the built-in dialog's shape: the
title, the count, five file rows at a time round the selected one (`❯`,
where the focus ring starts; the plugin follows the ring's walk through
`ui.focus` and re-centres the rows as the built-in does), the key hints;
Enter shows that file's hunks alone,
Escape backs out to the list and then closes, leaving `Diff dialog
dismissed`; toasts show while it is up, as beside the docked pane. A file's
ask button arms that file: its hunks ride your next prompt as context, once.
A past turn's files have no ask button.

The pane compares the working tree against HEAD, split at the session's
start (the default; the start the engine gives in `$.session.usage()`, so a
resumed session keeps its first and `/clear` begins anew), against HEAD
plainly, or against the merge-base with
the default branch; the base line under the header names a base other than
the session's, and the choice is kept per repository in the plugin's store.
A picker shows one earlier turn's edits instead of the working tree, read
from the session's messages. It lists 63 turns at most, in pages: its label
counts them, and the turn at an end of the list says so when picking it moves
the list on.
Files that changed before the session started
(by their timestamp, among the paths already dirty when the pane first
read the repository), and noise (lockfiles, generated and test files), are
listed apart and folded until asked for; a rename lists as git prints it.
Where the session has no git repository `/diff` says so and opens nothing; it
still closes a pane that is open.

A session has the repository it started in and those of the folders added to it
(`/add-dir`, `--add-dir`), but Claude Code doesn't count a folder as added when
the session can reach it already. One that started in no repository also has
those below its folder: where Claude edited files, then any right inside it,
unless that is the person's home folder. With more than one, the pane has a tab
for each at its top, or a menu where there are too many. A click shows a
repository, and so do the left and right arrows while the pane has the keyboard.
A turn's edits are those of all repositories, so no tab is marked over them.

The pane runs git itself only in the repository the session started in, as git
obeys a repository's own settings, which can start other programs. It reads any
other through `$.vcs.diff`. That refuses some, such as one that the person hasn't
trusted if its settings are unusual or commands run in a sandbox.
The pane then says `Diff unavailable`, with the reason.

Where a mod's `vcs.detect` hook names a system other than git and a
`vcs.diff` hook answers for it, the pane reads that system under the same
caps: the rows from a stat-only answer, the hunks by path. With no hook's
answer it looks for git. An `unknown` shows as `Diff unavailable` with its
reason, and the next `/diff` chooses anew, as it does where nothing was found.
The default branch is offered when the copy names one, unless `default` is
unknown at that choice. While the pane shows, the poll asks for the copy's
`revision` every 30 seconds and after each turn. Invisible characters are
dropped from an answer's names, label and reason, and ask calls a file whose
name holds one, or an angle bracket, "a file". A patch goes as git's does.

Git runs when the built-in panel's would: nothing at the session's start;
one `git rev-parse`, at the root `vcs.detect` named at the start, when `/diff`
or the first edit that may open the pane first needs the repository (an
answer of no repository is kept too, until `/clear` or `/resume` forgets
it); and the working tree is read only by a fetch for an open pane after an
edit that landed or a shell command that ran, or by the fetch before a pane
opens. In the bundled build, where the sandbox is on, asked for in any settings tier or ran this session, in scrub mode, where the cloud, a runner other than the self-hosted runner, or Remote Control started the session, where Desktop withholds the folder's settings, or where a settings file in any tier can't be read,
every git command that may read the working tree first switches off
the filter drivers named in the repository's own config,
and does not run when that config cannot be read in full, has an `includeIf`
other than `gitdir:` or `gitdir/i:`, names a git-lfs extension, or names a
driver that cannot be switched off. A file under a driver it switches off
shows `No diff content`, since its hunks would show the file's plain text
against the form git stores. A kill switch in the bundled build turns
this protection off, and git then runs the repository's filter drivers. Two
reads have no counterpart in the built-in: a `git status` at a pane's first
fetch, which stands in for the change time the built-in dates a moved file by,
and the fetches an open nobody asked for repeats after its first fetch did not
open the pane: one after a later edit or shell command that lands (several
during a wait count as one), and one more when one landed during a fetch.

In a repository with commits, a fetch usually reads the whole tree twice:
one `git diff --numstat`, whose rows also give the totals, and one
`git ls-files` for untracked files. The built-in runs `--shortstat` first,
or in the same git after a short listing of that base; this pane runs it
only after a listing too long for the host to return
whole. Later fetches of that base then run `--shortstat` first and list only
when it counts 500 changed files or fewer. The hunks of the files shown
usually take one more `git diff`, limited to their paths.

Unlike the built-in, the pane waits after a slow fetch. When a fetch's reads,
not counting the hunks, took longer than 150 ms (the delay that already groups
refreshes), the next fetch caused by an edit, a command or a moved HEAD waits
that long once the fetch ends, at most 30 seconds. After a fetch that read
nothing because git timed out, it waits at least 10 seconds, doubling with
each timeout in a row up to a minute. Changes that arrive during the wait are
read when it ends, so an open pane still ends on the latest state. Opening the
pane, `/diff`, switching the base, `/clear` and `/resume` skip this wait, but
still queue behind a fetch already running. An open nobody asked for skips it
only on its first ask: later asks hold until the wait ends, and then one runs.

As in the built-in panel, files under a `Read` deny rule are left out and
counted as read-denied; files whose rules can't be checked are left out too
and counted as not shown. Ask attaches the files of the repository shown; for
one that may lie elsewhere it says that it can't be attached.

`hooks/register.ts` is the module; everything under `hooks/` is its parts.

## What it hooks

| event | what the hook does |
| --- | --- |
| `session.start` | Binds the engine once and registers `/diff` (a session where another `/diff` is listed leaves the plugin idle); asks `vcs.detect` for the git root its directory is under and keeps it through `/clear` and `/resume` (the directory itself where none is named); runs no git, as `/diff` or the first edit pins the repository there when it comes; off its dispatch, reads the transcript, and for a resumed session whose turns edited opens the pane as the first edit would. |
| `ui.render` of `PromptHint` | Reads the terminal's width and whether its layout docks a pane, which decide whether the first edit opens the pane. |
| `ui.render` of `Pane` | Draws the pane: docked, the repositories' tabs, header, base line, source picker, file list and toggles over the window of hunks; inline, the dialog. |
| `command.run` of `diff` | Pins the repository when none is and the pane is closed, opens or closes the pane (focused and closing on Escape without the fullscreen layout), says which, and remembers the choice; a run that starts before the last one has finished does nothing. |
| `ui.close` of the pane | Backs out of the dialog's detail view instead of closing; else remembers the person's close as `/diff`'s. |
| `ui.scroll` of the pane | Docked, moves the hunks under the pinned header and list (three rows a wheel tick, a page a page key), or the list when the wheel is over it, and keeps the engine's window still. |
| `ui.focus` in the pane | In the dialog's list, selects the file the ring lands on, re-centres the five rows on it, and lands the ring where that row now sits. |
| `ui.key` of the left and right arrows in the pane | Shows the session's previous or next repository. |
| `command.run` of `clear`, `resume` | Forgets the session's state, the pinned repository with it. `/resume` closes the pane; `/clear` leaves an open pane up and reads the repository it shows afresh. |
| `tool.call` of `Edit`, `Write`, `NotebookEdit` | After an edit that landed (not refused, not failed), refreshes an open pane. The main loop's first such edit pins the repository and asks to open the pane if the terminal has the room, checkpointing is on and it isn't a background session with `tui` set to `default`; after an ask that did not open it, any edit that lands asks again. |
| `tool.call` of `Bash`, `PowerShell` | After a command that was not refused, failed and interrupted ones too, refreshes an open pane; after an ask that did not open the pane, also asks to open it. |
| `turn.complete` | At the end of a main-loop turn with the pane seen, has the next poll ask another system's `revision` anew. |
| `prompt.submit` | Checks the armed file again, adds its hunks to the prompt's context and disarms. A task's notice, a scheduled prompt or a peer's message leaves it armed. |

## What it calls on `$`

`clock.after`, `clock.every`, `clock.now`, `command.register`, `env.get`
(`CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING`, `CLAUDE_CODE_SESSION_KIND`,
`HOME`), `fs.list`, `fs.read`,
`fs.stat`, `process.run` (git, read-only), `session.cwd`, `session.id`,
`session.messages`, `session.root`, `settings.read`, `state.get` (the added
folders, in the engine's `rules`), `store.get`, `store.set`, `telemetry.log`,
`telemetry.mark`, `tool.check` (`Read`, `Grep`, `Glob`), `ui.close`,
`ui.focus`, `ui.invalidate`, `ui.log`, `ui.open`, `ui.resolve`, `ui.status`,
`vcs.detect`, `vcs.diff`.

`$.telemetry` is the telemetry plugin's noun; where it is absent the rows
are dropped and nothing else changes.

## Try it

```sh
claude --plugin-dir /path/to/diff
```

then `/diff` inside a git repository with a modified file.
