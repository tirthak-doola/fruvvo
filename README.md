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

The first time Fruvvo opens, it adds five example bots (Tally, Sorty, Memo, Nudge, Lingo) and two files of made-up practice data. It never replaces a bot you already have.

## What a bot can do

A bot can read files and create or edit files in your Fruvvo folder. Anything else that would normally need your approval, such as editing files elsewhere, running programs or using the web, is refused, because nobody is there to click Yes. Use made-up data while you learn, and never give a bot passport numbers, SSNs, ITINs or bank details.

## Update or remove

- **Update:** paste the install line again. Your bots and files stay.
- **Remove on Mac:** quit Fruvvo (right-click the face, Quit Fruvvo), then drag `Fruvvo` from the Applications folder in your home folder to the Trash.
- **Remove on Windows:** quit Fruvvo, then delete the `%LOCALAPPDATA%\Fruvvo` folder and the two Fruvvo shortcuts (Start menu and Desktop).
- Your bots and your Fruvvo folder are kept; delete them yourself if you want them gone.

## For developers

```
app/            The Electron app (main.js, preload.js, src/, renderer/)
app/examples/   Example bots and practice files copied in on first start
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

How a bot runs: Fruvvo starts `claude -p "/<bot> <your message>" --output-format json --permission-mode acceptEdits` in your Fruvvo folder, shows the `result`, and keeps the `session_id` so follow-ups use `--resume`. New-bot recipes are written by `claude -p` with no tools at all.

The installers download Electron 45.6.1 from Electron's GitHub releases and the app from this repository. On a Mac the installer renames Electron.app to Fruvvo.app, hides its Dock icon and re-signs it on that Mac only.

Inter font files in `app/renderer/fonts` are under the SIL Open Font License (see the license file there).
