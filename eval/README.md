# Real-data check on public Apache Jira

`check-apache.mjs` runs the production matcher (default thresholds) on public bugs from issues.apache.org/jira. For each bug it simulates Jira's search: up to 100 bugs resolved as Fixed before the new bug was filed, sharing any of its top six words, plus the project's 100 latest fixes.

Run 22 Dec 2026, from the 3,000 most recently fixed issues per project:

| Set | Bugs | Likely | Possible | None |
|---|---|---|---|---|
| Bugs labelled or titled "regression" (8 projects) | 355 | 9 | 32 | 314 |
| Ordinary recent bugs (4 projects, controls) | 120 | 16 | 54 | 50 |

What it shows, honestly:
- Most "regression" bugs get no verdict, often because the change that broke them is a feature, not an earlier bug fix, or the earlier fix is older than the 3,000-issue window.
- When it says "likely", the match is usually a real repeat. Examples: CASSANDRA-21559 "Regression in PasswordObfuscator for dollar-quoted passwords" matched CASSANDRA-21113 "PasswordObfuscator fails to obfuscate certain passwords"; SOLR-17057 matched SOLR-16916 (JSON Query defType); CASSANDRA-21826 matched CASSANDRA-20396 (the same failing test, again).
- Some "likely" calls on controls share a feature area rather than a bug (for example two FLINK Blue/Green deploy issues). That is why the evidence words are always shown.
- Thresholds were set by hand on this data, so these numbers are not an independent accuracy figure.

To reproduce, download `reg_<P>.json`, `ctl_<P>.json` and `pool_<P>_<start>.json` with the JQL in the script comments from the Apache Jira REST API (`/rest/api/2/search`), then run `node check-apache.mjs`.
