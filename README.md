# Regression Radar

**Catch the bug you already fixed, before you fix it twice.**

Regression Radar is a Forge app for Jira. When a new bug is filed, it checks the project's resolved issues for an earlier fix of the same problem. It tells the team:

- whether the new bug is a likely regression, and of which issue
- when that fix shipped and in which release
- who fixed it last time (they are @mentioned, so they get the context)
- how often this area has broken before

Every verdict shows its evidence: the shared words and components. No data leaves Atlassian: all logic runs in Forge functions against the Jira REST API.

## Surfaces
- **Issue-created trigger** (`avi:jira:created:issue`): checks every new bug. If there is a likely match, it adds labels, posts an evidence comment that mentions the original fixer, and links the two issues. It posts once per issue and stays silent when it finds no likely match.
- **Issue panel** (UI Kit): the verdict, the release check, the earlier fix, the recurrence history, and a button to link and notify.
- **Project page** (UI Kit): open bugs where an earlier fix has come back, and the groups of related bugs this project has fixed more than once.
- **Rovo agent** with three actions: `check-regression` (GET), `compare-earlier-fixes` (GET, so Rovo can compare reports by meaning) and `report-regression` (UPDATE, only when asked). Try "Is this bug a regression?" or "Who fixed this last time?".

## Release check
A match alone does not prove a regression, so the app compares the bug's affected version with the release that carried the earlier fix:
- the affected version already contains the fix: the fix did not hold (`regression-suspect`)
- the affected version is older than the fix: probably already fixed, upgrade (`already-fixed`)
- no affected version recorded: it says so and makes no claim

## Run it
```bash
npm install
npm test          # 23 unit tests on the matching and release logic
forge register    # gives your copy its own app id
forge deploy
forge install     # choose Jira and your site
```

## Limits
- The panel and trigger match on keywords and components, so a reworded bug can be missed. The Rovo agent can compare by meaning, over at most 40 fixed bugs that share a word with the report. The evidence is always shown so a person can judge.
- Automatic writes (labels, comment, link) run as the app. Writes a person asks for from the panel or Rovo run as that person.

## Hackathon
Built on 22 December 2026 and entered in ForgeHacks December 2026. The first commits are called Triage Desk, an earlier version of the same idea. It was first planned for Atlassian's Codegeist 2026 and was not submitted there.

## License
MIT, see [LICENSE](LICENSE).
