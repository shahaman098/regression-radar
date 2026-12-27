import json,re,math,sys
from collections import Counter,defaultdict
D='data/'
tok=lambda t:[w for w in re.findall(r'[a-z][a-z0-9]+',re.sub(r'([a-z])([A-Z])',r'\1 \2',t).lower()) if len(w)>2]
def run(P):
    d=json.load(open(D+P+'.json'));F=d['fixed'];docs=[Counter(tok(f['title'])*2+tok(f['body'][:300])) for f in F]
    N=len(docs);df=Counter(w for x in docs for w in x);L=[sum(x.values()) for x in docs];av=sum(L)/N
    inv=defaultdict(list)
    for i,x in enumerate(docs):
        for w,c in x.items(): inv[w].append((i,c))
    h=Counter();
    for r in d['repeats']:
        s=defaultdict(float)
        for w in set(tok(r['title']+' '+r['body'][:300])):
            if w in inv:
                idf=math.log(1+(N-df[w]+.5)/(df[w]+.5))
                for i,c in inv[w]: s[i]+=idf*c*2.2/(c+1.2*(.25+.75*L[i]/av))
        rk=[i for i in sorted(s,key=s.get,reverse=True) if F[i]['resolved']<r['created']]
        pos=next((n for n,i in enumerate(rk[:100]) if F[i]['key']==r['truth']),999)
        for k in(1,3,10,60): h[k]+=pos<k
    print(P,len(d['repeats']),dict(h),flush=True);return h,len(d['repeats'])
T=Counter();n=0
for P in sys.argv[1:]:
    h,m=run(P);T+=h;n+=m
print('ALL',n,{k:round(T[k]/n,3) for k in(1,3,10,60)})
