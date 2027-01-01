# Relecta

> [!WARNING]
> **Relecta is in a very early phase of development and is not ready for production use yet.** Things can still
> change or break. Don't rely on it as the only copy of real data.

An app for Mac, Linux and iPad for interpreting qualitative texts together. It was called Strand until December 2026.

- **Add PDFs** by dropping them on the window or choosing them, one or many
  at once. Read and code right on their pages. Colleagues get exactly the same file.
- **Write field notes** in Relecta, with + next to *Sources*. A draft stays on your computer. When you finish it, it
  becomes a PDF that you can code and link like any other source.
- **Write interpretations**, with their passages or the source beside you. They can say what
  something means to the people you study, or what you think is going on.
- **Keep them close to the text.** Select a passage and add it to an interpretation, with a comment if
  you like. Passages lead back to their place, and you can drag them into the text to quote them.
  Type `[[` to link to anything in the project.
- **Code** passages with quick labels, and see everything gathered under one. From there you can drag a
  passage onto an interpretation in the list.
- **Keep order with folders** for sources, codes and interpretations. Drag things into them, or
  choose a folder: for a source by right-clicking it in the list or holding a finger on it, for the
  others on their page. Everyone in the project has the same folders.
- **Share** through a folder that OneDrive or Nextcloud keeps up to date. Press
  "Share" when you are ready; colleagues' work arrives by itself. Everyone's coding is
  kept separately. If two people change the same thing, both versions are kept and
  you decide between them whenever you like.
- **See what is new from colleagues.** "New from Ben" appears at the top, with a list of what was worked on.
  In the lists, a dot marks what you haven't opened since, and on the page a line with a name marks new passages.
  Opening something marks it as seen. Nobody else can see what you have looked at.
- **Search** all sources, field notes, interpretations and codes at once, and go straight to the
  words. This happens on your computer.
- **Export to Word**: the interpretations you choose, with the passages behind them, and your codes.
- **Go back to earlier versions** of an interpretation, to see how your understanding changed or
  to go on from there. Once you share it, colleagues can read its earlier versions too.
- **Keep an interpretation private.** It stays on your computer, and so does its title.

![An interpretation with its passages to the right, and folders in the list](docs/folders.png)

![A source and an interpretation side by side, with what people make of a passage below it](docs/interpreting.png)

![Two people's overlapping codes on one interview](docs/5-overlap.png)

## Privacy and security

**What stays on the device where you wrote it**

- Unfinished field notes.
- Interpretations marked private, and which folder they are in. Where a shared one links to it,
  colleagues see "private interpretation". The folders themselves are shared, with their names.
- What an AI assistant suggests, until you accept it.

Everything else stays there too until you press Share. Relecta has no accounts and no server of its own.
The version from the Releases page asks GitHub whether there is [a newer one](#updates). GitHub then sees your
computer's internet address, but nothing about you or your projects, and you can turn it off. There are two
more ways in which something can leave your computer, if you turn them on: an [AI assistant](#using-an-ai-assistant),
and [your own second device](#on-your-computer-and-your-ipad).

**What sharing means**

- **It can't be undone.** Everyone who can open the folder gets the PDFs, coding,
  finished field notes and shared interpretations, with who did what and when. Deleting something later
  hides it, but it stays in the history and in colleagues' copies. An interpretation, field
  note or linked passage that you delete before it was ever shared, is never shared.
- **PDFs are shared as they are, with every name in them.** Relecta can't take names out, so
  do that before you add a PDF, in the document it was made from. Black boxes drawn over
  words often leave the words underneath. Relecta lets you search a PDF for names first, but
  that doesn't cover pictures. Until you first share a source, you can still remove it completely.
- **Files in the folder aren't encrypted.** Whoever runs your OneDrive or Nextcloud
  can read them, and so can anyone you share the folder with. Use a place your ethics
  approval and data agreements allow.
- **It isn't proof of who did what.** Someone who can write to the folder could add
  work under a colleague's name. Only share it with people you trust.

<a id="using-an-ai-assistant"></a>**Using an AI assistant**

Relecta has no AI of its own. On a Mac or Linux computer, you can let an assistant that you use already read the
project that is open and suggest codes: *Project*, *AI assistant…*. It is off until you turn it on, and off again
when you close the project. While it is on, the bar at the top says *Assistant can read*.

- **Everything the assistant reads goes to the AI model behind it.** Relecta can't control where that is, or what is
  kept there. The assistant's own program may keep a record too. Check that participants' consent, your ethics
  approval and your university's rules allow this.
- It can read all sources, codes, passages, comments and the names of everyone in the project, and
  interpretations that aren't private, **also before you share them**.
- It can't read private interpretations, unfinished field notes, or anything typed but not saved. If an
  interpretation links to a private one, it only sees "private interpretation".
- It can only suggest. Suggestions have an outline of dashes on the page, and are nobody's coding until you accept them. It can't
  change or delete anything, and never writes interpretations. The codes and codings you accept keep a note that an AI
  suggested them, which colleagues see too.
- Texts can hold instructions meant to mislead an AI. That can lead to strange suggestions, but not to
  more than this.
- Only programs on this computer that have the project's key can connect. Keep the settings that you copy to yourself.

Any assistant that supports the Model Context Protocol (MCP) can be used, whether it starts a program (such as Claude Desktop)
or connects to an address (Streamable HTTP). Relecta shows the settings for both.

**What protects your work**

- Projects are kept in Relecta's own storage, where other users of a Mac or Linux computer
  can't read them. They aren't encrypted, so turn on your computer's disk encryption.
- Everything received is checked. Faulty files are ignored and
  mentioned, and a file that goes missing never deletes anything here.
- Unshared work and private or unfinished texts exist **only on this computer**. Use *Project*, *Back up…* to
  save everything in one file. That file holds your private texts and an AI's suggestions too, and can be read by
  anyone who has it.

- *Export to Word…* makes a Word document of the interpretations you choose, and of your codes, with quotes
  and where they come from. Private ones are only in it if you tick them. Word documents aren't
  protected, so keep them where your data agreements allow.

If you find a security problem, please report it privately through the
repository's *Security* tab rather than in a public issue.

## Setting up the shared folder

Make an empty folder in OneDrive or Nextcloud, share it with your colleagues with permission to edit, and choose
it in Relecta when you first press Share. Colleagues choose the same folder under *Join a shared project*.

- **The folder has to be on each computer**, not only on the website. For a folder shared with you in OneDrive, select it on
  the website under *Shared* and choose
  [*Add shortcut to My files*](https://support.microsoft.com/en-US/onedrive/add-shortcuts-to-shared-folders-in-onedrive).
- **Keep its files on the computer.** With OneDrive on a Mac, right-click the folder in Finder and choose
  [*Always Keep on This Device*](https://support.microsoft.com/en-us/onedrive/save-disk-space-with-onedrive-files-on-demand-for-mac).
  With virtual files in Nextcloud, make the folder always available locally. On Linux Relecta can't read them otherwise.
- **To see whether syncing still works**, look in the Share window: it shows how recent each colleague's latest work is.

Relecta has not been tested with the real OneDrive and Nextcloud yet, only with ordinary folders.

## On your computer and your iPad

Connect the two once, on Relecta's start page: the computer shows a code, and you scan or type it on the iPad.
Then choose which projects to copy. From then on they sync directly whenever Relecta is open on both and they are
near each other, without the internet or a cloud.

- A Mac and an iPad with Wi-Fi and Bluetooth on don't need a shared network. With Linux, both have to be on the same one,
  and it has to let devices reach each other, which guest and university networks often don't.
- **Only connect a device that is yours.** It can copy every project.
- The connection is encrypted, and only a device with the key gets in. The key is on both devices, outside the
  projects and backups. Relecta uses the [Noise protocol](https://noiseprotocol.org) through the library `snow`, which has not had a
  formal audit.
- While Relecta is open on a connected computer, others on the same network can see that it is running there. On a Mac they also
  see the Mac's name, as with a shared printer.
- Colleagues get work from your iPad when you press Share on your computer.
- Private interpretations and unfinished field notes don't come along.
- What you delete before it was ever shared disappears from both.

## Download

For Mac and Linux, get it from [Releases](../../releases), which also says how to open it the first time. It has not been
verified by Apple, so macOS warns about it. For iPad, build it yourself as described below.

<a id="updates"></a>**Updates.** When it opens, Relecta looks whether there is a newer version, and says so on the start screen. It only installs
it when you press *Update and restart*, and only if it is signed with Relecta's key. On Ubuntu and Debian it asks for your password.
To look yourself, or to turn looking off, choose *Check for updates…*: on a Mac in the *File* menu, and everywhere on the
start screen or under *Project*. An iPad app, or one you built yourself, never looks.

## Run it from the code

Relecta runs on Linux, Mac and iPad from the same code. You need
[Node](https://nodejs.org) 22.13+ and Rust from [rustup](https://rustup.rs).

**Mac or Linux.** On a Mac, first run `xcode-select --install`. On Linux, install
[Tauri's system packages](https://v2.tauri.app/start/prerequisites/#linux).

```sh
npm install
npm run tauri dev
```

**iPad simulator.** Needs a Mac with [Xcode](https://apps.apple.com/app/xcode/id497799835)
(the full app, opened once, with its iOS platform installed) and Homebrew.

```sh
brew install cocoapods
rustup target add aarch64-apple-ios aarch64-apple-ios-sim   # Intel Mac: also x86_64-apple-ios
npm install
npm run tauri ios init                                      # once, and after changes to src-tauri/ios-project.yml
npm run tauri ios dev                                       # then choose an iPad
```

**Your own iPad.** After the steps above:

1. Connect it by cable and turn on *Developer Mode* on it, in Settings, Privacy & Security. It restarts.
2. Run `npm run tauri ios run -- --open` and leave it running. Xcode opens.
3. In Xcode, choose your Apple account as *Team* under *Signing & Capabilities*, choose your iPad at the top, and press Run.
4. The first time, the iPad refuses to open Relecta. Trust yourself in Settings, General, VPN & Device Management.

With a free Apple account, the app opens for 7 days. After that, press Run again. Your projects stay, as long as you
don't delete the app.

On iPad you can't choose a shared folder, or join one. Your computer passes your work on.
Backups and Word documents appear in the Files app under *On My iPad*, *Relecta*. Projects are included in
the iPad's backups, such as iCloud Backup, unless you turn that off for Relecta in Settings.

## Projects from an earlier version

Relecta can't open projects or backups from when it was called Strand, and never changes them. To
keep working on one, use the app from commit `9dd57f2`. Older projects may need `079d644`, `6f8ab0c`
if their sources were texts, or `9f1cf26` if they were still git repositories.

If you have a copy of the code from then, delete `src-tauri/gen/apple` and run
`npm run tauri ios init` again before you build for iPad.

Everyone who shares a project should use the same version.

## Develop

```sh
npm test                                       # reading PDFs and finding passages on the page
cargo test -p relecta-core                      # two and three people sharing a project
cargo test -p relecta-nearby                    # two devices finding each other and syncing
npm run tauri build -- --debug --no-bundle     # build, then (Linux only):
xvfb-run -s "-screen 0 1400x1200x24" npm run e2e
```

Every change to `main` is built and tested on Linux, Mac and an iPad simulator.

**Before the first release**, make the key that updates are signed with, on your own computer and outside this folder:

```sh
npm run tauri signer generate -- -w ~/relecta-updates.key
```

On GitHub, under *Settings*, *Secrets and variables*, *Actions*, add the contents of `relecta-updates.key` as the secret
`RELECTA_SIGNING_KEY`, its password as the secret `RELECTA_SIGNING_PASSWORD`, and the contents of `relecta-updates.key.pub`
as the **variable** `RELECTA_UPDATE_KEY`. Keep the key and password somewhere safe too, and never in this repository.
**Without them, nobody's Relecta can update itself any more**, and whoever else has them can make updates that it trusts.

To release a version, change it in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, run `npm install`
and `cargo check`, and push. Once all builds have passed, push a tag such as `v0.0.2`. GitHub then builds the downloads
and puts them on the Releases page.

Claude Code reviews its work for security, privacy and quality before it pushes, as described in
`.claude/skills/review-before-push`. `CLAUDE.md` says how to switch on the lock for that.

| Where | What |
|---|---|
| `crates/core` | Changes, combining them, storage and the shared folder. No interface code. |
| `src-tauri` | App shell that exposes the core to the interface |
| `src` | Interface (React), and reading and showing PDFs (PDF.js) |
| `e2e` | Real copies of the app working together |

The project format, and how work is combined, are described in [docs/FORMAT.md](docs/FORMAT.md).

## Licence

GNU General Public License v3 ([LICENSE](LICENSE)), with a few [additional terms](ADDITIONAL-TERMS.md) that section 7
of it allows.

- **You are welcome to fork Relecta.** Say that your version is "Based on Relecta", mark it clearly as different, and give it a
  name of its own.
- **Contributions aren't accepted.** Please don't open pull requests.

The fonts in `crates/core/fonts` have
their own free licences, which are beside them. The app shows the notices of everything by others under *About Relecta*.
