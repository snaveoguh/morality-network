"""Rebuild Hyperliquid agent performance from public info-API dumps (read-only).
Usage: python3 analyze.py <dir with fills.json funding.json ledger.json> <account address>
Writes <dir>/analysis.json. Fill-level metrics per month, positions rebuilt open->flat per coin,
effective leverage = position notional / realised equity (net deposits + closedPnl - fees + funding).
"""
import json, sys, time, collections, statistics as st
D=sys.argv[1]; me=sys.argv[2].lower()
F0=sorted(json.load(open(f"{D}/fills.json")), key=lambda f:(f["time"],f["tid"]))
def chain(F0):
    # order fills sharing (time, coin) so each startPosition follows the previous fill's end position
    out=[]; i=0; last=collections.defaultdict(float)
    while i<len(F0):
        j=i
        while j<len(F0) and F0[j]["time"]==F0[i]["time"]: j+=1
        grp=F0[i:j]; bycoin=collections.defaultdict(list)
        for f in grp: bycoin[f["coin"]].append(f)
        for c,g in bycoin.items():
            cur=last[c]
            while g:
                k=min(range(len(g)),key=lambda k:abs(float(g[k]["startPosition"])-cur))
                f=g.pop(k); out.append(f)
                cur=float(f["startPosition"])+(1 if f["side"]=="B" else -1)*float(f["sz"])
            last[c]=cur
        i=j
    return out
F=chain(F0)
U=json.load(open(f"{D}/funding.json")); L=json.load(open(f"{D}/ledger.json"))
mon=lambda t: time.strftime('%Y-%m',time.gmtime(t/1000))
day=lambda t: time.strftime('%Y-%m-%d %H:%M',time.gmtime(t/1000))
def fl(x): return float(x)
# ---------- fill-level ----------
def agg(fills, fund):
    vol=sum(fl(f["px"])*fl(f["sz"]) for f in fills)
    fee=sum(fl(f["fee"]) for f in fills)
    cp=sum(fl(f["closedPnl"]) for f in fills)
    fu=sum(fl(u["delta"]["usdc"]) for u in fund)
    mk=sum(fl(f["px"])*fl(f["sz"]) for f in fills if not f["crossed"])
    liq=[f for f in fills if f.get("liquidation")]
    closes=[f for f in fills if fl(f["closedPnl"])!=0]
    w=[fl(f["closedPnl"]) for f in closes if fl(f["closedPnl"])>0]; l=[fl(f["closedPnl"]) for f in closes if fl(f["closedPnl"])<0]
    return dict(n=len(fills),vol=vol,fee=fee,cp=cp,fund=fu,net=cp-fee+fu,feebps=fee/vol*1e4 if vol else 0,
        edge=cp/vol*1e4 if vol else 0, netbps=(cp-fee+fu)/vol*1e4 if vol else 0,maker=mk/vol if vol else 0,
        liqn=len(liq),liql=sum(fl(f["closedPnl"]) for f in liq),
        wr=len(w)/(len(w)+len(l)) if (w or l) else 0, aw=st.mean(w) if w else 0, al=st.mean(l) if l else 0, nclose=len(closes))
tot=agg(F,U)
bym=collections.defaultdict(list); fum=collections.defaultdict(list)
for f in F: bym[mon(f["time"])].append(f)
for u in U: fum[mon(u["time"])].append(u)
months=sorted(set(bym)|set(fum))
# ---------- equity (realised) ----------
ev=[]
for x in L:
    d=x["delta"]
    if d["type"]=="send":
        amt=fl(d["usdcValue"] if "usdcValue" in d else d["amount"])
        src,dst=d["user"].lower(),d["destination"].lower()
        if dst==me and src!=me: ev.append((x["time"],amt))
        elif src==me and dst!=me: ev.append((x["time"],-amt))
    elif d["type"] in("deposit",): ev.append((x["time"],fl(d["usdc"])))
    elif d["type"] in("withdraw",): ev.append((x["time"],-fl(d["usdc"])))
for f in F: ev.append((f["time"],fl(f["closedPnl"])-fl(f["fee"])))
for u in U: ev.append((u["time"],fl(u["delta"]["usdc"])))
ev.sort()
import bisect
et=[e[0] for e in ev]; eq=[]; s=0
for e in ev: s+=e[1]; eq.append(s)
def equity_at(t):
    i=bisect.bisect_right(et,t)-1
    return eq[i] if i>=0 else 0
# ---------- position rebuild ----------
pos=collections.defaultdict(float); ep={}; eps=[]
def newep(coin,f,sign): return dict(coin=coin,dir="long" if sign>0 else "short",open=f["time"],close=None,entry_sz=0,entry_val=0,exit_sz=0,exit_val=0,maxsz=0,cp=0,fee=0,nf=0,maker_vol=0,vol=0)
openN=collections.Counter(); notional_open={}
port_lev=[]
for f in F:
    c=f["coin"]; sz=fl(f["sz"]); px=fl(f["px"]); sgn=1 if f["side"]=="B" else -1
    start=fl(f["startPosition"]); pos[c]=start
    rem=sz; fee=fl(f["fee"]); cp=fl(f["closedPnl"])
    # closing part
    if abs(pos[c])>1e-12 and (pos[c]>0)!=(sgn>0):
        closeq=min(rem,abs(pos[c])); e=ep.get(c)
        if e is None: e=ep[c]=newep(c,f,1 if pos[c]>0 else -1); e["partial_start"]=True; e["entry_sz"]=abs(pos[c]); e["entry_val"]=abs(pos[c])*px; e["maxsz"]=abs(pos[c])
        frac=closeq/sz
        e["exit_sz"]+=closeq; e["exit_val"]+=closeq*px; e["cp"]+=cp; e["fee"]+=fee*frac; e["nf"]+=1; e["vol"]+=closeq*px
        if not f["crossed"]: e["maker_vol"]+=closeq*px
        pos[c]+= sgn*closeq; rem-=closeq; fee*= (1-frac); cp=0
        if abs(pos[c])<1e-9:
            e["close"]=f["time"]; eps.append(e); del ep[c]; pos[c]=0
    if rem>1e-12:
        e=ep.get(c)
        if e is None: e=ep[c]=newep(c,f,sgn)
        e["entry_sz"]+=rem; e["entry_val"]+=rem*px; e["fee"]+=fee; e["nf"]+=1; e["vol"]+=rem*px
        if not f["crossed"]: e["maker_vol"]+=rem*px
        pos[c]+=sgn*rem; e["maxsz"]=max(e["maxsz"],abs(pos[c]))
    # portfolio leverage snapshot: open notional at entry px
    tot_ntl=sum(e2["maxsz"]*(e2["entry_val"]/e2["entry_sz"]) for e2 in ep.values() if e2["entry_sz"]>0 and abs(pos[e2["coin"]])>0)
    eqv=equity_at(f["time"])
    if eqv>1: port_lev.append((f["time"],tot_ntl/eqv,len([1 for k in ep if abs(pos[k])>0])))
# funding per episode
fund_by_coin=collections.defaultdict(list)
for u in U: fund_by_coin[u["delta"]["coin"]].append((u["time"],fl(u["delta"]["usdc"])))
for e in eps:
    e["fund"]=sum(v for t,v in fund_by_coin[e["coin"]] if e["open"]<=t<=e["close"]+3600_000)
    e["entry_px"]=e["entry_val"]/e["entry_sz"]; e["exit_px"]=e["exit_val"]/e["exit_sz"]
    s=1 if e["dir"]=="long" else -1
    e["move"]=s*(e["exit_px"]-e["entry_px"])/e["entry_px"]
    e["ntl"]=e["maxsz"]*e["entry_px"]; e["net"]=e["cp"]-e["fee"]+e["fund"]
    e["hold"]=(e["close"]-e["open"])/60000
    eqv=equity_at(e["open"]-1); e["eq"]=eqv; e["lev"]=e["ntl"]/eqv if eqv>1 else None
openleft=[(c,e) for c,e in ep.items()]
def posstats(E):
    if not E: return None
    W=[e for e in E if e["net"]>0]; Lo=[e for e in E if e["net"]<=0]
    WG=[e for e in E if e["cp"]>0]
    lev=[e["lev"] for e in E if e["lev"]]
    return dict(n=len(E),wr=len(W)/len(E),wr_gross=len(WG)/len(E),aw=st.mean([e["net"] for e in W]) if W else 0,al=st.mean([e["net"] for e in Lo]) if Lo else 0,
        net=sum(e["net"] for e in E),
        stop=st.mean([-e["move"] for e in Lo if e["move"]<0]) if any(e["move"]<0 for e in Lo) else 0,
        stop_med=st.median([-e["move"] for e in Lo if e["move"]<0]) if any(e["move"]<0 for e in Lo) else 0,
        win_move=st.mean([e["move"] for e in W if e["move"]>0]) if any(e["move"]>0 for e in W) else 0,
        worst_move=min(e["move"] for e in E), worst=min(e["net"] for e in E), best=max(e["net"] for e in E),
        lev_med=st.median(lev) if lev else 0, lev_mean=st.mean(lev) if lev else 0, lev_max=max(lev) if lev else 0,
        ntl=st.mean([e["ntl"] for e in E]), hold_med=st.median([e["hold"] for e in E]),
        fees_over_gross_win=sum(e["fee"] for e in E)/max(1e-9,sum(e["cp"] for e in E if e["cp"]>0)),
        payoff=(st.mean([e["net"] for e in W])/abs(st.mean([e["net"] for e in Lo]))) if W and Lo and st.mean([e["net"] for e in Lo])!=0 else 0)
out={"total":tot,"months":{m:agg(bym[m],fum[m]) for m in months},
     "pos_total":posstats(eps),"pos_months":{m:posstats([e for e in eps if mon(e["open"])==m]) for m in months},
     "port_lev":dict(median=st.median([p[1] for p in port_lev]) if port_lev else 0,p90=sorted(p[1] for p in port_lev)[int(.9*len(port_lev))] if port_lev else 0,max=max((p[1] for p in port_lev),default=0),maxconc=max((p[2] for p in port_lev),default=0)),
     "open_left":[(c,e["dir"],e["maxsz"],e["entry_val"]/e["entry_sz"] if e["entry_sz"] else 0) for c,e in openleft],
     }
# hold buckets
B=[(0,10),(10,60),(60,240),(240,1440),(1440,1e9)]
out["hold"]=[(a,b,len(x:=[e for e in eps if a<=e["hold"]<b]),sum(e["net"] for e in x),sum(e["fee"] for e in x),(sum(1 for e in x if e["net"]>0)/len(x) if x else 0)) for a,b in B]
# by coin
bc=collections.defaultdict(list)
for e in eps: bc[e["coin"]].append(e)
out["coins"]=sorted([(c,len(x),sum(e["net"] for e in x),sum(e["fee"] for e in x),sum(e["vol"] for e in x)) for c,x in bc.items()],key=lambda r:r[2])
out["dir"]={d:(len(x:=[e for e in eps if e["dir"]==d]),sum(e["net"] for e in x),(sum(1 for e in x if e["net"]>0)/len(x) if x else 0)) for d in("long","short")}
# worst 8 positions
out["worst"]=[(day(e["open"]),e["coin"],e["dir"],round(e["ntl"],1),round(e["lev"] or 0,1),round(e["move"]*100,2),round(e["net"],2),round(e["hold"])) for e in sorted(eps,key=lambda e:e["net"])[:8]]
out["lev_buckets"]=[(a,b,len(x:=[e for e in eps if e["lev"] and a<=e["lev"]<b]),sum(e["net"] for e in x),(sum(1 for e in x if e["net"]>0)/len(x) if x else 0)) for a,b in [(0,1),(1,2),(2,3),(3,5),(5,10),(10,20),(20,1e9)]]
out["n_eps"]=len(eps)
json.dump(out,open(f"{D}/analysis.json","w"),indent=1,default=str)
print(json.dumps({k:out[k] for k in ["total","pos_total","port_lev","dir","hold","lev_buckets","worst","open_left","n_eps"]},indent=0,default=str))
