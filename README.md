# Regression Radar

**Catch the bug you already fixed, before you fix it twice.**

Regression Radar is a Forge app for Jira. When a new bug is filed, it checks the project's resolved issues for an earlier fix of the same problem. It tells the team:

- whether the new bug is a likely regression, and of which issue
- when that fix shipped and in which release
- who fixed it last time (they are @mentioned, so they get the context)
- how often this area has broken before

Every verdict shows its evidence: the shared words and components. No data leaves Atlassian: all logic runs in Forge functions against the Jira REST API.

## Surfaces
- **Issue-created trigger** (`avi:jira:created:issue`): checks every new issue. If there is a match, it adds `regression-radar` and `regression-suspect` labels, posts an evidence comment that mentions the original fixer, and links the two issues.
- **Issue panel** (UI Kit): the verdict, the earlier fix, the recurrence history, and a button to link and notify.
- **Rovo agent** with three actions: `check-regression` (GET), `regression-history` (GET) and `report-regression` (UPDATE, only when asked). Try "Is this bug a regression?" or "Who fixed this last time?".

## Run it
```bash
npm install
npm test          # 10 unit tests on the matching logic
forge register    # replaces the placeholder app id
forge deploy
forge install     # choose Jira and your site
```

## Limits
- Matching is keyword and component based, not semantic, so a reworded bug can be missed. The evidence is always shown so a person can judge.
- Writes (labels, comment, link) run as the app.
