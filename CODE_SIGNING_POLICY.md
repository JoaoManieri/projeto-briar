# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## What gets signed

Only the Windows files built from this repository by its GitHub Actions workflow ([`.github/workflows/build.yml`](.github/workflows/build.yml)):

- `Briar.exe`, the application inside the installer;
- `Briar-Setup.exe`, the installer;
- `GitBriar-Portable.exe`, the portable executable.

Every release is built from a commit on the `main` branch, on GitHub-hosted runners, from the source code in this repository. Nothing is signed from a developer's machine. Third-party components bundled by Electron keep their upstream signatures, or none; they are not re-signed under this policy.

## Team roles

- Committers and reviewers: [JoaoManieri](https://github.com/JoaoManieri)
- Approvers: [JoaoManieri](https://github.com/JoaoManieri)

Every person with write access to this repository uses multi-factor authentication on GitHub and on SignPath. Release signing requests are approved manually by an approver.

## Privacy policy

GitBriar (formerly Briar) has no telemetry and sends no information to its developers. Your code stays on your computer. The app only connects to other systems in these cases:

- **Git remotes you choose.** Fetch, pull, push and clone talk to the servers configured in your repositories, with your own credentials.
- **GitHub, if you connect an account.** Signing in happens on github.com in your browser. GitBriar then uses the GitHub API to list your repositories, suggest the name and email for your commits and show GitHub Actions results. The token stays on your computer, encrypted by the operating system's keychain (or only in memory, when there is no keychain).
- **Author photos, only if you turn them on** (Settings → Graph). GitBriar asks GitHub for the photo of the account linked to a commit's email, or Gravatar for it, sending Gravatar only a SHA-256 hash of the email. With the default setting (initials), nothing is requested.
- **Local AI, only when you click Install or Download** (Settings → Local AI). The llama.cpp runtime comes from its official GitHub releases and the models from Hugging Face, checked by SHA-256. The models run on your computer; your code is never sent anywhere.
- **Update checks.** The Microsoft Store version is updated by the Store. The other builds ask this repository's GitHub Releases, on launch and every 4 hours, whether a newer version exists, and the installer, AppImage and .deb builds download it.
- **Installing Git, only when you click "Install Git".** On Windows, through winget or the official Git for Windows installer from its GitHub releases; on Linux, through your distribution's package manager.

Questions or requests: open an issue at https://github.com/JoaoManieri/projeto-briar/issues.

## Reporting a problem

If you believe a signed GitBriar file was tampered with, or that the signing process was misused, open an issue in this repository.
