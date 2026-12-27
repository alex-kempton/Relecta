# Working on Relecta

- **Once in each copy**, switch on the lock that refuses to push commits that weren't
  reviewed: `git config core.hooksPath .githooks`
- Before every push, follow `.claude/skills/review-before-push/SKILL.md`. Never bypass the
  lock (`--no-verify`, editing the hook, or recording a review that didn't happen).
- Work directly on `main`, in small commits. Push only when all tests pass and the
  user has asked for the work to be pushed. A question isn't a request to change things.
- Everything has to work on Linux, Mac and iPad. Say plainly what wasn't tested.
- Explain in plain language.
- This repository is public. Never put the user's personal details in it. Before the first
  commit in a copy, check that `git config user.name` and `user.email` don't give any away.
