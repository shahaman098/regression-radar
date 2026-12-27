# Does it find real repeats?

## Held-out test, 27 December 2026

**The bugs.** 128 public bugs from issues.apache.org/jira, from eight projects the matcher was never tuned on: Ignite, Camel, NiFi, Impala, HDFS, Calcite, Groovy and YARN.

- 64 repeats: the newest bugs in each project that Apache closed as a duplicate of a bug **already fixed when the new one was filed**. Apache's own link is the answer key. Bugs whose text names the earlier issue were left out.
- 64 ordinary bugs: the newest fixed bugs with no duplicate link.

**The run.** Each bug went through the app's own two searches on Apache's Jira, limited to fixes made before it was filed, then through the app's own code in `src/`. Nothing was tuned on these bugs, and this is the first and only run.

| | Words only | With the AI check |
|---|---|---|
| Spoke up | 26 | 31 |
| Right earlier fix | 13 | 24 |
| Wrong fix on a real repeat | 3 | 4 |
| Spoke up on an ordinary bug | 10 | 3 |

**Read it with these limits:**
- The model was DeepSeek V4.1 Flash. The app uses Claude Haiku 5.5, which can only be called from a deployed Forge app, so the shipped model may do better or worse.
- For 19 of the 64 repeats the search never returned the earlier bug, and for 2 more it fell outside the 60 bugs shown to the AI. The model never saw those.
- "Wrong" means it differs from Apache's link. Some look related when read: NIFI-15384 was matched to NIFI-15348, which describes the same missing class.
- Half the set is repeats, far more than in a real project. If 1 bug in 20 were a repeat, the same rates would make about 28% of comments right (24/64 x 0.05, against 4/64 x 0.05 plus 3/64 x 0.95), and about 6% with words only.
- 128 bugs is a small sample, and an ordinary bug may be a repeat that nobody linked.

Every answer is in [heldout-results.json](heldout-results.json). To repeat it: `node eval/collect-heldout.mjs > heldout.json`, then `node eval/run-heldout.mjs heldout.json out.json` (needs the OpenCode CLI). Apache's Jira changes, so a new collection will differ.

## Earlier check of the word match alone, 22 December 2026

`check-apache.mjs` runs the production matcher (default thresholds) on public bugs from issues.apache.org/jira. For each bug it simulates Jira's search: up to 100 bugs resolved as Fixed before the new bug was filed, sharing any of its top six words, plus the project's 100 latest fixes.

From the 3,000 most recently fixed issues per project:

| Set | Bugs | Likely | Possible | None |
|---|---|---|---|---|
| Bugs labelled or titled "regression" (8 projects) | 355 | 9 | 32 | 314 |
| Ordinary recent bugs (4 projects, controls) | 120 | 16 | 54 | 50 |

What it shows:
- Most "regression" bugs get no verdict, often because the change that broke them is a feature, not an earlier bug fix, or the earlier fix is older than the 3,000-issue window.
- Some "likely" matches are real repeats. Examples: CASSANDRA-21559 "Regression in PasswordObfuscator for dollar-quoted passwords" matched CASSANDRA-21113 "PasswordObfuscator fails to obfuscate certain passwords"; SOLR-17057 matched SOLR-16916 (JSON Query defType); CASSANDRA-21826 matched CASSANDRA-20396 (the same failing test, again).
- Some "likely" calls on controls share a feature area rather than a bug (for example two FLINK Blue/Green deploy issues). That is why the evidence words are always shown.
- It spoke up on 16 of 120 ordinary bugs. That is why the app now needs a checked AI match before it posts.
- Thresholds were set by hand on this data, so these numbers are not an independent accuracy figure.

To reproduce, download `reg_<P>.json`, `ctl_<P>.json` and `pool_<P>_<start>.json` with the JQL in the script comments from the Apache Jira REST API (`/rest/api/2/search`), then run `node check-apache.mjs`.
