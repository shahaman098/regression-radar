# How long did real reporters wait before a maintainer closed their report as a duplicate of an earlier fix?
# Reads the 234 repeats of the GitHub test and asks GitHub for their dates and who closed them.
# Usage: python3 model/measure-wait.py   (needs the `gh` command, signed in; only reads public issues)
import json, re, statistics, subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
HERE = Path(__file__).parent
rows = json.loads((HERE / 'github-test-results.json').read_text())['rows']
def ask(part):
    q = ' '.join(f'''i{n}: repository(owner:"{r['project'].split('/')[0]}",name:"{r['project'].split('/')[1]}"){{issue(number:{r['key'][1:]}){{createdAt closedAt comments{{totalCount}}
      timelineItems(last:20,itemTypes:[CLOSED_EVENT]){{nodes{{... on ClosedEvent{{createdAt actor{{__typename login}}}}}}}}}}}}''' for n, r in part)
    out = subprocess.run(['gh', 'api', 'graphql', '-f', f'query={{{q}}}'], capture_output=True, text=True, check=True)
    data = json.loads(out.stdout)['data']
    return [(r, data[f'i{n}']['issue']) for n, r in part]
items = list(enumerate(rows))
with ThreadPoolExecutor(3) as pool:
    got = [x for part in pool.map(ask, [items[i:i + 30] for i in range(0, len(items), 30)]) for x in part]
day = lambda s: datetime.fromisoformat(s.replace('Z', '+00:00'))
out = []
for r, i in got:
    closes = [c for c in i['timelineItems']['nodes'] if c.get('actor')]
    who = closes[-1]['actor'] if closes else {}
    bot = who.get('__typename') == 'Bot' or bool(re.search(r'bot\b', who.get('login', ''), re.I))
    out.append({'project': r['project'], 'key': r['key'], 'hours': round((day(i['closedAt']) - day(i['createdAt'])).total_seconds() / 3600, 1),
                'closedByBot': bot, 'comments': i['comments']['totalCount'], 'top3': bool(r['place'] and r['place'] <= 3), 'first': r['place'] == 1})
def say(name, xs):
    h = sorted(x['hours'] for x in xs); n = len(h)
    s = {'issues': n, 'medianHours': round(statistics.median(h), 1), 'quarterWaitedAtLeastDays': round(h[int(n * .75)] / 24, 1),
         'over1Day': sum(x > 24 for x in h), 'over1Week': sum(x > 168 for x in h), 'over30Days': sum(x > 720 for x in h),
         'medianComments': statistics.median(x['comments'] for x in xs)}
    print(name, s); return s
people = [x for x in out if not x['closedByBot']]
result = {'measured': '2026-12-27', 'what': 'Time from opening an issue to the time it was last closed (as a duplicate of an earlier fix).',
          'all': say('all', out), 'closedByPeople': say('closed by people', people),
          'foundInTop3': say('found in top 3', [x for x in people if x['top3']]), 'foundFirst': say('found first', [x for x in people if x['first']]),
          'notFound': say('not found', [x for x in people if not x['top3']]), 'rows': out}
for p in sorted({x['project'] for x in out}): say(p, [x for x in out if x['project'] == p])
(HERE / 'wait-results.json').write_text(json.dumps(result, indent=1) + '\n')
