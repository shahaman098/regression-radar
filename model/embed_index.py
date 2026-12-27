# Turns every fixed bug into 384 numbers: python embed_index.py MODEL PROJECT... (writes vec/PROJECT.bin)
import json,sys,numpy as np
model,*Ps=sys.argv[1:];sys.argv=['x',model,'x','0','0'];import train as T
for P in Ps:
    d=T.load(P);v=T.embed([T.txt(f) for f in d['fixed']]).numpy();np.clip(np.round(v*127),-127,127).astype(np.int8).tofile(f'vec/{P}.bin');T.torch.mps.empty_cache();print(P,v.shape,flush=True)
