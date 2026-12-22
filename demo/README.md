# Demo data: Apache Cassandra's real history

Cassandra has had to fix passwords leaking into its audit log several times:

| Apache issue | Fix shipped | Summary |
|---|---|---|
| CASSANDRA-16669 | 4.0.0, 26 Jul 2021 | Password obfuscation for DCL audit log statements |
| CASSANDRA-16801 | 4.0.2, 7 Feb 2022 | PasswordObfuscator should not assume PASSWORD is the last item in the WITH clause |
| CASSANDRA-21113 | 4.0.21, 7 Aug 2026 | PasswordObfuscator fails to obfuscate certain passwords |
| CASSANDRA-21559 | (regression) | Regression in PasswordObfuscator for dollar-quoted passwords |

CASSANDRA-21559's own description says it is a regression of CASSANDRA-21113.

`seed-cassandra.json` holds the first three plus 30 unrelated fixed Cassandra bugs (random sample, fixed 2021 to 2026) as noise, with their real fix versions and release dates. In the demo, CASSANDRA-21559's title is filed live as a new bug, without its "In CASSANDRA-21113" sentence, and Regression Radar finds the history on its own.

Seeded issues are created and closed on the demo day, so their Jira resolution date is the seeding date. Radar uses the fix version's release date as the ship date. All seed issues are assigned to the one demo account; on a real team, "fixed by" names the engineer who fixed it.
