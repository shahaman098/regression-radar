<div align="center">

<a href="https://shahaman098.github.io/regression-radar/"><img src="preview.png" alt="Regression Radar. Stop fixing the same bug twice. A 2016 fix and a 2026 report of the same bug, joined by a red line." width="860"></a>

# Regression Radar

**Paste a new bug report. See the earlier fix, and whether your version should already have it.**

### [Try it now](https://shahaman098.github.io/regression-radar/) &nbsp;·&nbsp; [Watch the demo (2:47)](https://youtu.be/lmnufnq3hwA) &nbsp;·&nbsp; [See the test results](#does-it-work)

Free. No login, no key, no install. The AI runs in your browser.

</div>

---

## The problem

In 2016, a Hadoop test that kept freezing was fixed: [YARN-5920](https://issues.apache.org/jira/browse/YARN-5920). In February 2026, someone reported the same test freezing again: [YARN-11935](https://issues.apache.org/jira/browse/YARN-11935). On Apache's tracker, nothing connects the two.

A large project has thousands of fixed bugs, and a new report rarely uses the old words. When nobody spots the earlier fix, someone investigates the same fault from the beginning.

Regression Radar is for the people who sort incoming bugs on open-source projects. It answers one question: **has this project already fixed this?**

## See it work

<a href="https://youtu.be/lmnufnq3hwA"><img src="docs/images/video.jpg" alt="Watch the demo video on YouTube, 2 minutes 47 seconds" width="860"></a>

This is the real answer for that 2026 report. The 2016 fix comes first out of 2,697 fixed bugs:

<img src="docs/images/result.png" alt="A strong match. The 2026 report and the 2016 fix side by side, with the matching words marked. Below, the version check says 3.5.0 already contains the fix, so it may not have held." width="860">

| What you get | Why it helps |
| --- | --- |
| **The closest earlier fix**, next to your report | You see the answer, not a list of search results |
| **The matching words and sentences**, marked | You can judge the match yourself |
| **How often a match this strong was right** in our test | You know how far to trust it |
| **A version check** (built-in Apache projects) | Upgrade, or tell the maintainers the fix may not have held |
| **A reply to copy** that links the two bugs | The site never posts anything |

And when nothing is close, it says so.

## Try it in 30 seconds

1. Open **[the site](https://shahaman098.github.io/regression-radar/)**. The Hadoop example is already there.
2. When **Run it live** appears, click it to run the same search on your own device.
3. Click **Svelte: live from GitHub** to check a real GitHub issue.
4. Click **Check your own bug** and paste a GitHub issue link. The title and description fill themselves in. You can also type a report for any public GitHub repository, or for one of six Apache projects (29,719 fixed bugs).
5. After checking a GitHub issue, click **Copy a link to this check** to share it. [This link](https://shahaman098.github.io/regression-radar/#check=sveltejs/svelte/issues/18375) checks a Svelte issue.

The first live search waits for a 22 MB model to download. Until then, the three Apache examples show a result saved earlier, and the page labels it as saved.

## How it works

<img src="docs/images/how-it-works.svg" alt="Your report goes to a small AI model that compares meaning and a keyword score that catches exact names. Together they find the earlier fix, with evidence and a version check." width="860">

Everything in this diagram runs in your browser. There is no chatbot and no server of ours.

- **The model** is a small open one, `all-MiniLM-L6-v2` (Apache 2.0), trained further on 72,194 title and description pairs and 425 real duplicate bugs from 13 Apache projects. Each training batch comes from one project, so it learns to tell apart bugs from the same product.
- **The search** adds a keyword score to the meaning score, because exact error names and test names matter. The tests below run this same file: [src/search.js](src/search.js).
- **For GitHub**, the site asks GitHub's search for fixed issues that share a word with your title, adds the newest ones, and ranks up to 300 of them.
- **The version check** compares release branches, and says so when it cannot tell: [src/release.js](src/release.js).

**Privacy:** with the built-in projects, what you type stays in your browser. With a GitHub repository, its name and up to six words from your title go to GitHub's search. Nothing else you type is sent.

## Does it work?

<img src="docs/images/results.svg" alt="The original fix was in the top 3 out of 234 real repeats: GitHub's own order 40, keywords 79, Regression Radar 110." width="860">

There are two tests, both on projects the model never trained on. A repeat is a bug that the project's own maintainers closed as a duplicate of an earlier fix. Only fixes made before the report count.

**GitHub: 234 repeats from 9 projects** (Rust, Godot, Home Assistant, Pydantic, Deno, TypeScript, Astro, Tauri, pandas)

| Original fix found in the | GitHub's own order | Keywords | Ready-made model + keywords | Regression Radar |
| --- | --- | --- | --- | --- |
| first place | 23 | 53 | 68 | **84** |
| top 3 | 40 | 79 | 107 | **110** |
| top 10 | 59 | 117 | **148** | 147 |

**Apache: 169 repeats from 8 projects**, searched among every fixed bug of the project

| Original fix found in the | Keywords | Ready-made model + keywords | Regression Radar |
| --- | --- | --- | --- |
| first place | 66 | 65 | **69** |
| top 3 | 82 | 89 | **95** |
| top 10 | 104 | 110 | **113** |

**In short:** searching by meaning clearly beats keywords on GitHub. It still misses about half, so finding nothing does not mean a bug is new.

<details>
<summary><b>What these numbers do and do not show</b></summary>

<br/>

- **Meaning against keywords.** In the GitHub top 3 it found 39 repeats that keywords missed, and missed 8 that keywords found (sign test, p < 0.0001; 95% interval for the gain: 19 to 44). On Apache the same gain is likely but not proven (26 against 13, p = 0.053).
- **Our own training mostly helps with first place** (84 against 68 on GitHub, p = 0.009). For the top 3 it made no clear difference.
- **"GitHub's own order"** is its answer to the site's automatic query, followed by the newest fixes. A person who searches by hand may choose better words. Every ranking gets the same issues to choose from: the ones this site would have fetched on the day of the report.
- **It misses 124 of 234 in the top 3.** GitHub's own order missed 194. For 41 of the 234, the original was not among the fetched issues, so no ranking could have found it.
- **A "strong match" was the exact bug Apache had linked in 21 of 51 cases**, in a mix of 169 repeats and 507 ordinary bugs. Some of the other 30 look like the same fault returning with no link between them, such as YARN-11935, [NIFI-5796](https://issues.apache.org/jira/browse/NIFI-5796) and [IMPALA-8327](https://issues.apache.org/jira/browse/IMPALA-8327). They still count as wrong. Real projects have fewer repeats than this mix, so expect more false leads in daily use.
- **The GitHub test was run twice.** The first run (72 against 51 for keywords) showed that the site often had not fetched the original at all. We changed how it asks GitHub, using 7 other projects, and measured again. The model and its settings stayed the same.

Every result, right and wrong: [GitHub](model/github-test-results.json), [Apache](model/test-results.json).

</details>

<details>
<summary><b>How much time could it save?</b></summary>

<br/>

In a [study of Eclipse and Mozilla](https://doi.org/10.1002/smr.2446), 43% and 21% of duplicate reports came in after the original was already resolved.

The reporter waits too. Of the 234 repeats in our GitHub test, half were closed as a repeat within 3.5 hours, but 54 took more than a day and 17 more than a week ([dates](model/wait-results.json)). Those are only the repeats that somebody spotted.

</details>

**How is this different from the duplicate suggestions in GitHub, Jira and Linear?** Regression Radar looks only at bugs that are already fixed and shows the matching sentences. For the built-in Apache projects, it also checks whether your version should already have the fix.

## Add it to your repository

Save this as `.github/workflows/regression-radar.yml`, and every new issue is checked for an earlier fix:

```yaml
name: Regression Radar
on:
  issues:
    types: [opened]
permissions:
  issues: write
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: shahaman098/regression-radar@main
```

It writes what it found to the job summary, and comments on the issue only when the match is strong. Set `comment: "false"` to keep it silent. The model runs on the GitHub runner, so it needs no key.

<details>
<summary><b>What we have tested so far</b></summary>

<br/>

We ran the check on a real Svelte issue ([#18375](https://github.com/sveltejs/svelte/issues/18375)) without posting, and it named the right fix.

It has also run live on this repository, as a small test. We filed four bugs we had really fixed here, then opened [a reworded repeat](https://github.com/shahaman098/regression-radar/issues/9) of one. It put the right fix first of the four but rated it a possible match, not a strong one, so it wrote the job summary and did not comment.

We then opened a second repeat, worded much closer to the original, and it [posted its comment](https://github.com/shahaman098/regression-radar/issues/10#issuecomment-8123713170) naming the right fix. Both were our own test issues. It has not run on anyone else's project.

</details>

## Limits

- Similar reports do not prove the same cause. A person decides.
- It reads the title and the first 300 characters, in English. Some projects' issue forms start with standard text, and a form it does not know can still cause a false match.
- For GitHub it reads up to 300 fixed issues, and GitHub does not record which release holds a fix, so there is no version check.

## Run it yourself

```bash
git clone https://github.com/shahaman098/regression-radar.git
cd regression-radar
node --test test/             # needs Node 20 or newer, nothing to install
python3 -m http.server 8000   # keeps running; open http://localhost:8000
```

| Folder | What is in it |
| --- | --- |
| [`src/`](src) | The website: search, evidence, version check, GitHub |
| [`web-model/`](web-model) | The 22 MB model the browser runs |
| [`index-data/`](index-data) | The six built-in Apache projects and the examples |
| [`action/`](action) | The GitHub Action |
| [`model/`](model) | Training, evaluation and every test result |
| [`test/`](test) | 93 tests |

<details>
<summary><b>Repeat the training and the tests</b></summary>

<br/>

See the first lines of the files in [model/](model). `collect.mjs` downloads the bugs, `train.py` trains, `export.py` makes the browser version, `embed_index.py` indexes, and `evaluate.mjs` runs the Apache test. `collect-github.py`, `collect-github-lists.mjs` and `evaluate-github.mjs` do the GitHub test.

</details>

## About this project

Built by one person for ForgeHacks, 22 to 27 December 2026. The first version, that same week, was a Jira app. It needed an account to try and depended on an outside AI service, so this version replaced it with a public website and a model we trained. The version rules come from the first one, which is still in the git history. AI coding tools (Claude Code, and OpenCode with DeepSeek) were used to write the code.

Bug reports come from the public [Apache issue tracker](https://issues.apache.org/jira) and GitHub. This project is not affiliated with the Apache Software Foundation or GitHub. The site runs the model with [transformers.js](https://github.com/huggingface/transformers.js).

[MIT licence](LICENSE)
