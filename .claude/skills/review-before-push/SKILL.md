---
name: review-before-push
description: Review Relecta's unpushed commits for security, privacy and code quality. Use before every git push of Relecta, and when asked for a review.
---
# Review before push

Commit first: only commits are reviewed. Then `git fetch origin main` and read all of
`git diff origin/main...HEAD` and `git log origin/main..HEAD`, plus the code around it.
Read as a sceptical colleague who didn't write it. Prove a suspected problem, with a
test where possible, before calling it one.

## Security
- Everything from the shared folder, backups and imported files is untrusted: sizes,
  paths, links, malformed or hostile contents. Checks can't be skipped or reordered.
- Text from others is never run or shown as HTML. The content policy isn't loosened.
- `src-tauri/capabilities` and the app's commands allow no more than needed.
- New dependencies are needed and maintained. Run `npm audit`, and check changed
  Rust packages for known problems.
- No passwords, tokens or keys, also not in earlier unpushed commits.

## Privacy
- No personal details of the user in code, pictures, test data, commit messages or
  commit authors (a computer's name counts too). Compare with the account's name and email and the home folder's
  path, but don't write those into any file.
- Private interpretations, their titles, unfinished field notes and unshared work never
  reach the shared folder, not through links, notes, history, errors or temporary files.
- Relecta contacts no servers, except GitHub to look for and fetch a new version, which
  can be turned off and says nothing about the user. Nothing sensitive goes into logs.
- What the interface and README promise about privacy is still true.

## Quality
- Bugs, lost work, races, and different results on different computers.
- A changed format rule needs a new format number. The fixed examples
  (`crates/core/tests/golden`) must not change without one.
- Needless complexity, repetition, leftovers. Tests for what changed.
- Linux, Mac and iPad. README and `docs/FORMAT.md` still match.

## Tests
Run all of them, independent ones at the same time: `npm test`, `npx tsc --noEmit`,
`cargo test -p relecta-core -- --include-ignored`, `cargo test -p relecta-nearby`,
`cargo clippy -p relecta-core -p relecta-nearby -p relecta --all-targets`, the debug build, and on Linux
the end-to-end test (see README).

## Finish
1. Fix clear problems, commit, and review those fixes too. Ask the user about real
   choices, and about any privacy risk that can't be ruled out. Don't push meanwhile.
2. When nothing is open, record the reviewed commit:
   `git rev-parse HEAD >> "$(git rev-parse --git-path relecta-reviewed)"`
3. Push. There is no need to ask the user first.
4. Tell the user in a few plain lines what was checked, found, fixed and not tested.
