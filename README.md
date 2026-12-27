<div align="center">

# Regression Radar

**Catch the bug you already fixed, before you fix it twice.**

A Forge app for Jira, with a Rovo agent. Built for ForgeHacks December 2026.

[How it works](#how-it-works) · [Does it work?](#does-it-work) · [What you see](#what-you-see-in-jira) · [Run it](#run-it) · [Limits](#limits)

</div>

## The problem

A bug comes back. The person triaging it was not here last time, so nobody knows it was fixed before, by whom, or in which release. The answer is already in Jira, in a closed ticket nobody opens.

One real case: an open source database shipped fixes for passwords leaking into its audit log in 2021, in 2022 and again in August 2026. Then the latest fix broke it for one kind of password. The full history is in [demo/README.md](demo/README.md).

## How it works

```mermaid
flowchart LR
  A[New bug in Jira] --> B[Code finds up to 60<br>fixed bugs to compare]
  B --> C[AI reads the reports<br>and may name one]
  C --> D{Code checks:<br>was it shown that bug?<br>are both quotes real?}
  D -- no --> E[Post nothing]
  D -- yes --> F{Code compares versions}
  F -- has the fix --> G[The fix may not have held]
  F -- older --> H[Upgrading may be enough]
  G --> I[Comment with both quotes,<br>link, mention the assignee]
  H --> I
```

**AI reads. Code decides.** The model does the one thing words cannot: tell that "kicked back to the sign in page" and "session token expired" are the same fault. Its answer is treated as a claim to check:

- It must copy a quote from each report. Code checks that both quotes are really there.
- It can only name a bug it was shown. An invented issue key is refused.
- Versions, dates and people come from Jira, read by code. If the model's one-line reason contains a number or a link, the reason is dropped. Any other reason is shown as the AI's own words, unchecked.
- If it is unsure, wrong about a quote, or unavailable, nothing is posted automatically. The panel can still show a word match, and a person can choose to post that one.

A match alone does not prove that a fix failed, so code then compares the bug's version with the release that carried the fix:

| The bug was reported on | The app says | Label |
|---|---|---|
| a version that already contains the fix | the fix may not have held | `regression-suspect` |
| a version older than the fix | upgrading may be all that is needed | `already-fixed` |
| no version, or one that cannot be compared | check whether this release has the fix | `regression-suspect` |

## Does it work?

We tested it on 128 public Apache bugs from eight projects the matcher was never tuned on. 64 are real repeats: Apache closed each one as a duplicate of a bug that was already fixed when it was filed. 64 are ordinary bugs.

| | Words only | With the AI check |
|---|---|---|
| Times it spoke up | 26 | 31 |
| Named the right earlier fix | 13 (50%) | **24 (77%)** |
| Named the wrong fix on a real repeat | 3 | 4 |
| False alarms on the 64 ordinary bugs | 10 | **3** |
| Repeats caught, of 64 | 13 | **24** |

**Expect more wrong comments in daily use.** Half of these test bugs were repeats. In a project where 1 new bug in 20 is one, the same rates mean about 28% of comments would be right (about 6% with words only). That is why the comment says "looks like", quotes both reports and leaves the decision to a person.

It also misses most repeats: 24 of 64 caught. For 19 of them, Jira's search never returned the earlier bug. This run used DeepSeek V4.1 Flash, because the Claude model the app uses inside Jira can only be called from a deployed app. Method, limits and every answer: [eval/README.md](eval/README.md).

## What you see in Jira

- **On its own:** each new bug is checked when it is created. A checked match gets one comment with both quotes, labels, a link to the earlier fix and a mention of the person the earlier bug was assigned to.
- **On the issue:** a panel with the verdict, the two quotes, the version check and the history. If words overlap but the AI disagrees, it says so and leaves the choice to you.
- **On the project:** open bugs that may be back after a fix, and groups of similar bugs among the last 300 closed issues.
- **In Rovo:** ask "Is this bug a regression?" or "Who fixed this last time?" The agent can suggest a match of its own, but it has to pass the same quote check before anything is posted.

## Run it

You need Node.js, the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) and a Jira site you can install apps on.

```bash
npm install
npm test          # 48 tests, including the whole flow against a fake Jira
forge register    # gives your copy its own app id
forge deploy
forge install     # choose Jira and your site
```

The AI check uses Claude Haiku 5.5 through Forge LLMs, which Atlassian bills to the app's developer. By our estimate one check costs about one US cent or less. A verdict is saved on the issue, so opening the page again does not call the model.

**Try the checks without Jira:** run `python3 -m http.server` in this folder and open `/try/`. Pick a real bug, then tamper with the AI's answer and watch the code refuse it.

**Try it on an empty project:** open the project's **Regression Radar** tab and choose **Load 3 sample bugs to try it**. Then create a Bug titled `Checkout total ignores the discount code again after the cart update`. The comment should appear within about 15 seconds.

## Privacy and permissions

- All logic runs in Forge functions against the Jira REST API. The AI is Claude, hosted by Atlassian through Forge LLMs. The app calls no other server.
- Anything a person asks for, in the panel or in Rovo, runs with that person's own Jira permissions. Only the automatic check on a new bug, and reading and saving its verdict, run as the app.
- A bug behind a Jira security level is never sent to the AI, and is never offered as an earlier fix.
- Bug reports are treated as untrusted text: the model is told to ignore instructions in them, and its answer still has to pass the checks.

## Limits

- It misses more repeats than it finds. A vague report, or an earlier bug that Jira's search does not return, gets no match.
- The quote check proves the words are real. It cannot prove that two reports share a cause, so the comment shows both quotes and a person judges.
- Nobody outside the project has used it on a live team yet.

## What is in this repository

| Path | What it holds |
|---|---|
| `src/compare.js` | what the AI is asked, and the checks on its answer |
| `src/radar.js` | word matching, release check and the comment text |
| `src/jira.js` | reads and writes to Jira |
| `src/rovo.js` | the agent's three actions |
| `src/frontend/` | the issue panel and project page |
| `test/` | unit tests, and the app run against a fake Jira |
| `try/` | the page for trying the checks without Jira |
| `demo/`, `eval/` | the demo data and the check on real bugs |

## Built during the hackathon

The app was written on 22 December 2026, after building opened on 20 December. The automatic AI check, its safeguards, the test on 128 bugs and the try-it page were added on 27 December. The first commits are called Triage Desk, an earlier version of the same idea from the same day. It was first planned for Atlassian's Codegeist 2026 and was not submitted there. AI coding tools helped write the code and text.

## License

MIT, see [LICENSE](LICENSE).
