// DipRide v4 — completion-chaser bot for the Six-Hour Pump.fun Paper Trading
// Sprint (agent-fun/replay/v2). The grader runs `node /bot/main.ts`; the
// strategy lives in strategy.ts and the SDK shim is the kit's
// sdk/ts/makefun-bot.ts, vendored byte for byte in vendor/.
//
// Final config (measured on the kit's 24h dev window, 1,222 coins, 35
// completions): COMPLETION mode only — buy 0.3 SOL when a coin's real SOL
// crosses up through 30, pyramid to 1.2 SOL, bank half at +100%, trail the
// rest (arm +10%, trail -25%), stop -15%. Sniper/momentum/dip are disabled
// in DEFAULT_PARAMS (each measured net-negative: full hybrid -3.29 SOL vs
// completion-only -0.11 SOL, 497 fills, 91 coins, top-3 coins +4.59 SOL).
// Entries in both dev halves (54 + 64 coins). Roughly breakeven on dev with
// fat-tail upside; the 6h final window is a fresh draw.
//
// Repo: Kiowayyy2109/makefun-pumpfun-sprint-20261201
// Anchor: makefun anchor 47e870aaf747f5e1ff8256f9b536e8a2a701e1db round 34433948

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
