"""Fetch fills, funding, ledger and state for one Hyperliquid account from the public info API.
Usage: python3 fetch.py <address> <outdir>   (no keys; read-only)
"""
import json, sys, time, urllib.request
user, out = sys.argv[1], sys.argv[2]
API="https://api.hyperliquid.xyz/info"
def post(b):
    for i in range(6):
        try:
            r=urllib.request.urlopen(urllib.request.Request(API,json.dumps(b).encode(),{"content-type":"application/json"}),timeout=60)
            return json.load(r)
        except Exception as e:
            print("retry",e,file=sys.stderr); time.sleep(3*(i+1))
    raise SystemExit("failed")
def paged(t, key):
    start, allr, seen = 0, [], set()
    end=int(time.time()*1000)
    while True:
        b={"type":t,"user":user,"startTime":start,"endTime":end}
        if t=="userFillsByTime": b["aggregateByTime"]=False
        page=post(b)
        if not page: break
        add=0
        for f in page:
            k=key(f)
            if k not in seen: seen.add(k); allr.append(f); add+=1
        last=max(f["time"] for f in page)
        print(t,len(page),add,time.strftime('%Y-%m-%d',time.gmtime(last/1000)),file=sys.stderr)
        if add==0 or len(page)<500: break
        start=last
    return allr
fills=paged("userFillsByTime",lambda f:(f["tid"],f["oid"],f["hash"]))
json.dump(fills,open(out+"/fills.json","w"))
fund=paged("userFunding",lambda f:(f["hash"],f["time"],f["delta"].get("coin")))
json.dump(fund,open(out+"/funding.json","w"))
for t in ["clearinghouseState","userFees","openOrders","subAccounts","portfolio"]:
    json.dump(post({"type":t,"user":user}),open(out+f"/{t}.json","w"))
json.dump(post({"type":"userNonFundingLedgerUpdates","user":user,"startTime":0}),open(out+"/ledger.json","w"))
print("fills",len(fills),"funding",len(fund),file=sys.stderr)
