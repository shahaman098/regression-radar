# Triage Desk (Codegeist 2026)

A Forge app for Jira that triages every new issue using the context already in your project.

## What it does

- **Issue panel:** opens on any Jira issue and shows a suggested priority, type and area, likely duplicates from the same project, and a suggested owner (the person who handled the most similar issues). Every suggestion comes with the words that triggered it, so the team can see why.
- **One click to apply:** adds `triage-<type>` and `area-<area>` labels and posts a plain-English triage comment.
- **Automatic on create:** a product trigger (`avi:jira:created:issue`) runs the same triage the moment an issue is filed, so nobody has to open it first.

## How it works

| File | Role |
|---|---|
| `manifest.yml` | `jira:issuePanel` (UI Kit), `trigger` on issue created, scopes `read:jira-work` and `write:jira-work` |
| `src/triage.js` | Pure, explainable classifier, duplicate ranking (keyword overlap) and owner suggestion; no Forge imports |
| `src/jira.js` | Reads the issue, searches the project with JQL, writes labels and an ADF comment via `api.asApp().requestJira` |
| `src/index.js` | Resolver for the panel and the trigger handler |
| `src/frontend/index.jsx` | UI Kit panel |

All data stays inside Atlassian: the app makes no calls outside Jira.

## Run it

```bash
npm install
npm test            # 9 unit tests for the triage logic
forge register      # first time only, sets app.id
forge deploy
forge install       # pick Jira and your site
```

## Author

Aman Kumar Sah (`shahaman098`), Brunel University London. MIT licence.
