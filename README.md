<div align="center">

# Regression Radar

**Catch the bug you already fixed, before you fix it twice.**

A Forge app for Jira, with a Rovo agent. Built for ForgeHacks December 2026.

[How it works](#how-it-works) · [What you see](#what-you-see-in-jira) · [How it uses AI](#how-it-uses-ai) · [Run it](#run-it) · [Limits](#limits)

</div>

## The problem

A bug comes back. The person triaging it was not here last time, so nobody knows it was fixed before, by whom, or in which release. The answer is already in Jira, in a closed ticket nobody opens.

One real case: an open source database shipped fixes for passwords leaking into its audit log in 2021, in 2022 and again in August 2026. Then the latest fix broke it for one kind of password. The full history is in [demo/README.md](demo/README.md).

## How it works

![A new bug is compared with past fixes in the same project, then the release is checked. If the fix did not hold, the app comments, labels, links the bugs and mentions who fixed it. On an older version it suggests upgrading. If unsure, it posts nothing. The Rovo agent compares by meaning.](docs/how-it-works.png)

A match alone does not prove that a fix failed, so the app compares the bug's affected version with the release that carried the earlier fix:

| The bug was reported on | The app says | Label |
|---|---|---|
| a version that already contains the fix | the fix did not hold | `regression-suspect` |
| a version older than the fix | upgrading may be all that is needed | `already-fixed` |
| no version given | it makes no claim about the release | `regression-suspect` |

Every verdict shows its evidence: the shared words and components.

## What you see in Jira

- **On its own:** each new bug is checked when it is created. A likely match gets one comment, labels, a link to the earlier fix and a mention of the person who fixed it. With no likely match, it posts nothing.
- **On the issue:** a panel with the verdict, the release check, the evidence and the history, plus a button to link the earlier fix and notify who fixed it.
- **On the project:** a page listing open bugs whose fix may not have held, and the groups of bugs this project has fixed more than once.
- **In Rovo:** ask "Is this bug a regression?" or "Who fixed this last time?"

## How it uses AI

Matching words is fast and easy to explain, but it misses a bug reported in different words. The Rovo agent covers that gap with three actions:

| Action | What it does |
|---|---|
| `check-regression` | returns the verdict, the release check and the evidence |
| `compare-earlier-fixes` | gives the agent the bug and up to 40 fixed bugs, so it can compare what they mean |
| `report-regression` | links the bugs, posts the evidence and mentions the fixer, only when a person asks |

The app accepts only a fix that was in the compared set, so an invented issue key changes nothing.

## Run it

You need Node.js, the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) and a Jira site you can install apps on.

```bash
npm install
npm test          # 23 unit tests on the matching and release logic
forge register    # gives your copy its own app id
forge deploy
forge install     # choose Jira and your site
```

**Try it on an empty project:** open the project's **Regression Radar** tab and choose **Load 3 sample bugs to try it**. Then create a Bug titled `Checkout total ignores the discount code again after the cart update`. The comment should appear within about 15 seconds.

## Checked on real bugs

We ran the matcher over 475 public bugs. Of the 355 labelled or titled "regression", 9 got "likely", 32 "possible" and 314 no match, often because a new feature broke them and not a failed fix. The thresholds were set on the same data, so this is not an accuracy figure. Method and results: [eval/README.md](eval/README.md).

## Privacy and permissions

- All logic runs in Forge functions against the Jira REST API. There are no outside servers and no outside AI service.
- Anything a person asks for, in the panel or in Rovo, runs with that person's own Jira permissions. Only the automatic check on a new bug runs as the app.

## Limits

- The panel and the automatic check match on words and components, so a reworded bug can be missed. The Rovo agent can compare by meaning, over at most 40 fixed bugs that share a word with the report.
- Some confident matches share a feature area and not a fault. That is why the evidence is always shown, so a person can judge.

## What is in this repository

| Path | What it holds |
|---|---|
| `src/radar.js` | matching, release check, verdicts and the comment text |
| `src/jira.js` | reads and writes to Jira |
| `src/rovo.js` | the agent's three actions |
| `src/frontend/` | the issue panel and project page |
| `test/` | unit tests |
| `demo/`, `eval/` | the demo data and the check on real bugs |

## Built during the hackathon

The app was written on 22 December 2026, after building opened on 20 December. The first commits are called Triage Desk, an earlier version of the same idea from the same day. It was first planned for Atlassian's Codegeist 2026 and was not submitted there. AI coding tools helped write the code and text.

## License

MIT, see [LICENSE](LICENSE).
