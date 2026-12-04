# Generated tables — trader-performance.py

## last_7d (from 2026-11-27 15:25; 11 closed round trips; 7.0 calendar days, first trip 2026-12-04 01:42)

### Totals
| n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|
| 11 | 55% | +1.43 | -1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **-0.03** |

trades/calendar day: 1.57; trades/active day: 19.24

### Long vs short
| side  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| long  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| short  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |

### Hold time (hours)
| | p25 | median | p75 | mean |
|---|---|---|---|---|
| winners | 1.9 | 6.3 | 7.8 | 5.4 |
| losers | 1.3 | 1.7 | 1.8 | 2.3 |

### after losing close, same symbol
| within | group  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|---|
| 1h | hit  0 | – | – | – | – | – | – | – | – |
| 1h | other  11 | 55% | +1.43 | -1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **-0.03** |
| 6h | hit  1 | 0% | +0.00 | -1.92 | 0.00 | -1.86 | 0.06 | -0.00 | **-1.92** |
| 6h | other  10 | 60% | +1.43 | -1.68 | 0.85 | +2.43 | 0.58 | +0.03 | **+1.88** |
| 24h | hit  1 | 0% | +0.00 | -1.92 | 0.00 | -1.86 | 0.06 | -0.00 | **-1.92** |
| 24h | other  10 | 60% | +1.43 | -1.68 | 0.85 | +2.43 | 0.58 | +0.03 | **+1.88** |

### after stop-loss (site label), same symbol
| within | group  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|---|
| 1h | hit  0 | – | – | – | – | – | – | – | – |
| 1h | other  11 | 55% | +1.43 | -1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **-0.03** |
| 6h | hit  1 | 0% | +0.00 | -1.92 | 0.00 | -1.86 | 0.06 | -0.00 | **-1.92** |
| 6h | other  10 | 60% | +1.43 | -1.68 | 0.85 | +2.43 | 0.58 | +0.03 | **+1.88** |
| 24h | hit  1 | 0% | +0.00 | -1.92 | 0.00 | -1.86 | 0.06 | -0.00 | **-1.92** |
| 24h | other  10 | 60% | +1.43 | -1.68 | 0.85 | +2.43 | 0.58 | +0.03 | **+1.88** |

### reverse direction vs previous trip, same symbol
| within | group  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|---|
| 6h | hit  2 | 0% | +0.00 | -1.89 | 0.00 | -3.66 | 0.12 | -0.00 | **-3.78** |
| 6h | other  9 | 67% | +1.43 | -1.62 | 0.88 | +4.23 | 0.52 | +0.03 | **+3.74** |
| 24h | hit  2 | 0% | +0.00 | -1.89 | 0.00 | -3.66 | 0.12 | -0.00 | **-3.78** |
| 24h | other  9 | 67% | +1.43 | -1.62 | 0.88 | +4.23 | 0.52 | +0.03 | **+3.74** |

### Simultaneous long + short exposure
- overlap_all: 2 h of 14 h with any position open (17%)
- overlap_majors: 2 h of 14 h with any position open (17%)

### Excursions (1h candles, price %)
```
{
 "stop_loss_n": 4,
 "stop_loss_mfe_pct": {
  "p25": 0.35022708272137715,
  "median": 1.4971605575632374,
  "p75": 1.4971605575632374,
  "mean": 1.1257740177796878
 },
 "stop_loss_share_mfe_ge_0.5pct": 0.5,
 "stop_loss_share_mfe_ge_1pct": 0.5,
 "stop_loss_inner_n": 0,
 "stop_loss_inner_share_mfe_ge_0.5pct": 0.0,
 "stop_loss_inner_share_mfe_ge_1pct": 0.0,
 "stop_loss_exit_move_pct": {
  "p25": -2.8650834896174704,
  "median": -2.7643497442155107,
  "p75": -2.7643497442155107,
  "mean": -2.772978053349415
 },
 "trailing_n": 5,
 "trailing_mfe_pct": {
  "p25": 4.769539078156315,
  "median": 4.9617482912146516,
  "p75": 5.046258344068388,
  "mean": 4.786760833408514
 },
 "trailing_exit_move_pct": {
  "p25": 2.7254509018036166,
  "median": 2.90080805714954,
  "p75": 2.957775578777966,
  "mean": 2.6431718649533353
 },
 "trailing_giveback_pct": {
  "p25": 1.9909700884178982,
  "median": 2.0440881763526986,
  "p75": 2.145450286918848,
  "mean": 2.143588968455179
 }
}
```

### Counterfactual: trailing stop that stays armed once activated
```
{
 "trips_changed": 1,
 "by_exit": {
  "signal-reversal": 1
 },
 "delta_usd": 1.0322306000000059,
 "delta_usd_stop_losses": 0,
 "note": "only trips whose exit would have been BETTER are counted; trips the fix would have cut early and that later recovered are not modelled with hour candles, see report",
 "trips_cut_early": 3,
 "cost_usd": -3.5162332424849536,
 "net_delta_usd": -2.4840026424849477
}
```

trades per active day: {"days": 1, "median": 11, "max": [["2026-12-04", 11]]}

### Crowding at entry (other symbols open, same direction)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| 0-1 same-direction open at entry  3 | 67% | +0.67 | -1.92 | 0.35 | -0.41 | 0.17 | +0.00 | **-0.58** |
| 2 same-direction open at entry  2 | 50% | +1.83 | -1.86 | 0.98 | +0.08 | 0.12 | +0.00 | **-0.03** |
| 3+ same-direction open at entry  6 | 50% | +1.81 | -1.62 | 1.12 | +0.90 | 0.35 | +0.02 | **+0.58** |

### Opposite exposure at entry
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| opposite-direction position open  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| no opposite position open  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |

### Per symbol
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| ZEC  3 | 33% | +1.85 | -1.87 | 0.99 | -1.73 | 0.17 | +0.00 | **-1.90** |
| LINK  1 | 0% | +0.00 | -1.74 | 0.00 | -1.68 | 0.06 | -0.00 | **-1.74** |
| BTC  2 | 50% | +0.31 | -1.30 | 0.24 | -0.88 | 0.12 | +0.01 | **-0.99** |
| HYPE  2 | 50% | +1.88 | -1.86 | 1.01 | +0.13 | 0.12 | +0.01 | **+0.02** |
| ETH  1 | 100% | +1.03 | +0.00 | – | +1.08 | 0.06 | +0.00 | **+1.03** |
| TAO  1 | 100% | +1.71 | +0.00 | – | +1.76 | 0.06 | +0.01 | **+1.71** |
| XRP  1 | 100% | +1.83 | +0.00 | – | +1.88 | 0.06 | +0.01 | **+1.83** |

### Per signal source (site label)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| composite:long  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| composite:short  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |

### Per exit reason (site label)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| signal-reversal  2 | 50% | +0.31 | -1.30 | 0.24 | -0.88 | 0.12 | +0.01 | **-0.99** |
| stop-loss  4 | 0% | +0.00 | -1.84 | 0.00 | -7.12 | 0.23 | -0.00 | **-7.35** |
| trailing-stop  5 | 100% | +1.66 | +0.00 | – | +8.57 | 0.29 | +0.02 | **+8.30** |

### Per month (close)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| 2026-12  11 | 55% | +1.43 | -1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **-0.03** |

### Regime (BTC vs 50-period MA at entry)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| long | BTC above 4h MA50  0 | – | – | – | – | – | – | – | – |
| long | BTC below 4h MA50  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| short | BTC above 4h MA50  0 | – | – | – | – | – | – | – | – |
| short | BTC below 4h MA50  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |
| long | BTC above 1d MA50  0 | – | – | – | – | – | – | – | – |
| long | BTC below 1d MA50  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| short | BTC above 1d MA50  0 | – | – | – | – | – | – | – | – |
| short | BTC below 1d MA50  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |

## last_30d (from 2026-11-04 15:25; 11 closed round trips; 30.0 calendar days, first trip 2026-12-04 01:42)

### Totals
| n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|
| 11 | 55% | +1.43 | -1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **-0.03** |

trades/calendar day: 0.37; trades/active day: 19.24

### Long vs short
| side  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| long  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| short  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |

### Hold time (hours)
| | p25 | median | p75 | mean |
|---|---|---|---|---|
| winners | 1.9 | 6.3 | 7.8 | 5.4 |
| losers | 1.3 | 1.7 | 1.8 | 2.3 |

### after losing close, same symbol
| within | group  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|---|
| 1h | hit  0 | – | – | – | – | – | – | – | – |
| 1h | other  11 | 55% | +1.43 | -1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **-0.03** |
| 6h | hit  1 | 0% | +0.00 | -1.92 | 0.00 | -1.86 | 0.06 | -0.00 | **-1.92** |
| 6h | other  10 | 60% | +1.43 | -1.68 | 0.85 | +2.43 | 0.58 | +0.03 | **+1.88** |
| 24h | hit  1 | 0% | +0.00 | -1.92 | 0.00 | -1.86 | 0.06 | -0.00 | **-1.92** |
| 24h | other  10 | 60% | +1.43 | -1.68 | 0.85 | +2.43 | 0.58 | +0.03 | **+1.88** |

### after stop-loss (site label), same symbol
| within | group  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|---|
| 1h | hit  0 | – | – | – | – | – | – | – | – |
| 1h | other  11 | 55% | +1.43 | -1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **-0.03** |
| 6h | hit  1 | 0% | +0.00 | -1.92 | 0.00 | -1.86 | 0.06 | -0.00 | **-1.92** |
| 6h | other  10 | 60% | +1.43 | -1.68 | 0.85 | +2.43 | 0.58 | +0.03 | **+1.88** |
| 24h | hit  1 | 0% | +0.00 | -1.92 | 0.00 | -1.86 | 0.06 | -0.00 | **-1.92** |
| 24h | other  10 | 60% | +1.43 | -1.68 | 0.85 | +2.43 | 0.58 | +0.03 | **+1.88** |

### reverse direction vs previous trip, same symbol
| within | group  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|---|
| 6h | hit  2 | 0% | +0.00 | -1.89 | 0.00 | -3.66 | 0.12 | -0.00 | **-3.78** |
| 6h | other  9 | 67% | +1.43 | -1.62 | 0.88 | +4.23 | 0.52 | +0.03 | **+3.74** |
| 24h | hit  2 | 0% | +0.00 | -1.89 | 0.00 | -3.66 | 0.12 | -0.00 | **-3.78** |
| 24h | other  9 | 67% | +1.43 | -1.62 | 0.88 | +4.23 | 0.52 | +0.03 | **+3.74** |

### Simultaneous long + short exposure
- overlap_all: 2 h of 14 h with any position open (17%)
- overlap_majors: 2 h of 14 h with any position open (17%)

### Excursions (1h candles, price %)
```
{
 "stop_loss_n": 4,
 "stop_loss_mfe_pct": {
  "p25": 0.35022708272137715,
  "median": 1.4971605575632374,
  "p75": 1.4971605575632374,
  "mean": 1.1257740177796878
 },
 "stop_loss_share_mfe_ge_0.5pct": 0.5,
 "stop_loss_share_mfe_ge_1pct": 0.5,
 "stop_loss_inner_n": 0,
 "stop_loss_inner_share_mfe_ge_0.5pct": 0.0,
 "stop_loss_inner_share_mfe_ge_1pct": 0.0,
 "stop_loss_exit_move_pct": {
  "p25": -2.8650834896174704,
  "median": -2.7643497442155107,
  "p75": -2.7643497442155107,
  "mean": -2.772978053349415
 },
 "trailing_n": 5,
 "trailing_mfe_pct": {
  "p25": 4.769539078156315,
  "median": 4.9617482912146516,
  "p75": 5.046258344068388,
  "mean": 4.786760833408514
 },
 "trailing_exit_move_pct": {
  "p25": 2.7254509018036166,
  "median": 2.90080805714954,
  "p75": 2.957775578777966,
  "mean": 2.6431718649533353
 },
 "trailing_giveback_pct": {
  "p25": 1.9909700884178982,
  "median": 2.0440881763526986,
  "p75": 2.145450286918848,
  "mean": 2.143588968455179
 }
}
```

### Counterfactual: trailing stop that stays armed once activated
```
{
 "trips_changed": 1,
 "by_exit": {
  "signal-reversal": 1
 },
 "delta_usd": 1.0322306000000059,
 "delta_usd_stop_losses": 0,
 "note": "only trips whose exit would have been BETTER are counted; trips the fix would have cut early and that later recovered are not modelled with hour candles, see report",
 "trips_cut_early": 3,
 "cost_usd": -3.5162332424849536,
 "net_delta_usd": -2.4840026424849477
}
```

trades per active day: {"days": 1, "median": 11, "max": [["2026-12-04", 11]]}

### Crowding at entry (other symbols open, same direction)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| 0-1 same-direction open at entry  3 | 67% | +0.67 | -1.92 | 0.35 | -0.41 | 0.17 | +0.00 | **-0.58** |
| 2 same-direction open at entry  2 | 50% | +1.83 | -1.86 | 0.98 | +0.08 | 0.12 | +0.00 | **-0.03** |
| 3+ same-direction open at entry  6 | 50% | +1.81 | -1.62 | 1.12 | +0.90 | 0.35 | +0.02 | **+0.58** |

### Opposite exposure at entry
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| opposite-direction position open  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| no opposite position open  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |

### Per symbol
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| ZEC  3 | 33% | +1.85 | -1.87 | 0.99 | -1.73 | 0.17 | +0.00 | **-1.90** |
| LINK  1 | 0% | +0.00 | -1.74 | 0.00 | -1.68 | 0.06 | -0.00 | **-1.74** |
| BTC  2 | 50% | +0.31 | -1.30 | 0.24 | -0.88 | 0.12 | +0.01 | **-0.99** |
| HYPE  2 | 50% | +1.88 | -1.86 | 1.01 | +0.13 | 0.12 | +0.01 | **+0.02** |
| ETH  1 | 100% | +1.03 | +0.00 | – | +1.08 | 0.06 | +0.00 | **+1.03** |
| TAO  1 | 100% | +1.71 | +0.00 | – | +1.76 | 0.06 | +0.01 | **+1.71** |
| XRP  1 | 100% | +1.83 | +0.00 | – | +1.88 | 0.06 | +0.01 | **+1.83** |

### Per signal source (site label)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| composite:long  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| composite:short  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |

### Per exit reason (site label)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| signal-reversal  2 | 50% | +0.31 | -1.30 | 0.24 | -0.88 | 0.12 | +0.01 | **-0.99** |
| stop-loss  4 | 0% | +0.00 | -1.84 | 0.00 | -7.12 | 0.23 | -0.00 | **-7.35** |
| trailing-stop  5 | 100% | +1.66 | +0.00 | – | +8.57 | 0.29 | +0.02 | **+8.30** |

### Per month (close)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| 2026-12  11 | 55% | +1.43 | -1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **-0.03** |

### Regime (BTC vs 50-period MA at entry)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| long | BTC above 4h MA50  0 | – | – | – | – | – | – | – | – |
| long | BTC below 4h MA50  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| short | BTC above 4h MA50  0 | – | – | – | – | – | – | – | – |
| short | BTC below 4h MA50  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |
| long | BTC above 1d MA50  0 | – | – | – | – | – | – | – | – |
| long | BTC below 1d MA50  3 | 0% | +0.00 | -1.84 | 0.00 | -5.34 | 0.17 | -0.00 | **-5.52** |
| short | BTC above 1d MA50  0 | – | – | – | – | – | – | – | – |
| short | BTC below 1d MA50  8 | 75% | +1.43 | -1.56 | 0.92 | +5.91 | 0.46 | +0.03 | **+5.48** |

## since_2026-07-20 (from 2026-07-20 00:00; 315 closed round trips; 137.6 calendar days, first trip 2026-07-20 19:43)

### Totals
| n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|
| 315 | 49% | +1.98 | -1.43 | 1.39 | +95.06 | 15.66 | -0.50 | **+78.91** |

trades/calendar day: 2.29; trades/active day: 2.30

### Long vs short
| side  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| long  164 | 50% | +2.18 | -1.51 | 1.44 | +65.01 | 8.09 | -2.22 | **+54.70** |
| short  151 | 48% | +1.76 | -1.34 | 1.32 | +30.06 | 7.57 | +1.72 | **+24.21** |

### Hold time (hours)
| | p25 | median | p75 | mean |
|---|---|---|---|---|
| winners | 10.0 | 21.5 | 61.6 | 44.4 |
| losers | 5.5 | 14.4 | 34.8 | 28.9 |

### after losing close, same symbol
| within | group  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|---|
| 1h | hit  4 | 75% | +1.77 | -1.81 | 0.98 | +3.72 | 0.23 | +0.01 | **+3.50** |
| 1h | other  311 | 49% | +1.99 | -1.42 | 1.39 | +91.35 | 15.43 | -0.50 | **+75.41** |
| 6h | hit  22 | 45% | +1.65 | -1.43 | 1.15 | +0.37 | 1.10 | +0.02 | **-0.71** |
| 6h | other  293 | 49% | +2.00 | -1.43 | 1.41 | +94.70 | 14.56 | -0.52 | **+79.62** |
| 24h | hit  44 | 43% | +1.69 | -1.45 | 1.17 | -1.90 | 2.11 | -0.06 | **-4.07** |
| 24h | other  271 | 50% | +2.02 | -1.42 | 1.42 | +96.96 | 13.55 | -0.43 | **+82.97** |

### after stop-loss (site label), same symbol
| within | group  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|---|
| 1h | hit  3 | 67% | +2.34 | -1.81 | 1.29 | +3.03 | 0.17 | +0.01 | **+2.87** |
| 1h | other  312 | 49% | +1.98 | -1.42 | 1.39 | +92.03 | 15.49 | -0.51 | **+76.04** |
| 6h | hit  13 | 54% | +1.74 | -1.76 | 0.99 | +2.27 | 0.64 | +0.05 | **+1.68** |
| 6h | other  302 | 49% | +1.99 | -1.41 | 1.41 | +92.80 | 15.02 | -0.55 | **+77.23** |
| 24h | hit  28 | 50% | +1.79 | -1.57 | 1.14 | +4.38 | 1.28 | -0.02 | **+3.07** |
| 24h | other  287 | 49% | +2.00 | -1.41 | 1.42 | +90.69 | 14.37 | -0.47 | **+75.84** |

### reverse direction vs previous trip, same symbol
| within | group  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|---|
| 6h | hit  38 | 53% | +1.98 | -1.70 | 1.17 | +11.26 | 1.98 | -0.20 | **+9.08** |
| 6h | other  277 | 49% | +1.98 | -1.39 | 1.42 | +83.80 | 13.67 | -0.30 | **+69.83** |
| 24h | hit  73 | 49% | +2.45 | -1.64 | 1.49 | +31.53 | 3.83 | -0.25 | **+27.45** |
| 24h | other  242 | 49% | +1.84 | -1.36 | 1.35 | +63.53 | 11.82 | -0.24 | **+51.46** |

### Simultaneous long + short exposure
- overlap_all: 1757 h of 2249 h with any position open (78%)
- overlap_majors: 1064 h of 2227 h with any position open (48%)

### Excursions (1h candles, price %)
```
{
 "stop_loss_n": 106,
 "stop_loss_mfe_pct": {
  "p25": 0.7614643545279409,
  "median": 1.4123785534364774,
  "p75": 2.120829989682449,
  "mean": 1.5101224650292944
 },
 "stop_loss_share_mfe_ge_0.5pct": 0.8490566037735849,
 "stop_loss_share_mfe_ge_1pct": 0.6415094339622641,
 "stop_loss_inner_n": 97,
 "stop_loss_inner_share_mfe_ge_0.5pct": 0.7731958762886598,
 "stop_loss_inner_share_mfe_ge_1pct": 0.5670103092783505,
 "stop_loss_exit_move_pct": {
  "p25": -2.878469438606368,
  "median": -2.758753531375724,
  "p75": -2.700717310517675,
  "mean": -2.824082512754266
 },
 "trailing_n": 109,
 "trailing_mfe_pct": {
  "p25": 4.367247252394124,
  "median": 5.198324710519842,
  "p75": 6.947660954145441,
  "mean": 6.184037210050738
 },
 "trailing_exit_move_pct": {
  "p25": 2.021973963622936,
  "median": 2.957775578777966,
  "p75": 4.2227801871718595,
  "mean": 3.775965493052405
 },
 "trailing_giveback_pct": {
  "p25": 2.1337352264614857,
  "median": 2.292119792538072,
  "p75": 2.523391812865494,
  "mean": 2.4080717169983332
 }
}
```

### Counterfactual: trailing stop that stays armed once activated
```
{
 "trips_changed": 96,
 "by_exit": {
  "backfill": 1,
  "stop-loss": 52,
  "trailing-stop": 20,
  "max-hold-time": 3,
  "backfill-from-fills": 11,
  "manual": 3,
  "signal-reversal": 6
 },
 "delta_usd": 105.95357038193167,
 "delta_usd_stop_losses": 82.29945321241384,
 "note": "only trips whose exit would have been BETTER are counted; trips the fix would have cut early and that later recovered are not modelled with hour candles, see report",
 "trips_cut_early": 76,
 "cost_usd": -144.123735959916,
 "net_delta_usd": -38.17016557798432
}
```

trades per active day: {"days": 81, "median": 4, "max": [["2026-08-19", 12], ["2026-12-04", 11], ["2026-09-11", 10]]}

### Crowding at entry (other symbols open, same direction)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| 0-1 same-direction open at entry  82 | 45% | +2.37 | -1.54 | 1.54 | +23.34 | 4.48 | -0.20 | **+18.65** |
| 2 same-direction open at entry  77 | 62% | +1.72 | -1.24 | 1.38 | +50.25 | 3.61 | -0.15 | **+46.49** |
| 3+ same-direction open at entry  156 | 45% | +1.95 | -1.43 | 1.37 | +21.47 | 7.56 | -0.14 | **+13.77** |

### Opposite exposure at entry
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| opposite-direction position open  252 | 47% | +1.94 | -1.45 | 1.33 | +49.95 | 12.23 | -0.23 | **+37.48** |
| no opposite position open  63 | 57% | +2.13 | -1.31 | 1.63 | +45.11 | 3.42 | -0.26 | **+41.43** |

### Per symbol
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| AVAX  10 | 40% | +1.16 | -1.77 | 0.65 | -5.57 | 0.50 | +0.05 | **-6.01** |
| ETH  22 | 45% | +0.90 | -1.16 | 0.78 | -3.95 | 0.91 | -0.05 | **-4.90** |
| HYPE  31 | 39% | +2.32 | -1.70 | 1.36 | -2.93 | 1.66 | -0.01 | **-4.59** |
| xyz:TSLA  4 | 25% | +0.64 | -1.12 | 0.57 | -2.78 | 0.03 | +0.10 | **-2.71** |
| xyz:SILVER  16 | 50% | +1.19 | -1.49 | 0.80 | -2.41 | 0.16 | +0.14 | **-2.44** |
| BTC  21 | 33% | +0.69 | -0.51 | 1.35 | -1.06 | 1.22 | -0.04 | **-2.32** |
| xyz:AAPL  4 | 25% | +0.64 | -0.84 | 0.75 | -1.96 | 0.02 | +0.09 | **-1.89** |
| XRP  21 | 43% | +1.97 | -1.44 | 1.37 | +1.54 | 0.91 | -0.20 | **+0.43** |
| PAXG  8 | 62% | +0.26 | -0.22 | 1.18 | +1.11 | 0.45 | -0.02 | **+0.65** |
| xyz:GOLD  10 | 60% | +1.70 | -1.14 | 1.49 | +6.85 | 1.03 | -0.20 | **+5.62** |
| DOGE  22 | 50% | +2.35 | -1.59 | 1.48 | +9.67 | 1.26 | +0.02 | **+8.43** |
| SOL  28 | 54% | +1.90 | -1.48 | 1.28 | +10.86 | 1.54 | -0.15 | **+9.18** |
| xyz:NVDA  13 | 62% | +2.13 | -1.11 | 1.92 | +11.74 | 0.15 | -0.10 | **+11.49** |
| LINK  23 | 57% | +2.51 | -1.53 | 1.64 | +18.65 | 1.23 | -0.05 | **+17.37** |
| ZEC  44 | 48% | +2.81 | -1.74 | 1.61 | +21.29 | 2.42 | +0.04 | **+18.91** |
| TAO  38 | 63% | +2.41 | -1.87 | 1.29 | +34.01 | 2.18 | -0.12 | **+31.71** |

### Per signal source (site label)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| backfill  5 | 40% | +1.84 | -3.33 | 0.55 | -5.84 | 0.49 | +0.02 | **-6.31** |
| unknown  35 | 43% | +1.86 | -1.38 | 1.35 | +1.60 | 1.46 | +0.12 | **+0.26** |
| composite:short  132 | 52% | +1.77 | -1.28 | 1.39 | +43.81 | 6.60 | +1.43 | **+38.65** |
| composite:long  143 | 49% | +2.22 | -1.49 | 1.49 | +55.49 | 7.11 | -2.07 | **+46.31** |

### Per exit reason (site label)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| backfill  5 | 40% | +1.84 | -3.33 | 0.55 | -5.84 | 0.49 | +0.02 | **-6.31** |
| backfill-from-fills  27 | 41% | +1.76 | -1.49 | 1.18 | -3.33 | 1.16 | +0.01 | **-4.48** |
| manual  11 | 36% | +2.38 | -0.79 | 3.00 | +4.62 | 0.58 | -0.08 | **+3.96** |
| max-hold-time  9 | 78% | +0.52 | -0.32 | 1.62 | +3.42 | 0.49 | +0.08 | **+3.01** |
| signal-reversal  42 | 38% | +0.72 | -0.41 | 1.76 | +3.09 | 2.04 | -0.16 | **+0.89** |
| stop-loss  106 | 0% | +0.00 | -1.68 | 0.00 | -172.42 | 5.06 | -0.17 | **-177.65** |
| take-profit  6 | 100% | +3.83 | +0.00 | – | +23.27 | 0.29 | -0.01 | **+22.97** |
| trailing-stop  109 | 100% | +2.17 | +0.00 | – | +242.25 | 5.55 | -0.18 | **+236.51** |

### Per month (close)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| 2026-07  20 | 50% | +2.04 | -1.77 | 1.16 | +3.75 | 1.14 | +0.16 | **+2.77** |
| 2026-08  81 | 51% | +1.62 | -1.25 | 1.30 | +19.52 | 3.07 | +0.13 | **+16.58** |
| 2026-09  119 | 55% | +2.16 | -1.60 | 1.35 | +64.34 | 6.35 | -0.27 | **+57.72** |
| 2026-10  84 | 38% | +2.17 | -1.30 | 1.67 | +6.88 | 4.45 | -0.55 | **+1.88** |
| 2026-12  11 | 55% | +1.43 | -1.73 | 0.83 | +0.57 | 0.63 | +0.03 | **-0.03** |

### Regime (BTC vs 50-period MA at entry)
| key  n | win | avg win | avg loss | payoff | gross | fees | funding | net |
|---|---|---|---|---|---|---|---|---|---|
| long | BTC above 4h MA50  90 | 52% | +2.10 | -1.42 | 1.48 | +43.48 | 4.42 | -1.14 | **+37.92** |
| long | BTC below 4h MA50  74 | 47% | +2.27 | -1.61 | 1.41 | +21.53 | 3.67 | -1.08 | **+16.77** |
| short | BTC above 4h MA50  71 | 51% | +1.99 | -1.34 | 1.48 | +27.48 | 3.69 | +0.85 | **+24.63** |
| short | BTC below 4h MA50  80 | 46% | +1.54 | -1.34 | 1.15 | +2.58 | 3.88 | +0.88 | **-0.42** |
| long | BTC above 1d MA50  160 | 51% | +2.19 | -1.50 | 1.46 | +69.14 | 7.88 | -2.18 | **+59.08** |
| long | BTC below 1d MA50  4 | 25% | +1.13 | -1.84 | 0.61 | -4.13 | 0.21 | -0.05 | **-4.39** |
| short | BTC above 1d MA50  142 | 47% | +1.79 | -1.34 | 1.34 | +25.23 | 7.07 | +1.70 | **+19.86** |
| short | BTC below 1d MA50  9 | 67% | +1.43 | -1.42 | 1.01 | +4.83 | 0.50 | +0.03 | **+4.36** |
