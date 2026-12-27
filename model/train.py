import json,random,sys,time,math,re
import torch, torch.nn.functional as Fn
from transformers import AutoTokenizer, AutoModel
from collections import Counter,defaultdict
D='data/'
VAL=['KAFKA','HADOOP','SOLR','CASSANDRA']           # picked settings on these
TRAIN=['HIVE','SPARK','HBASE','FLINK','LUCENE','AMQ','DERBY','MAPREDUCE','AMBARI','OAK','MESOS','ARROW','BEAM']
base,out,steps,lr=sys.argv[1],sys.argv[2],int(sys.argv[3]),float(sys.argv[4])
dev='mps';torch.manual_seed(1);random.seed(1);ML=80
tk=AutoTokenizer.from_pretrained(base);m=AutoModel.from_pretrained(base).to(dev)
load=lambda P:json.load(open(D+P+'.json'))
txt=lambda b,n=300:f"{b['title']}. {b['body'][:n]}"
def enc(ts):
    x=tk(ts,padding=True,truncation=True,max_length=ML,return_tensors='pt').to(dev);h=m(**x).last_hidden_state;k=x['attention_mask'].unsqueeze(-1).float()
    return Fn.normalize((h*k).sum(1)/k.sum(1),dim=-1)
@torch.no_grad()
def embed(ts):
    m.eval();o=sorted(range(len(ts)),key=lambda i:len(ts[i]));R=torch.zeros(len(ts),m.config.hidden_size)
    for i in range(0,len(o),64): R[o[i:i+64]]=enc([ts[j] for j in o[i:i+64]]).cpu()
    m.train();return R
def val(Ps,full=False):
    H=Counter();n=0
    for P in Ps:
        d=load(P);need={r['truth'] for r in d['repeats']};F=[f for i,f in enumerate(d['fixed']) if full or f['key'] in need or i%4==0]
        E=embed([txt(f) for f in F]);Q=embed([txt(r) for r in d['repeats']]);S=Q@E.T
        for i,r in enumerate(d['repeats']):
            t=next(j for j,f in enumerate(F) if f['key']==r['truth'])
            ok=torch.tensor([f['resolved']<r['created'] for f in F]);rk=int(((S[i]>S[i][t])&ok).sum());n+=1
            for k in(1,3,10,60):H[k]+=rk<k
    return n,{k:round(H[k]/n,3) for k in(1,3,10,60)}
if __name__=='__main__':
    byP={P:load(P) for P in TRAIN};dup=[];self_={}
    for P,d in byP.items():
        by={f['key']:f for f in d['fixed']};dup+=[(txt(r),txt(by[r['truth']]),P) for r in d['repeats']]
        self_[P]=[(f['title'],f['body'][:400]) for f in d['fixed'] if len(f['body'])>60]
    print(len(dup),'real pairs',sum(map(len,self_.values())),'title/body pairs',flush=True)
    opt=torch.optim.AdamW(m.parameters(),lr=lr,weight_decay=.01);t0=time.time();Ps=list(self_);w=[len(self_[P])**.5 for P in Ps]
    for s in range(steps):
        for g in opt.param_groups:g['lr']=lr*min(1,(s+1)/100)*max(.05,1-s/steps)
        # one project per batch, so the wrong answers are bugs from the same product
        P=random.choices(Ps,w)[0];b=random.sample(self_[P],36);mine=[x for x in dup if x[2]==P];b+=[x[:2] for x in random.sample(mine,min(12,len(mine)))]
        a,c=enc([x[0] for x in b]),enc([x[1] for x in b]);S=a@c.T*20;y=torch.arange(len(b),device=dev)
        l=(Fn.cross_entropy(S,y)+Fn.cross_entropy(S.T,y))/2;opt.zero_grad();l.backward();torch.nn.utils.clip_grad_norm_(m.parameters(),1);opt.step()
        if s%200==199:print(s+1,round(l.item(),3),round(time.time()-t0),'s',flush=True)
        if s%50==0:torch.mps.empty_cache()
        if s%600==599:m.save_pretrained(out);tk.save_pretrained(out);print('  val',val(VAL),flush=True)
    m.save_pretrained(out);tk.save_pretrained(out);print('saved full val',val(VAL,True))
