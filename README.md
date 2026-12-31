<div align="center">

<img src="build/icon.png" width="88" alt="GitBriar logo">

# GitBriar

**The free, open-source Git GUI with a commit graph you'll actually enjoy using.**

Visual branch graph · drag-and-drop merges · side-by-side conflict resolution · tabs · stash · one-click clone from GitHub.<br>
Private repositories included. No account. No subscription. No telemetry.

[![Latest release](https://img.shields.io/github/v/release/JoaoManieri/projeto-briar?label=latest&color=5bd6b0)](https://github.com/JoaoManieri/projeto-briar/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-5bd6b0)](LICENSE)
![Platforms: Windows and Linux](https://img.shields.io/badge/platforms-Windows%20%7C%20Linux-5aa9ff)

<a href="https://apps.microsoft.com/detail/9NR694XNJF3D?mode=direct"><img src="https://get.microsoft.com/images/en-us%20dark.svg" width="180" alt="Get it from Microsoft"></a>

[**Download for Linux**](https://github.com/JoaoManieri/projeto-briar/releases/latest/download/GitBriar-x86_64.AppImage) &nbsp;·&nbsp;
[Portable for Windows](https://github.com/JoaoManieri/projeto-briar/releases/latest/download/GitBriar-Portable.exe) &nbsp;·&nbsp;
[All downloads](#download) &nbsp;·&nbsp;
[🇧🇷 Português](README.pt-BR.md)

</div>

![GitBriar showing a real project's commit graph, the work-in-progress row, the changed files grouped by folder and the commit box](docs/images/hero.png)

## Why GitBriar?

The nicest Git GUIs tend to put the essentials behind a sign-in screen and a monthly plan: private repositories, multiple tabs, a proper merge-conflict editor. **GitBriar doesn't.** Every feature works on every repository you have — public, private or your company's — and the whole app is MIT-licensed.

- **Free for real.** Private and organization repositories work out of the box. No trial, no "Pro" tier, no seat limits.
- **No GitBriar account.** GitBriar uses the Git and SSH credentials you already have, or signs in to GitHub through your browser. It never asks for your password.
- **Local-first.** Your code never leaves your machine. The interface talks to Git through a server bound to `127.0.0.1` only.
- **Real Git under the hood.** Every action runs the `git` you already have installed, and dialogs show you the exact command before it runs. No hidden magic, no proprietary repo format.
- **Safe by default.** Discarded changes go to the stash first and can be undone with one click. Reset, cherry-pick, revert and rebase offer an undo right after, a hard reset stashes your work first, and force push only happens when you ask for it, with `--force-with-lease`.

## Features

### A commit graph you can read at a glance

![Busy commit graph with eight colored lanes and a selected commit showing its changed files](docs/images/graph.png)

- Every line of development gets its own colored lane, drawn with straight lines and rounded corners, and each commit shows its author's initials. Your current branch always sits in the first column; commits it doesn't contain are dimmed.
- Drag the dividers between column titles to resize them (double-click to reset). On a narrow window the hash column steps aside so the message keeps its room.
- Lanes never get squeezed: the ones that don't fit in the graph column fold into a thin strip at its right edge and open up again as you widen it.
- Local and remote branches pointing at the same commit share one label (laptop and cloud icons), so the graph stays clean.
- Several branches on one commit collapse into **+N**; hover to see them all, click to check out, drag to merge.
- Search by message, author or hash (<kbd>/</kbd>), highlight one branch's history, filter by author, zoom, and move with <kbd>↑</kbd> <kbd>↓</kbd>.
- Click a commit to see the files it touched and the diff of each one.

### Drag. Drop. Merged.

![Merge preview predicting 12 incoming commits and conflicts in 5 files before merging](docs/images/merge-preview.png)

- Drag a branch onto another — in the sidebar, on the graph or on the branch picker — to merge it.
- Before anything changes, GitBriar tells you how many commits are coming in and **exactly which files will conflict**.
- Target branch simply behind on the same line? GitBriar fast-forwards it — even when it isn't the branch you're on, without a checkout.
- Double-click any branch to check it out. Double-click a remote branch and GitBriar switches to your local copy and catches it up.

### Pull requests and merge requests

- Open a **pull request** (GitHub) or **merge request** (GitLab) for a whole feature branch: the button next to **Merge**, or right-click any branch → **Open pull request…**.
- GitBriar lists every commit the target doesn't have yet, suggests a title and a description built from them (Conventional Commits are grouped into features, fixes and so on), pushes the branch first when needed (never force push) and creates the request with your connected account. Draft and, on GitLab, "delete source branch" are one checkbox away. If one is already open for that branch, you get its link instead of a duplicate.
- No account connected? GitBriar still pushes the branch and opens the creation page in your browser, already filled in.
- **Protected branches:** when a push is rejected because the target only accepts changes through a PR/MR (GitHub `GH006` or rulesets, GitLab protected branches), GitBriar explains it and offers to open the request from the feature branch that went into the merge. If no branch holds those commits, it creates one from the current commit. The merge dialog warns ahead of time when the target is protected on GitHub or GitLab.

### Conflict Radar

Open **Conflict Radar** in the repository sidebar. By default, GitBriar checks what would happen if local and remote-tracking branches were merged into the branch you have checked out, prioritizing local branches. In **Settings**, you can instead compare the current branch, all local branches, or selected remote-tracking branches against a fixed target, or set up custom source → target pairs. GitBriar suggests a fixed target from the locally known remote default or common branch names. Automatic monitoring and notifications are configurable per repository.

GitBriar checks committed tips when a repository opens, after a successful fetch or a ref change, and on manual refresh. It reuses results when the compared commits and relevant Git settings match. The radar uses Git's local [merge preview](https://git-scm.com/docs/git-merge-tree) without changing HEAD, the index, the working tree, or branch refs. Remote branches reflect the last fetch. A notification appears when a previously checked pair develops a new or changed conflict.

- Green means Git detected no merge conflicts. Blue means fast-forward is possible. Gray means the destination already contains the source.
- Red marks a detected conflict in the sidebar and graph. A dashed ring marks the source branch’s tip. Click the triangle to open the analysis and inspect full paths, conflict types, commit authors, common bases, and file diffs.
- Yellow marks an outdated or unavailable result, an error, or no common ancestor in the local history. A spinner shows a check in progress.

Each check covers at most 40 pairs. Details show up to 200 conflicting files and 50 exclusive commits per side, and large patches may be shortened or unavailable. Shallow or partial clones can lack history or objects needed for a preview. Divergent tips need a Git version that supports modern `merge-tree`. GitBriar skips simulations that may run external merge drivers or filters. A clean result only covers Git merge conflicts. Review and test the combined code separately. The radar never performs a merge. **Open merge preview** leads to the normal confirmation for an eligible local target.

### Smart Commit with local AI

Click **✨** next to the commit message in the changes panel. If your changes fit in one commit, GitBriar fills in the summary and description; otherwise it proposes a sequence of focused commits for your work in progress: which hunks go together, the type and scope, the message (Conventional Commits or plain, in English, Spanish or Portuguese) and the order. Edit everything — move hunks between commits, split a file, merge or drop commits, rewrite messages — then approve. Nothing is committed until you confirm.

- **100% local.** No cloud, no API key, no code telemetry. Without a model, suggestions come from deterministic rules (code structure, imports, tests, docs, lockfiles and your repository's history).
- **Optional local models** run through llama.cpp: Qwen2.5-Coder 0.5B and 1.5B (experimental). GitBriar detects your CPU, memory and GPU, recommends a model, and downloads the runtime or a model only when you ask, verifying the SHA-256. You can also import your own GGUF model.
- **Safe by design.** The analysis only reads the repository. Each commit is built in a temporary index, hooks and signing still apply, and GitBriar checks HEAD, the index and your files before every step. What you leave out stays in the working tree, and what you had staged stays staged. If a commit fails, GitBriar stops and undoes nothing on its own.
- Model output is validated against a schema and can never add files, drop hunks or run commands; anything invalid falls back to the deterministic plan.

Details, architecture and known limitations: [docs/smart-commit.md](docs/smart-commit.md) (in Portuguese).

### Merge conflicts, side by side

![Conflict editor showing your version and the incoming version next to each other, with one-click choices](docs/images/conflict-editor.png)

- Every conflicting hunk is shown as **your version** next to the **incoming** one. One click keeps yours, takes theirs, or keeps both (in either order).
- A red banner keeps the conflict visible — even after a restart — until someone resolves it or aborts.
- Prefer your own editor? Fix the file there and mark it resolved. Then finish the merge — or abort and get your branch back exactly as it was.

### Clone from a URL — or straight from your GitHub account

<img src="docs/images/clone.png" width="560" alt="Clone screen with a repository URL, destination folder and the git clone command">

- Paste any Git URL (HTTPS, SSH or a local path), choose a folder, and watch live progress. Cancel anytime.
- Or connect GitHub — **Sign in with GitHub** in your browser, your existing **GitHub CLI** login, or a personal access token — and pick from a searchable list of your personal, organization and collaborator repositories.
- The token is encrypted by your operating system's keychain and used for the GitHub API and for fetch, pull, push and clone with `https://github.com` remotes. It's passed to Git as an HTTP header, so it never ends up in the remote URL or in `.git/config`.
- The new clone opens in its own tab as soon as it's done.

### Everything else you'd expect

- **Tabs** for multiple repositories (<kbd>Ctrl</kbd>+<kbd>T</kbd>, <kbd>Ctrl</kbd>+<kbd>Tab</kbd>), each with its own state. An operation running in one tab never blocks the others.
- **Stage and commit** by ticking files in a list grouped by folder, with lines added and removed for each one. The commit box stays on screen no matter how many files you changed, and <kbd>Ctrl</kbd>+<kbd>Enter</kbd> commits.
- **Stash** with a message, staged-only or including untracked files; pop, apply, create a branch from a stash, and undo a drop.
- **Discard with a safety net**: changes are stashed first and an undo button shows up right away.
- **Tags** that suggest the next version for you (`v1.0.4` → `v1.0.5`), annotated tags, push and delete — locally or on the remote.
- **Branches**: create from any commit, delete local and/or remote, with protection against losing commits that exist nowhere else.
- **Pull** (fast-forward or merge), **Push** (sets the upstream on the first push; when the branch has diverged after a rebase, an opt-in safe force push with `--force-with-lease`) and **Fetch**, plus a quiet background auto-fetch.
- **Right-click menus** on branches, tags and commits, relative to the branch you're on: merge, rebase and fast-forward onto it, cherry-pick a commit into it, revert, reset (soft, mixed or hard), checkout a commit, rename a branch, track or untrack its remote branch and push a branch that isn't the current one. Cherry-pick, revert and rebase that stop on a conflict use the same conflict editor as merge, with continue, skip and abort.
- **Run a branch with one click**: save commands such as `npm run dev` per repository and hit play on the current branch, on another branch (checked out first) or on a worktree (in its own folder, no checkout). Output, stop, restart and the local address show up below the graph, and a command can also run on every checkout. Your own variables go into the command as `{{PORT}}` (so they never clash with the shell's `${PORT}`) and into the program's environment. Commands are stored on your computer, never read from the repository.
- **Operation log** with every Git command GitBriar ran during the session.
- **Automatic updates** on Windows and Linux.
- **Settings** (gear icon, <kbd>Ctrl</kbd>+<kbd>,</kbd>): the interface language (English, Spanish or Brazilian Portuguese), the graph columns, author photos (from GitHub or Gravatar, linked to their profile in the commit panel) or initials, absolute or relative dates, your commit name and email globally or just for one repository, the auto-fetch interval, your GitHub account, the local AI for Smart Commit, the most common Git options in plain words, and an editor for every key in `~/.gitconfig` or the repository's `.git/config`.

> The screenshots show the real history of *Pindorama*, an indie game whose team uses GitBriar every day — busy branches, weekly merges, real conflicts.

## GitHub Actions

Open **GitHub Actions** in a repository's sidebar, or click an Actions indicator next to a commit in the graph. The panel starts with the current branch when a matching remote reference exists. **All recent runs** shows the repository's recent workflows, including PR runs whose `head_sha` is absent from the local graph. Choose the GitHub remote to inspect forks separately (`origin` and `upstream`, including a distinct push URL). HTTPS, SCP-style SSH and `ssh://git@github.com/…` remotes on github.com are supported.

**A floating progress bar**, initially collapsed, appears at the bottom of the graph (not over the Conflict Radar or Actions panels; turn it off in **Settings → Graph**) only when there is a run for the monitored branch/commit or an active post-push wait. Collapsed, it shows the run's status, a segment per job (filled as its steps finish), the current step, the elapsed time and how many other workflows ran on the commit; after a push it counts down while waiting for GitHub. Expanded, it lists the commit's workflows, estimates the time left from the branch's recent runs of the same workflow, shows the last 10 results, the steps of the highlighted job and, when a job fails, opens at the failing step with the last lines of its log (read-only, fetched only for failed jobs). Parallel jobs remain independent; stages are not a fabricated test/build/deploy sequence. The tested SHA is shown explicitly, with a warning when it differs from the current commit. The **GitHub Actions** graph column can be shown or hidden in **Settings → Graph → Columns**, with the choice saved on this computer. The column is only shown when loaded graph commits have runs or an active post-push wait. Overlay and panel share job requests; switching tabs stops offscreen job polling.

Runs show the workflow, branch/tag, event, exact commit, time, duration, status and attempt. Expand a run to see jobs and available steps; failures are highlighted. **Open on GitHub** opens the run or job logs in your browser. The graph associates results only with the chosen remote repository and exact `head_sha`; it never substitutes a previous run on the same branch. Multiple workflows and cached attempts for a commit stay inspectable. Jobs are fetched for the selected attempt only.

After a successful GitBriar push, Actions watches the destination repository, ref and SHA for up to two minutes, because a push may not trigger a workflow. **Waiting for a run**, **No runs found** and **Status unavailable** are separate states. Pending runs continue to update after switching tabs, and success/failure produces a quiet in-app notice. Turn notices off per local repository in the panel. Existing completed runs on the initial load do not notify. Closing a repository cancels its monitoring; watches and run data are session-only, while remote and notice preferences persist.

The feature uses the official [workflow runs](https://docs.github.com/en/rest/actions/workflow-runs) and [attempt-specific jobs](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run-attempt) APIs, with GitBriar's connected GitHub account for private repositories. Fine-grained tokens need repository access and **Actions: read**; organization restrictions may require authorization. Tokens remain in the local backend. Public repositories can be queried without signing in, subject to GitHub's lower unauthenticated limits. Authentication, permission and repository-access errors appear in the panel.

Monitoring queries GitHub about every 15 seconds while the panel is visible or runs/pushes are being followed, then stops. Requests share a bounded ETag cache, deduplicate concurrent reads, cancel obsolete work, and back off for network errors and rate limits. Cached results remain visible as outdated on failure. Lists and jobs use 50 items per page (up to 100 pages); the session retains up to 300 run attempts, 30 push watches and 64 API cache entries per open repository. Runs are followed for up to 24 hours. Only loaded recent runs appear on the graph, so an empty result is not proof that no historical workflow ever ran. Duration uses the run's start/update timestamps. This version is read-only: dispatching, approving, cancelling, rerunning and editing workflows are outside its scope. GitHub Enterprise hosts and Actions logs inside GitBriar are not supported.

To verify the UI without pushing anything or using a GitHub account:

```bash
npm run build
node tests/fixtures/actions-app.mjs
# Optional: BRIAR_FIXTURE_PHASE=running (or success) to preview stage states.
# Open http://127.0.0.1:4317 (BRIAR_FIXTURE_PORT overrides the port).
```

The fixture creates disposable repositories with two GitHub remotes, multiple workflows, a PR SHA outside the graph and a failed job in attempt 2. Follow graph indicator → CI → failed `npm test` step. All Actions responses are simulated. `npm test` also checks delayed discovery, attempt separation, access failures, rate limits, caching, cancellation, preferences and repository isolation.

## Download

| System | Download | Notes |
| --- | --- | --- |
| **Windows** | [**Microsoft Store**](https://apps.microsoft.com/detail/9NR694XNJF3D?mode=direct) | Recommended: signed by Microsoft, updates through the Store |
| Windows | [GitBriar-Portable.exe](https://github.com/JoaoManieri/projeto-briar/releases/latest/download/GitBriar-Portable.exe) | Runs without installing |
| **Linux** | [**GitBriar-x86_64.AppImage**](https://github.com/JoaoManieri/projeto-briar/releases/latest/download/GitBriar-x86_64.AppImage) | Any distribution |
| Linux (Ubuntu/Debian) | [GitBriar-amd64.deb](https://github.com/JoaoManieri/projeto-briar/releases/latest/download/GitBriar-amd64.deb) | Shows up in your app menu |

Every version is on the [Releases page](https://github.com/JoaoManieri/projeto-briar/releases).

On first launch, GitBriar gets you ready in three steps, in your system language (switch it at the top of that screen):

1. **Git.** If it's missing, GitBriar installs it: through winget or the official Git for Windows installer on Windows, through your package manager on Linux.
2. **GitHub (optional).** Sign in through your browser, with your GitHub CLI login, or with a token.
3. **Your name and email** for commits, suggested from your GitHub account (including the private `noreply` address).

You can redo any of it later from **Set up Git and GitHub** on the start screen, or change it in **Settings** (gear icon). Push and pull use the same authentication as your terminal; with GitHub connected, `https://github.com` remotes use that account.

- **Windows:** install from the [Microsoft Store](https://apps.microsoft.com/detail/9NR694XNJF3D?mode=direct). Microsoft signs the package, so there's no SmartScreen warning, and updates come through the Store. Prefer not to install? Download `GitBriar-Portable.exe` and run it. It isn't code-signed yet, so SmartScreen may warn you: click **More info → Run anyway**. Signing will come through the SignPath Foundation; see the [code signing policy](CODE_SIGNING_POLICY.md).
- **Linux (AppImage):** `chmod +x GitBriar-x86_64.AppImage` and open it.
- **Linux (.deb):** `sudo apt install ./GitBriar-amd64.deb`.

Then click **Choose folder…** to open a repository you already have, or **Clone** to download one. The Microsoft Store keeps the Store version up to date. The other builds check for updates on launch and every 4 hours: the AppImage and .deb download the update in the background and ask you to restart, and the portable executable tells you a new version is out.

## FAQ

**Is it really free?**
Yes. MIT license, every feature, as many private repositories as you want, no account.

**Does it work with GitLab, Bitbucket, Azure DevOps or my own server?**
Yes — anything `git` can talk to. GitHub additionally gets the repository list on the clone screen.

**Does GitBriar store my password?**
No. Push, pull and fetch go through your existing Git credential helper or SSH keys. If you connect GitHub, GitBriar keeps a GitHub token instead — never your password — encrypted by your OS (or in memory only, if no keychain is available), and uses it for `https://github.com` remotes.

**What language is the interface in?**
English, Spanish or Brazilian Portuguese. GitBriar follows your system language; pick another one on the first-run screen or in **Settings → Language**, and it switches right away. The buttons keep the Git words you already know — *Pull*, *Push*, *Fetch*, *Stage*, *Merge*, *Stash* — and every dialog shows the Git command it will run. Output that comes straight from Git appears as Git writes it.

**macOS?**
There are no published macOS builds yet. GitBriar is plain Electron + Node, so running it from source should work, but it hasn't been tested there.

## Build from source

Requires **Node.js 22.13+** and **Git**.

```bash
git clone https://github.com/JoaoManieri/projeto-briar.git
cd projeto-briar
npm install
npm run app     # build the interface and open GitBriar in a window
npm run dev     # browser mode with hot reload at http://127.0.0.1:5173
npm test        # tests run against throwaway repositories
```

Pass `npm run dev -- --repo /path/to/clone` to open a clone directly. The dev server reloads Git server code on changes and uses a separate API port so it can run alongside the desktop app.

- `src/` — the interface (React + TypeScript).
- `server/` — Git operations, calling your system's `git`; cloning, the GitHub account, the first-run setup, Git config and settings.
- `electron/` — the desktop window and auto-updates.
- `tests/` — tests for the Git layer.

The **CI** workflow runs tests on Linux and Windows, then builds the app, for pushes to `main` and pull requests targeting `main`. It uses read-only repository permissions and publishes no artifacts or releases.

To publish an existing version tag, manually run **Instaladores** from `main` and set its `tag` input (for example, `v1.0.1`). The workflow builds that tag’s exact commit and uses its version, without advancing or moving the tag. Leave `tag` empty for automatic version selection. Already published releases are protected against replacement.

By default, a push to `main` also publishes a new release automatically. Include `[skip release]` in the head commit message to run CI without creating a release or changing the version. `[skip ci]` skips all push-triggered workflows. The release process is documented (in Portuguese) in [README.pt-BR.md](README.pt-BR.md#publicar-uma-versão), and Windows code signing in [docs/assinatura-windows.md](docs/assinatura-windows.md) and the [code signing policy](CODE_SIGNING_POLICY.md).

## License

[MIT](LICENSE) © João Manieri
