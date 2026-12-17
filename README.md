# Fruvvo

Your Claude Code skills as little bots that live in the corner of your screen: the menu bar on a Mac, the system tray on Windows. Click the smiling face, pick a bot, give it a job. Make a new bot by describing it in plain words.

Built for the doola AI workshop. Bots run on your own computer with your own Claude plan.

## Install

You need a Claude plan that includes Claude Code (Pro, Max, Ultra, Team or Enterprise).

**Mac** (macOS 13 or newer). Open Terminal (press Command + Space, type Terminal, press Return), paste this line and press Return:

```bash
curl -fsSL https://raw.githubusercontent.com/tirthak-doola/fruvvo/main/install.sh | bash
```

**Windows** (64-bit Windows 10 version 1809 or newer, or Windows 11). Open PowerShell (click Start, type PowerShell, press Enter), paste this line and press Enter:

```powershell
irm https://raw.githubusercontent.com/tirthak-doola/fruvvo/main/install.ps1 | iex
```

The installer takes about 3 minutes. It installs Claude Code if you don't have it yet, downloads Fruvvo, signs you in to Claude in your browser, and opens Fruvvo. It needs no administrator password and only touches your own user folder.

Then click the smiling face in the menu bar (Mac, top right) or by the clock (Windows, bottom right).

## Use it

- **Try a bot.** Click **Tally** and send `Run on orders.csv`.
- **Make your own.** Click **New bot**, give it a name, describe the job, and click **Write my bot**. Claude writes the recipe; you read it, change anything, and click **Save bot**.
- **Give it files.** In a chat, click the paperclip or drag files in. Fruvvo copies them into your Fruvvo folder, where bots can read them.
- **Change a bot.** In its chat, click the pencil to edit its recipe.

## Where things live

| What | Mac | Windows |
| --- | --- | --- |
| The app | `~/Applications/Fruvvo.app` | `%LOCALAPPDATA%\Fruvvo` |
| Your bots (one folder each, with a SKILL.md) | `~/.claude/skills` | `%USERPROFILE%\.claude\skills` |
| Your Fruvvo folder (files bots read and save) | `~/Fruvvo` | `%USERPROFILE%\Fruvvo` |

The first time Fruvvo opens, it adds Tally and some made-up practice files, then asks which team you're on and adds example bots for that team:

| Team | Example bots |
| --- | --- |
| Operations | Memo, Sorty, Nudge |
| Customer support | Echo, Sorty, Lingo |
| Sales and partnerships | Follo, Notie, Nudge |
| Bookkeeping and tax | Penny, Notie, Nudge |
| Marketing | Spark, Lingo, Memo |
| Something else | Notie, Memo, Nudge |

You can add another team's bots later from **New bot**, under "Or add bots another way". Fruvvo never replaces a bot you already have.

To share a bot, open it and click the share button (the arrow out of a box) at the top. Fruvvo saves it as one `.skill` file in your Fruvvo folder, under **Shared bots**, and shows you the file. Send it on Slack or by email. It holds the recipe and any files in the bot's folder, never your Connections choices. A `.skill` file is the same format claude.ai uses for skills.

To add a bot someone shared with you, click **New bot**, then **From a shared file** and pick the `.skill` (or `.zip`) file, or **From a folder** and pick the bot's folder (the one with a SKILL.md in it) or a folder of bots.

## What a bot can do

A bot can read files and create or edit files in your Fruvvo folder. Anything else that would normally need your approval, such as editing files elsewhere, running programs or using the web, is refused, because nobody is there to click Yes. Use made-up data while you learn, and never give a bot passport numbers, SSNs, ITINs or bank details.

## Connectors: letting a bot use your apps

Claude Code can use the apps you've connected on claude.ai, such as Slack, HubSpot or Google Drive, while you're signed in with your Claude account. A bot can use them only if you allow it:

1. Open the bot and click the plug button at the top.
2. Fruvvo lists your connected apps first; apps that aren't connected are folded underneath. Type in the search box to find an app or a tool by name. Switch an app on and the bot may use its tools that look things up. Tools that change things (send, post, edit, delete) stay off unless you tick them under **Choose tools**.
3. Click **Save**.

If a bot wants an app tool you haven't ticked, Fruvvo asks you in the bot's chat: **Allow** (this once), **Always allow** (ticks it for that bot) or **Don't allow**. If your organization has set a tool to need approval every time, Fruvvo asks every time and there is no Always allow. If the panel is closed, you get a notification.

A recipe can say which apps it works with, with a `connectors:` line in its header, for example `connectors: Slack, HubSpot, Google Sheets (append_values)`. Words in brackets are tools that change things the bot asks for. Fruvvo ticks those for you the first time you open Connections, and nothing is allowed until you click Save.

What you allow is kept on your computer, in Fruvvo's own settings, not in the bot's recipe. Sharing a bot shares the recipe, never your permissions. Bots you add from a file or a folder have any `allowed-tools` line taken out of their recipe for the same reason.

No connectors listed? Connect apps at [claude.ai/customize/connectors](https://claude.ai/customize/connectors), then click refresh in Connections.

## Update or remove

- **Update:** paste the install line again. Your bots and files stay.
- **Remove on Mac:** quit Fruvvo (right-click the face, Quit Fruvvo), then drag `Fruvvo` from the Applications folder in your home folder to the Trash.
- **Remove on Windows:** quit Fruvvo, then delete the `%LOCALAPPDATA%\Fruvvo` folder and the two Fruvvo shortcuts (Start menu and Desktop).
- Your bots and your Fruvvo folder are kept; delete them yourself if you want them gone.

## For developers

```
app/            The Electron app (main.js, preload.js, src/, renderer/)
app/examples/   Example bots, practice files, and teams.json (which bots each team gets)
assets/         App icons, drawn in code by tools/make-icons.js
install.sh      Mac installer
install.ps1     Windows installer
```

Run from source (Node.js 22.12 or newer):

```bash
cd app
npm install
npx electron .
```

How a bot runs: Fruvvo starts `claude -p --input-format stream-json --output-format stream-json --verbose --permission-prompt-tool stdio --permission-mode acceptEdits` in your Fruvvo folder, adds `--allowedTools` with the connector tools you allowed for that bot, and writes your message (`/<bot> <your message>` to start, then follow-ups with `--resume <session_id>`) on stdin. Anything that would need a person's yes reaches Fruvvo as a `can_use_tool` control request: connector tools are shown to you as an approval card, and everything else (running programs, the web, files outside the Fruvvo folder) is refused. Claude Code sends these requests even for tools an organization has set to "ask", which allow rules can't skip. Fruvvo shows the `result` message and keeps its `session_id`. New-bot recipes are written by `claude -p` with no tools at all.

How Connections finds your connectors: Fruvvo starts `claude -p --input-format stream-json --output-format stream-json --verbose` and, without sending Claude a message (so no usage), sends an `initialize` control request (which says which account Claude Code is signed in to) and then an `mcp_status` request every 0.8 seconds. Claude Code fetches claude.ai connectors over the network after it starts and connects to each one after that, so Fruvvo keeps asking until the claude.ai connectors have arrived and none is still connecting (up to about 20 seconds). An older Claude Code that doesn't answer control requests is read from its first `system`/`init` message instead, and stopped before it asks Claude anything. Allowed tools are stored per bot in `connections.json` in Fruvvo's app data folder.

The installers download Electron 45.6.1 from Electron's GitHub releases and the app from this repository. On a Mac the installer renames Electron.app to Fruvvo.app, hides its Dock icon and re-signs it on that Mac only.

Inter font files in `app/renderer/fonts` are under the SIL Open Font License (see the license file there).
