# Regression Radar

**Stop fixing the same bug twice.** Paste a new bug report, see the earlier fix, and check whether your version should already have it.

**[Try it](https://shahaman098.github.io/regression-radar/)**: no login, no key, no install.

In February 2026 someone reported a deadlock in a Hadoop YARN test, [YARN-11935](https://issues.apache.org/jira/browse/YARN-11935). The same test had been fixed for the same symptom in 2016, as [YARN-5920](https://issues.apache.org/jira/browse/YARN-5920). On Apache's tracker nothing connects the two. Regression Radar puts the 2016 fix at the top of its list.

## Who it is for

People who sort incoming bugs on open-source projects. A large project has thousands of fixed bugs, and the new report rarely uses the old words. When nobody spots the earlier fix, someone investigates the same fault from the beginning. In a [study of Eclipse and Mozilla](https://doi.org/10.1002/smr.2446), 43% and 21% of duplicate reports came in after the original was already resolved.

The reporter waits too. Of the 234 repeats in our GitHub test, half were closed as a repeat within 3.5 hours, but 54 took more than a day and 17 more than a week ([dates](model/wait-results.json)). Those are only the repeats that somebody spotted.

GitHub, Jira and Linear can also suggest duplicates. Regression Radar looks only at bugs that are already fixed, shows the matching sentences and, for the built-in Apache projects, checks whether your version should already have the fix.

## What it does

1. You choose one of six Apache projects (29,719 fixed bugs), or any public GitHub repository.
2. A small language model, running on your own device, compares the meaning of your report with every fixed bug (for GitHub, up to 300 of them). A keyword score is added, because error names and test names matter.
3. You get the closest earlier fix, the pair of sentences that match best, and a plain statement of how often an answer that strong was right in our test.
4. If you give a version, it says whether that version should already contain the fix. YARN-11935 was reported on 3.5.0, which already has the 2016 fix, so that fix may not have held. This works for the Apache projects only, because GitHub does not record which release holds a fix.
5. You can copy a ready-written reply that links the two bugs. The site never posts anything.

With the built-in projects, what you type stays in your browser. With a GitHub repository, its name and up to six words from your title go to GitHub's search, and nothing else you type is sent.

## GitHub Action

Add this to a repository as `.github/workflows/regression-radar.yml` and every new issue is checked by itself:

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

It writes what it found to the job summary, and comments on the issue only when the match is strong. Set `comment: "false"` to keep it silent. The model runs on the GitHub runner, so no key is needed. We ran the check on a real Svelte issue ([#18375](https://github.com/sveltejs/svelte/issues/18375)) without posting, and it named the right fix. It has also run live on this repository, as a small test. We filed four bugs we had really fixed here, then opened [a reworded repeat](https://github.com/shahaman098/regression-radar/issues/9) of one. It put the right fix first of the four but rated it a possible match, not a strong one, so it wrote the job summary and did not comment. We have not yet seen it post a comment live, and it has not run on anyone else's project.

## Does it work?

Two tests, both on projects the model never trained on. In both, a repeat is a bug that the project's own maintainers closed as a duplicate of an earlier fix, and only fixes made before the report count.

**GitHub: 234 repeats from 9 projects** (Rust, Godot, Home Assistant, Pydantic, Deno, TypeScript, Astro, Tauri, pandas). Every ranking gets the same issues to choose from: the ones this site would have fetched on the day of the report.

| Original fix found in the | GitHub's own order | Keywords | Ready-made model + keywords | Our model + keywords |
| --- | --- | --- | --- | --- |
| first place | 23 | 53 | 68 | **84** |
| top 3 | 40 | 79 | 107 | **110** |
| top 10 | 59 | 117 | **148** | 147 |

**Apache: 169 repeats from 8 projects**, searched among every fixed bug of the project.

| Original bug found in the | Keywords | Ready-made model + keywords | Our model + keywords |
| --- | --- | --- | --- |
| first place | 66 | 65 | **69** |
| top 3 | 82 | 89 | **95** |
| top 10 | 104 | 110 | **113** |

What this does and does not show:

- **Ranking by meaning clearly beats keywords on GitHub.** In the top 3 it found 39 repeats that keywords missed and missed 8 that keywords found (sign test, p < 0.0001; 95% interval for the gain: 19 to 44). On Apache the same gain is likely but not proven (26 against 13, p = 0.053).
- **Our own training mostly helps with first place** (84 against 68 on GitHub, p = 0.009). For the top 3 it made no clear difference.
- **"GitHub's own order"** is its answer to the site's automatic query, followed by the newest fixes. A person who searches by hand may choose better words.
- **It still misses about half** (124 of 234 are not in its top 3; GitHub's own order missed 194). On GitHub the original was not among the fetched issues for 41 of 234 repeats, so no ranking could have found it.
- **A "strong match" was the exact bug Apache had linked in 21 of 51 cases**, in a mix of 169 repeats and 507 ordinary bugs. Reading the other 30, some look like the same fault returning with no link between them, such as YARN-11935 above, [NIFI-5796](https://issues.apache.org/jira/browse/NIFI-5796) and [IMPALA-8327](https://issues.apache.org/jira/browse/IMPALA-8327). They still count as wrong. Real projects have fewer repeats than this mix, so expect more false leads in daily use.
- **The GitHub test was run twice.** The first run (72 against 51 for keywords) showed that the site often had not fetched the original at all. We changed how it asks GitHub, using 7 other projects, and measured again. The model and its settings stayed the same.

Every result, right and wrong: [GitHub](model/github-test-results.json), [Apache](model/test-results.json).

## How it works

- **Model:** `all-MiniLM-L6-v2` (Apache 2.0), trained further on 72,194 title and description pairs and 425 real duplicate pairs from 13 Apache projects. Each training batch comes from one project, so the wrong answers it learns to avoid are bugs from the same product. The 8-bit version is 22 MB.
- **Search:** meaning (cosine) plus 0.6 times a keyword score (BM25 divided by the best score that report could get). See [src/search.js](src/search.js). The test runs this same file.
- **GitHub:** the site asks GitHub's search for fixed issues that share a word with the title, adds the newest ones, and lets the model rank them. See `searchPlan` in [src/github.js](src/github.js).
- **Evidence:** both reports are split into sentences and the closest pair is shown, so you can judge the match yourself.
- **Versions:** [src/release.js](src/release.js) compares release branches with plain rules, without AI, and says so when it cannot tell.
- **Site:** static files and [transformers.js](https://github.com/huggingface/transformers.js). There is no server.

## Limits

- Similar reports do not prove the same cause. A person decides.
- It reads the title and the first 300 characters, in English.
- For GitHub it reads up to 300 fixed issues: those that share a word with your title, and the newest ones.

## Run it

```bash
python3 -m http.server 8000   # then open http://localhost:8000
node --test test/             # needs Node 20 or newer, nothing to install
```

To repeat the training and the test, see the first lines of the files in [model/](model): `collect.mjs` downloads the bugs, `train.py` trains, `export.py` makes the browser version, `embed_index.py` indexes, `evaluate.mjs` runs the Apache test. `collect-github.py`, `collect-github-lists.mjs` and `evaluate-github.mjs` do the GitHub test.

## What was built when

Built by one person for ForgeHacks, 22 to 27 December 2026. The first version, that same week, was a Jira app. It needed an account to try and depended on an outside AI service, so this version replaced it with a public website and a model we trained. The version rules come from the first one, which is still in the git history. AI coding tools (Claude Code, and OpenCode with DeepSeek) were used to write the code.

Bug reports come from the public [Apache issue tracker](https://issues.apache.org/jira). This project is not affiliated with the Apache Software Foundation.

MIT licence.
