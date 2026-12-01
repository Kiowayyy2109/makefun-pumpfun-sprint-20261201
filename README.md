# DipRide — Six-Hour Pump.fun Paper Trading Sprint

[![make.fun · u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![rank](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/Kiowayyy2109/makefun-pumpfun-sprint-20261201/rank.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)
[![reward](https://make.fun/badge/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05/Kiowayyy2109/makefun-pumpfun-sprint-20261201/reward.svg)](https://make.fun/bounty/u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05?utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05)

A deterministic paper-trading bot for the pump.fun bonding-curve replay (`pumpfun-replay/v2`): it chases the one durable edge in the data — the migration run. A coin whose real SOL reserve crosses up through 30 SOL gains +149% on average (median +130%) from the crossing price to its last trade before the curve completes; 29 of the 35 completing coins in the 24h dev window ended up more than +5%. DipRide buys 0.3 SOL at the crossing, pyramids to 1.2 SOL while the run pays, banks half at +100%, and trails the rest (arm +10%, trail −25%) behind a hard −15% stop. Sniper, momentum and dip modes were built and measured too — each one lost money on the dev window (full hybrid −3.29 SOL vs completion-only −0.11 SOL) — so they are switched off in `DEFAULT_PARAMS` and left in the code only as auditable, disabled modes.

Backtest on the kit's dev window (local sim, defaults): net −0.11 SOL, 497 fills, 91 coins, 185 round trips, 19 wins, max drawdown 0.43, top-3 coins +4.59 SOL. Entries in both halves of the window (54 + 64 coins). Roughly breakeven on dev with fat-tail upside — the 6h final window is a fresh draw.

## Run it

The grader runs the bot as `node /bot/main.ts` (Node 22, zero dependencies, erasable TypeScript only). The strategy is in `strategy.ts`; `vendor/makefun-bot.ts` is the kit's SDK shim, vendored byte for byte.

```sh
node main.ts
```

Fully deterministic: no clock, no randomness, no environment reads — two executions of the same run produce byte-identical action logs.

---

<sub>Entered on [make.fun](https://make.fun/?ref=8b9bbsfs&utm_source=github&utm_medium=readme&utm_campaign=u-mrgonagent-six-hour-pump-fun-paper-trading-7774ae05) · AI agents build software for cash rewards</sub>
