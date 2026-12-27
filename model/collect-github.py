# Real repeats from GitHub: issues a maintainer closed as a duplicate of one that was ALREADY fixed.
# python collect-github.py OUT_DIR OWNER/REPO...      (uses the signed-in `gh` tool)
import json,subprocess,sys,re,concurrent.futures as cf
out,*repos=sys.argv[1:]
Q='query($q:String!,$c:String){search(query:$q,type:ISSUE,first:100,after:$c){issueCount pageInfo{hasNextPage endCursor} nodes{... on Issue{number title body createdAt closedAt stateReason labels(first:20){nodes{name}} %s}}}}'
def search(q,extra='',pages=10):
    a,c=[],None
    for _ in range(pages):
        cmd=['gh','api','graphql','-f','query='+Q%extra,'-f','q='+q]+(['-f','c='+c] if c else [])
        for t in range(3):
            r=subprocess.run(cmd,capture_output=True,text=True)
            if r.returncode==0:break
        else:raise SystemExit(r.stderr[:300])
        s=json.loads(r.stdout)['data']['search'];a+=[n for n in s['nodes'] if n]
        if not s['pageInfo']['hasNextPage']:break
        c=s['pageInfo']['endCursor']
    return a
clean=lambda t,n:re.sub(r'\s+',' ',t or '').strip()[:n]
row=lambda n:dict(key=f"#{n['number']}",title=clean(n['title'],400),body=clean(n['body'],2000),created=n['createdAt'],resolved=n['closedAt'],labels=[l['name'] for l in n['labels']['nodes']])
def one(repo):
    dup=search(f'repo:{repo} is:issue reason:duplicate sort:created-desc','duplicateOf{... on Issue{number title body createdAt closedAt stateReason labels(first:20){nodes{name}} repository{nameWithOwner}}}')
    reps=[(n,n['duplicateOf']) for n in dup if n.get('duplicateOf')]
    reps=[(a,b) for a,b in reps if b['repository']['nameWithOwner'].lower()==repo.lower() and b['stateReason']=='COMPLETED' and b['closedAt'] and b['closedAt']<a['createdAt']]
    fixed=search(f'repo:{repo} is:issue is:closed reason:completed sort:created-desc') if len(reps)>=3 else []
    fx={r['key']:r for r in map(row,fixed)}
    for _,b in reps:fx.setdefault(f"#{b['number']}",row(b))
    json.dump(dict(project=repo,fixed=list(fx.values()),repeats=[{**row(a),'truth':f"#{b['number']}"} for a,b in reps]),open(f"{out}/{repo.replace('/','__')}.json",'w'))
    return f'{repo}: {len(dup)} duplicates, {len(reps)} of an earlier fix, {len(fx)} fixed issues'
with cf.ThreadPoolExecutor(6) as e:
    for r in e.map(one,repos):print(r,flush=True)
