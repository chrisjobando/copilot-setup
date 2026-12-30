# Copilot plugins and MCP servers

A personal GitHub Copilot setup for Windows and macOS, published so others can
fork it and adapt it. One Node script recreates the plugins, user MCP servers
and global instructions on another computer without copying a Copilot
profile, and a second script checks what's already there.

The installer is **add-only**, not a background sync. It never edits or
removes existing plugins, servers or instructions, including disabled or
customized entries. `--what-if` previews additions without changing anything.

Licensed under the [MIT License](LICENSE).

## What it sets up

Everything the scripts install or check is listed in [`setup.mjs`](setup.mjs):

| Item | Source | Tools |
| --- | --- | --- |
| Plugin `svelte` | `svelte@svelte` from `sveltejs/ai-tools` | — |
| Plugin `visual-pr` | `visual-pr@awesome-copilot` from `github/awesome-copilot` | — |
| MCP `github` | `https://api.githubcopilot.com/mcp` | all (`*`) |
| MCP `dev.svelte/mcp` | `npx -y @sveltejs/mcp@latest` | all (`*`) |
| MCP `chrome-devtools` | `npx -y chrome-devtools-mcp@latest` | all (`*`) |
| MCP `playwright` | `npx -y @playwright/mcp@latest` | all (`*`) |
| MCP `codegraph` | `npx -y @colbymchenry/codegraph@1.6.7 serve --mcp --no-telemetry` | all (`*`) |
| Global instructions | [`copilot-instructions.md`](copilot-instructions.md), pointing at an engineering standards checkout and the home media server notes | — |

Copilot installs the current marketplace release of each plugin; an existing
direct install is kept. The user `github` server is separate from Copilot's
built-in GitHub server, and the Svelte plugin also brings its own `svelte`
server. Browser software and OS permissions aren't installed by this script.
The browser servers use Google Chrome unless you pass `--browser=edge`.

**All tools are exposed by default.** The browser servers include tools that
run arbitrary page scripts (`evaluate_script`, `browser_evaluate`,
`browser_run_code_unsafe`) and upload local files (`upload_file`,
`browser_file_upload`), and `github` can write to repositories your account
can reach. If you don't want that, see [Limit MCP access](#limit-mcp-access).

## Adapt it for yourself

Fork the repository, then edit `setup.mjs`. Both scripts read it:

- **`standards`**: the GitHub repository with your engineering standards,
  as `{ repo: '<owner>/<repo>', folder: '<folder>' }`. The installer clones it
  to `~/repos/<folder>` when no checkout exists. Set it to `null` if you don't
  have one; the scripts then skip standards and global instructions.
- **`plugins`**: `name@marketplace` specs and the GitHub repository hosting
  each marketplace.
- **`servers`**: MCP servers with a `url` (HTTP) or `command` (stdio), and
  `tools`: `'*'` or a list of tool names.
- **`copilot-instructions.md`**: the global instructions template.
  `{{STANDARDS_README}}` is replaced with the standards README path. The
  `Home media server` section points agents at `~/repos/media-server/README.md`;
  edit or remove it in your fork.

For a one-off choice without editing, both scripts accept the same options:

| Option | Effect |
| --- | --- |
| `--skip=<name>,...` | Leave out plugins or MCP servers by name, for example `--skip=playwright,visual-pr`. |
| `--browser=edge` | Run `chrome-devtools` and `playwright` with Microsoft Edge instead of Google Chrome (default `--browser=chrome`). |
| `--no-standards` | Don't clone standards or create global instructions. Git and GitHub CLI are then not needed. |
| `--standards=<path>` | Use an existing standards checkout instead of cloning. |

Pass the same options to `doctor.mjs` so it reports those items as
`SKIPPED` rather than missing, and compares browser servers with the browser
you chose.

### Use Microsoft Edge

The browser servers use Google Chrome by default. With `--browser=edge`, the
installer adds `--browser msedge` to Playwright, and `--executablePath` with
the Edge program to Chrome DevTools, which has no Edge channel. It looks for
Edge in its standard location: `Program Files (x86)`, `Program Files` or
`%LOCALAPPDATA%` on Windows, and `/Applications` on macOS. If Edge isn't
found, the installer stops before making changes. To use a browser elsewhere,
add the argument to the server in your fork.

An existing server isn't switched, because the installer is add-only. To
move a registered server to Edge, remove it with `copilot mcp remove <name>`
and rerun the installer with `--browser=edge`.

## First setup

Install [Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli)
and a current Node.js LTS with `npx`. Git and [GitHub CLI](https://cli.github.com/)
are needed to clone this repository and the standards repository. On a Mac
with [Homebrew](https://brew.sh/), leave out any tools you already have:

```sh
brew install git gh node
brew install --cask copilot-cli
```

On Windows, use the installers linked above or `winget`. The Copilot app alone
isn't enough; the scripts need the `copilot` command on `PATH`.

If your fork or standards repository is private, sign in to an account that
can read them (`gh auth login`). Use the normal user profile, not an
administrator shell or a custom `COPILOT_HOME`.

Close the Copilot app and open a terminal. Replace `<owner>` with your GitHub
account. These commands clone into `~/repos/copilot-setup` and work in any
shell on both systems. Review the preview first:

```sh
cd ~
gh repo clone <owner>/copilot-setup repos/copilot-setup
cd repos/copilot-setup
node install.mjs --what-if
```

Add the options from [Adapt it for yourself](#adapt-it-for-yourself) if
needed, for example `node install.mjs --what-if --no-standards`. If the
proposed additions look right, run the same command without `--what-if`.

### Global instructions

Repos live in `~/repos/<name>` on both systems. The installer looks for the
standards checkout in `~/repos/<folder>`, then the older Windows location
`~/.copilot/repos/<folder>`, and clones to `~/repos` if neither exists.

If `~/.copilot/copilot-instructions.md` doesn't exist, the installer creates
it from the template with the standards path filled in. An existing file is
kept; the installer warns if it doesn't mention the standards. Edit the
template here, then copy changes into your live file.

## Finish in the app

1. Open Copilot under the same account. In **Customize > Installed**, check
   the plugins and servers you selected. Enable **Browser Use** and
   **Computer Use** if wanted and available, and complete browser and device
   permission prompts. On a Mac, Computer Use needs Accessibility and Screen
   Recording permission.
2. Connect any account connectors you use under **Customize > MCP** (the
   personal setup uses **Vercel** and **Supabase**). Use **Sign in** under
   **Installed** for any MCP server that requests it.
3. Start a new session. Running the installer preview again should show no
   pending additions. This checks registration, not service authentication.

## Check this computer

From the `copilot-setup` folder, run:

```sh
node doctor.mjs
```

Add the same `--skip`, `--browser`, `--no-standards` or `--standards` options
you used for the installer. The doctor reads the default `~/.copilot` profile without
changing it, even if `copilot` isn't on `PATH`.

- **Tools and instructions:** Check the running Node build for LTS, look for
  `copilot`, `npx`, `git` and `gh` on `PATH` (tools the selected setup doesn't
  need are `OPTIONAL`), locate the standards README and compare global
  instructions with the rendered template. Review differences manually; they
  may be intentional.
- **Plugins and MCP:** Check local registrations, explicit disabled flags and
  each server's tool selection against `setup.mjs`. An `OK` line shows the
  exposure, such as `all tools "*"` or `3 listed tool(s)`, and notes when a
  package floats with `@latest`. `OUTDATED` means a configured package
  version is below a setup pin. `DRIFT` means a different
  definition or tool selection, not necessarily an older one. With
  `--browser=edge`, the doctor also checks that Edge is installed. `SKIPPED` means
  you left the item out; a skipped item that's still registered is `INFO`.
  Review entries in **Customize > Installed** before making changes.
- **Personal skills (advisory):** Check `~/.copilot/skills` against its local
  Git revision, including missing skills, helpers, references and tracked
  edits. Extra skills can stay on this machine. Check Python 3.10+, shared
  `create-pr` references and starter tools where relevant. For `watch-video`,
  local frames need `ffmpeg` and `ffprobe`, links need `yt-dlp`, and
  transcription needs `faster-whisper` on Windows or `yap` on macOS 26+.
  The Python probe checks standard package locations, not model readiness.

`UNVERIFIED` means there isn't enough local evidence. Git counts compare
with the **cached upstream**, not the live remote. The doctor doesn't fetch,
install, update, run Copilot, launch plugins or MCP servers, send telemetry,
or print private settings. It can't establish release freshness, whether
listed tool names still exist, account access or service health. Exit code
`1` means a confirmed core setup difference, `2` means invalid options, and
`0` means no confirmed core difference. Advisory, skipped and unverified
checks don't change the exit code.

Run the offline tests with `node --test doctor.test.mjs`.

## Limit MCP access

Copilot CLI's `copilot mcp add --tools` takes `*`, a comma-separated list of
tool names, or `""` for none; the installer passes each server's `tools` from
`setup.mjs`. Choose one of these:

- **Leave a server out:** `node install.mjs --skip=playwright,chrome-devtools`.
- **Narrow a server in your fork:** replace `tools: '*'` with a list. For
  example, this Playwright selection reads pages without running scripts,
  filling forms or uploading files:

  ```js
  playwright: {
    command: ['npx', '-y', '@playwright/mcp@latest'],
    tools: [
      'browser_navigate', 'browser_navigate_back', 'browser_snapshot', 'browser_take_screenshot',
      'browser_console_messages', 'browser_network_requests', 'browser_network_request',
      'browser_find', 'browser_wait_for', 'browser_tabs', 'browser_resize', 'browser_close',
    ],
  },
  ```

  These names come from `@playwright/mcp` 0.0.88. Navigation still loads any
  URL you or the agent choose. Because the package floats, a release can
  rename or add tools; recheck names now and then. The doctor can't, because
  it never launches servers.

Because the installer is add-only, it won't narrow a server that's already
registered. Change it in **Customize > Installed**, or remove it with
`copilot mcp remove <name>` and rerun the installer. The doctor reports
`DRIFT` until the live selection matches `setup.mjs`.

## Package versions

npm-launched servers follow one of two policies:

- **Float with `@latest`:** `chrome-devtools`, `playwright` and
  `dev.svelte/mcp`. The browser servers drive Chrome or Edge, which update
  themselves, so they should keep up. The Svelte server follows the Svelte
  docs and was already behind when it was pinned. A floating package resolves
  to whatever npm serves when `npx` launches it, so new code can run without
  a review step. The doctor reports these as `OK` when the live entry also
  uses `@latest`, but it can't confirm which release actually runs. To pin
  one in your fork, replace `@latest` with a version.
- **Pinned:** `codegraph` stays at `@colbymchenry/codegraph@1.6.7`, because
  local `.codegraph/` indexes depend on a matching version. The doctor reports
  `OUTDATED` for a live entry below the pin.

To bump CodeGraph:

1. Check the release notes and `npm view @colbymchenry/codegraph version engines`.
2. Update the version in `setup.mjs`, the table above and
   [Index a project for CodeGraph](#index-a-project-for-codegraph).
3. Run `node --test doctor.test.mjs`. Then on each computer, update the live
   entry in **Customize > Installed**, or remove it and rerun the installer,
   and rebuild existing indexes with the new version.

Plugins aren't pinned; update them with `copilot plugin update <name>`.

## Index a project for CodeGraph

[CodeGraph](https://github.com/colbymchenry/codegraph) helps an agent find code
and trace calls. The index stays on your computer. Turn off telemetry for
the session with `export CODEGRAPH_TELEMETRY=0` on a Mac or
`$env:CODEGRAPH_TELEMETRY = '0'` in Windows Terminal, then run this once in
each larger repo:

```sh
npx -y @colbymchenry/codegraph@1.6.7 init --local-only
```

`--local-only` keeps `.codegraph/` out of Git. The index updates itself while
Copilot is running. To remove it, run the same command with `uninit` instead of
`init --local-only`. Use the same version here and in `setup.mjs`.

## Later updates

From the `copilot-setup` folder, run:

```sh
git pull --ff-only
node install.mjs
```

Skip the second command if the pull fails, and add the options you normally
use. If a command fails, fix the reported problem and rerun; completed
additions are retained. A pull alone doesn't modify your live configuration.

Keep only reviewed setup commands here. Never commit live profile files,
tokens, OAuth data, local permissions or plugin caches. Personal skills are
managed separately in `~/.copilot/skills`.
