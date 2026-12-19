import json,sys,statistics as st
for a in ["old","new"]:
    d=json.load(open(f"data/{a}/analysis.json"))
    print(f"\n### {a} — monthly (fill level)\n")
    print("| Month | Fills | Volume $ | Fees $ | Funding $ | PnL before fees $ | Net PnL $ | Fee bps | Gross edge bps | Net bps | Maker % | Liqs | Win rate (closing fills) | Avg win $ | Avg loss $ |")
    print("|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|")
    rows=list(d["months"].items())+[("**Total**",d["total"])]
    for m,r in rows:
        print(f"| {m} | {r['n']} | {r['vol']:,.0f} | {r['fee']:.2f} | {r['fund']:+.2f} | {r['cp']:+.2f} | {r['net']:+.2f} | {r['feebps']:.2f} | {r['edge']:+.1f} | {r['netbps']:+.1f} | {r['maker']*100:.0f}% | {r['liqn']} | {r['wr']*100:.0f}% | {r['aw']:.2f} | {r['al']:.2f} |")
    print(f"\n### {a} — monthly (positions, open→flat, by open month)\n")
    print("| Month | Positions | Win rate (net) | Avg win $ | Avg loss $ | Payoff | Net $ | Avg notional $ | Median eff. lev (ntl/equity) | Max eff. lev | Avg loss price move | Median hold (min) |")
    print("|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|")
    rows=list(d["pos_months"].items())+[("**Total**",d["pos_total"])]
    for m,r in rows:
        if not r: continue
        print(f"| {m} | {r['n']} | {r['wr']*100:.0f}% | {r['aw']:.2f} | {r['al']:.2f} | {r['payoff']:.2f} | {r['net']:+.2f} | {r['ntl']:.0f} | {r['lev_med']:.2f}x | {r['lev_max']:.2f}x | {r['stop']*100:.2f}% | {r['hold_med']:.0f} |")
    print("\nhold", [(a_,b,n,round(net,2),round(fee,2),round(w*100)) for a_,b,n,net,fee,w in d["hold"]])
    print("coins worst", [(c,n,round(net,2),round(fee,2)) for c,n,net,fee,vol in d["coins"][:6]])
    print("coins best", [(c,n,round(net,2),round(fee,2)) for c,n,net,fee,vol in d["coins"][-5:]])
    print("lev buckets",d["lev_buckets"]); print("port",d["port_lev"]); print("dir",d["dir"])
