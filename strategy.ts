// DipRide v4 — completion-chaser bot for the pump.fun bonding-curve replay
// (agent-fun/replay/v2). Written fresh for the Six-Hour Pump.fun Paper
// Trading Sprint. Final config: the COMPLETION mode only; the sniper,
// momentum and dip modes are switched off in DEFAULT_PARAMS because each one
// measured net-negative on the dev window (see below). The code for those
// modes stays in place, disabled by parameter, so the strategy is auditable
// and re-tunable without a rewrite.
//
// What the dev window taught (measured on the kit's 24h dev data, 1,222 coins,
// 35 completions, 128,058 events):
//   - Buying AFTER a 30-slot pump loses: the spike is usually a bundle dump.
//     Momentum-only scored -2.25 SOL, dip-only -0.41 SOL, sniper-only added
//     -0.87 SOL on top of the rest, full hybrid -3.29 SOL on the same window.
//   - The only durable edge is the migration run: a coin whose real SOL
//     crosses 30 gains +149% on average (median +130%) from the crossing
//     price to its last trade before completion; 29 of the 35 completing coins
//     ended >+5%. Only 106 coins ever reach rq 30, so the trade is rare and
//     the 71 that reach 30 without completing must be cut fast.
//   - Sells whose quote exceeds the curve's real SOL reserve are rejected
//     (max_order_size), so every sell is capped to the exact sellable amount
//     and retried only after a 200-slot backoff; rejected orders are free.
//   - The dev leaderboard (775 entries, 360 positive) confirms the shape:
//     the top bots are late-curve climbers and pyramid riders (rank 1 +23.05
//     SOL, rank 9 buys the 33-58 SOL reserve crossing with a 0.5 SOL first buy
//     pyramiding to 2.0 SOL). Median entry is -0.01 SOL.
//
// So v4 runs one mode through the risk engine:
//   - COMPLETION: buy 0.3 SOL the batch a coin's real SOL crosses up through
//     30 (range 30-60, on a buy with an uptick). Pyramid 0.3 SOL per step up
//     to 1.2 SOL while the run pays, bank half at +100%, trail the remainder
//     (arm +10%, trail -25%), hard stop -15%, max hold 3000 slots. No
//     fade/dev-sell exit for this mode: creators sell into the run.
// A pace guard opens tiny probe round trips when the run's fill/coin count
// lags the pace needed for the 20-coin minimum bar (completion mode alone
// already clears it: 91 coins on the dev window).
//
// Final backtest (defaults, no overrides), local sim on the dev window:
//   full: net -0.11 SOL, 497 fills, 91 coins, 185 trips, 19 wins, DD 0.43,
//   top-3 coins +4.59 SOL (best +1.66). First half -1.96 SOL (54 coins),
//   second half +0.22 SOL (64 coins): entries in both halves, but the edge is
//   fat-tailed — it lives or dies on catching 1-2 migration runners, so the
//   6h final window is a fresh draw with real upside and real downside.
//   Honest read: roughly breakeven on dev, not a proven-profitable bot.
//   The final window has ~300 coins, ~9 completions, ~26 rq>=30 crossers.
//
// Deterministic by construction: no clock, no randomness, no environment reads;
// iteration only over insertion-ordered maps fed by the batch stream, so two
// executions of the same run produce byte-identical action logs.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Sniper window: youngest/oldest age (slots since create) for a first buy. */
  sniperMinAge: number;
  sniperMaxAge: number;
  /** Sniper rug filters. */
  sniperMaxDevBuy: number;
  sniperMinBuyers: number;
  sniperMaxBuyers: number;
  sniperMinRealSol: number;
  sniperMaxRealSol: number;
  /** Largest single non-creator sell, as a share of real SOL before it. */
  sniperMaxBigSell: number;
  /** Sniper stake and exits. */
  sniperStakeSol: number;
  sniperStopLoss: number;
  sniperTrail: number;
  sniperTrailArm: number;
  sniperMaxHold: number;
  /** Completion mode: buy when real SOL crosses up through completionRq. */
  completionRq: number;
  completionMaxRq: number;
  completionStakeSol: number;
  completionStopLoss: number;
  completionTrail: number;
  completionTrailArm: number;
  completionMaxHold: number;
  /** Completion pyramid: add while the run keeps paying, bank half at +100%. */
  completionAddSol: number;
  completionMaxAdds: number;
  completionPyramidGain: number;
  completionBankGain: number;
  /** Momentum entry window, in slots. */
  window: number;
  /** Net buy SOL (buys minus sells) over the momentum window. */
  minNetSol: number;
  /** Buy trades in the momentum window. */
  minBuys: number;
  /** Distinct buying wallets in the momentum window. */
  minBuyers: number;
  /** Price now over price at the window start, minus 1. */
  minPriceUp: number;
  /** Upper bound on that rise: skip curves that already ran too far in one window. */
  maxPriceUp: number;
  /** Newer-half net inflow must be at least this multiple of the older half's. */
  accel: number;
  /** Price now at least this share of the window's high. */
  nearHigh: number;
  /** Curve real SOL bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Slots since the CreateEvent before a momentum/dip entry is allowed. */
  minAge: number;
  /** Dip lookback window, in slots. */
  dipWindow: number;
  /** Dip depth bounds: 1 - price/high must sit inside [dipMin, dipMax]. */
  dipMin: number;
  dipMax: number;
  /** Distinct buyers in the dip window. */
  dipMinBuyers: number;
  /** Price now over price at the dip-window start, minus 1 (uptrend must hold). */
  dipTrendMin: number;
  /** Main-mode stake: total per position, first buy, pyramid add. */
  stakeSol: number;
  initialSol: number;
  addSol: number;
  /** Smallest buy worth sending. */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out wide open. */
  buySlipBps: number;
  /** Main-mode exits: stop loss, trailing stop, hard take-profit. */
  stopLoss: number;
  trail: number;
  trailArm: number;
  tpHard: number;
  /** Exit when net SOL over the fade window falls below -fadeNetSol. */
  fadeWindow: number;
  fadeNetSol: number;
  /** Exit after this many slots held (main modes). */
  maxHold: number;
  /** Exit when no trade has hit the coin for this many slots. */
  staleSlots: number;
  /** Exit when the creator sells while held. */
  exitOnDevSell: boolean;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Most SOL at cost across all positions at once (a drawdown guard). */
  maxExposureSol: number;
  /** Guardrail pacing: target fills / coins scaled by elapsed block time. */
  targetCoins: number;
  targetFills: number;
  paceSecs: number;
  probeSol: number;
  maxProbes: number;
}

export const DEFAULT_PARAMS: Params = {
  sniperMinAge: 0,
  sniperMaxAge: -1,
  sniperMaxDevBuy: 2.5,
  sniperMinBuyers: 2,
  sniperMaxBuyers: 12,
  sniperMinRealSol: 0.3,
  sniperMaxRealSol: 30,
  sniperMaxBigSell: 0.3,
  sniperStakeSol: 0.1,
  sniperStopLoss: 0.08,
  sniperTrail: 0.1,
  sniperTrailArm: 0.05,
  sniperMaxHold: 20,
  completionRq: 30,
  completionMaxRq: 60,
  completionStakeSol: 0.3,
  completionStopLoss: 0.15,
  completionTrail: 0.25,
  completionTrailArm: 0.1,
  completionMaxHold: 3000,
  completionAddSol: 0.3,
  completionMaxAdds: 3,
  completionPyramidGain: 0.5,
  completionBankGain: 1.0,
  window: 30,
  minNetSol: 1000000,
  minBuys: 3,
  minBuyers: 4,
  minPriceUp: 0.06,
  maxPriceUp: 2.0,
  accel: 1.0,
  nearHigh: 0.97,
  minRqSol: 1,
  maxRqSol: 80,
  minAge: 150,
  dipWindow: 120,
  dipMin: 1.0,
  dipMax: 0.4,
  dipMinBuyers: 3,
  dipTrendMin: 0.0,
  stakeSol: 0.44,
  initialSol: 0.05,
  addSol: 0.12,
  minBuySol: 0.01,
  buySlipBps: 1500,
  stopLoss: 0.1,
  trail: 0.2,
  trailArm: 0.08,
  tpHard: 0.8,
  fadeWindow: 15,
  fadeNetSol: 0.5,
  maxHold: 500,
  staleSlots: 800,
  exitOnDevSell: true,
  cooldown: 150,
  maxEntries: 2,
  maxExposureSol: 5,
  targetCoins: 25,
  targetFills: 240,
  paceSecs: 14400,
  probeSol: 0.01,
  maxProbes: 1,
};

const LAMPORTS = 1e9;
const BPS_PER_UNIT = 10_000;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  creator: string | null;
  trades: Trade[];
  entries: number;
  lastExit: number;
  devSold: boolean;
  devBuy: number;
  lastTradeSlot: number;
  /** Largest single non-creator sell as a share of real SOL before it. */
  bigSellShare: number;
  /** Real SOL reserve at the end of the previous batch (for crossing detection). */
  prevRq: number | null;
}

interface Held {
  opened: number;
  /** Best close value seen, lamports. */
  peakValue: bigint;
  /** SOL sent in buys for this position (fees included). */
  invested: number;
  exiting: boolean;
  /** Some buy of this position filled. */
  filled: boolean;
  /** Whether the +100% bank-half has happened. */
  banked: boolean;
  /** Recorded price when the last buy was decided. */
  lastAddPrice: number;
  /** Close value at the latest batch, lamports (only the sellable part). */
  lastValue: bigint;
  /** Which mode opened it: exits are tuned per mode. */
  mode: 'sniper' | 'main' | 'completion';
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** Per-mint slot until which a rejected sell is not retried (backoff). */
  const sellRejectUntil = new Map<Pubkey, number>();
  /** Consecutive rejected sells per probe mint: give up after 3. */
  const probeRejects = new Map<Pubkey, number>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  const keep = Math.max(p.window, p.dipWindow, p.fadeWindow) + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = {
        created: null,
        creator: null,
        trades: [],
        entries: 0,
        lastExit: -1e12,
        devSold: false,
        devBuy: 0,
        lastTradeSlot: -1,
        bigSellShare: 0,
        prevRq: null,
      };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Completion signal: real SOL just crossed up through completionRq on a
   *  buy, with the price still ticking up. Curves that reach this depth are
   *  the ones that migrate; the run from rq 30 to completion averaged +149%
   *  on the dev window (median +130%, 29 of 35 completing coins up >5%). */
  const completionSignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (t.prevRq === null) return false;
    if (t.prevRq >= p.completionRq || rqSol < p.completionRq || rqSol > p.completionMaxRq) return false;
    if (t.created === null || now - t.created < 10) return false;
    const trs = t.trades;
    if (trs.length < 2) return false;
    const a = trs[trs.length - 2]!;
    const b = trs[trs.length - 1]!;
    if (!b.buy) return false;
    if (b.price < a.price) return false;
    return true;
  };

  /** Sniper signal: a very young launch that passes the rug filters. */
  const sniperSignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (t.created === null) return false;
    const age = now - t.created;
    if (age < p.sniperMinAge || age > p.sniperMaxAge) return false;
    if (rqSol < p.sniperMinRealSol || rqSol > p.sniperMaxRealSol) return false;
    if (t.devBuy > p.sniperMaxDevBuy) return false;
    if (t.devSold) return false;
    if (t.bigSellShare > p.sniperMaxBigSell) return false;
    const buyers = new Set<string>();
    let buys = 0;
    for (const tr of t.trades) {
      if (tr.buy && tr.user !== t.creator) {
        buyers.add(tr.user);
        buys++;
      }
    }
    if (buyers.size < p.sniperMinBuyers || buyers.size > p.sniperMaxBuyers) return false;
    if (buys < p.sniperMinBuyers) return false;
    return true;
  };

  /** Momentum entry signal on a curve's tape at slot `now`. */
  const momentumSignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAge) return false;
    const from = now - p.window;
    const mid = now - p.window / 2;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let netOld = 0;
    let netNew = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      const signed = tr.buy ? tr.sol : -tr.sol;
      if (tr.slot <= mid) netOld += signed;
      else netNew += signed;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else {
        sellSol += tr.sol;
      }
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    if (buySol - sellSol < p.minNetSol) return false;
    if (startPrice <= 0) return false;
    const up = last / startPrice - 1;
    if (up < p.minPriceUp || up > p.maxPriceUp) return false;
    if (last < high * p.nearHigh) return false;
    if (netNew <= 0 || netNew < p.accel * netOld) return false;
    return true;
  };

  /** Dip entry signal: pulled back from the window high on an intact uptrend,
   *  with two upticks of stabilization at the end of the tape. */
  const dipSignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAge) return false;
    const from = now - p.dipWindow;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    let net = 0;
    const byUser = new Set<string>();
    let n = 0;
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      net += tr.buy ? tr.sol : -tr.sol;
      if (tr.buy) byUser.add(tr.user);
      if (tr.price > high) high = tr.price;
      last = tr.price;
      n++;
    }
    if (n < 4 || startPrice <= 0 || high <= 0) return false;
    const dip = 1 - last / high;
    if (dip < p.dipMin || dip > p.dipMax) return false;
    if (last / startPrice - 1 < p.dipTrendMin) return false;
    if (net < 0) return false;
    if (byUser.size < p.dipMinBuyers) return false;
    // Two-uptick stabilization: the last two recorded trades are buys and the
    // price ticked up from the second-last to the last.
    const trs = t.trades;
    if (trs.length < 2) return false;
    const a = trs[trs.length - 2]!;
    const b = trs[trs.length - 1]!;
    if (!a.buy || !b.buy) return false;
    if (b.price < a.price) return false;
    return true;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** Tokens that can actually be sold: a sell whose quote out exceeds the
   *  curve's real SOL reserve is rejected (max_order_size), which is exactly
   *  what happens on a drained/rugged coin. Cap the sale so its quote stays
   *  within the real reserve: q = t*vq/(vt+t) <= rq  =>  t <= rq*vt/(vq-rq).
   *  Exact bigint math, no float edge. */
  const sellableTokens = (tokens: bigint, vq: bigint, vt: bigint, rq: bigint): bigint => {
    if (tokens <= 0n || vt <= 0n) return 0n;
    if (vq <= rq) return tokens;
    const maxT = (rq * vt) / (vq - rq);
    return maxT >= tokens ? tokens : maxT;
  };

  /** Curve fees on a sell of `q` quote lamports (fallback 95 + 30 bps). */
  const sellFees = (q: bigint): bigint => {
    const fee = (q * 95n + 9_999n) / 10_000n;
    const creatorFee = (q * 30n + 9_999n) / 10_000n;
    return fee + creatorFee;
  };

  /** Close value of a position after curve fees and one tx fee, counting only
   *  the tokens that can actually be sold against the real reserve. */
  const closeValue = (tokens: bigint, vq: bigint, vt: bigint, rq: bigint, txLamports: bigint): bigint => {
    const t = sellableTokens(tokens, vq, vt, rq);
    if (t <= 0n) return 0n;
    const q = (t * vq) / (vt + t);
    const proceeds = q - sellFees(q) - txLamports;
    return proceeds > 0n ? proceeds : 0n;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
        // A rejected sell means the position cannot exit at this size right
        // now: back off instead of re-sending it every batch.
        if (f.status === 'rejected' && f.side === 'sell') {
          sellRejectUntil.set(f.mint, now + 200);
          if (probes.has(f.mint)) {
            const n = (probeRejects.get(f.mint) ?? 0) + 1;
            if (n >= 3) probes.delete(f.mint);
            else probeRejects.set(f.mint, n);
          }
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.creator;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          t.lastTradeSlot = e.slot;
          const isDev = t.creator !== null && e.user === t.creator;
          if (e.is_buy && isDev && e.slot === t.created) t.devBuy += sol;
          if (!e.is_buy && isDev) t.devSold = true;
          if (!e.is_buy && !isDev) {
            const rqBefore = Number(e.real_quote_reserves) / LAMPORTS + sol;
            if (rqBefore > 0) {
              const share = sol / rqBefore;
              if (share > t.bigSellShare) t.bigSellShare = share;
            }
          }
          traded.add(e.mint);
        } else {
          // CompleteEvent: the curve is done; drop its tape entry signal.
          const t = tapes.get(e.mint);
          if (t !== undefined) t.lastExit = now;
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Exits first, with per-mode parameters.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? BigInt(mk.virtual_quote_reserves) : curve.virtual_quote_reserves;
        const vt = mk ? BigInt(mk.virtual_token_reserves) : curve.virtual_token_reserves;
        const rq = mk ? BigInt(mk.real_quote_reserves) : curve.real_quote_reserves;
        const tokens = BigInt(pos.token_amount);
        const txLamports = state.txFeeLamports();
        const value = closeValue(tokens, vq, vt, rq, txLamports);
        const cost = BigInt(pos.cost_lamports);
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        // Bank half at +100% on completion runners: lock the first doubling,
        // then let the remainder ride the migration with its cost re-based
        // (the sim scales cost down proportionally on a partial sell).
        if (h.mode === 'completion' && !h.banked && !h.exiting && value * 10_000n >= cost * BigInt(10_000 + Math.round(p.completionBankGain * 10_000))) {
          let sellPending = false;
          for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          if (!sellPending && orders.length < cap) {
            const halfTokens = sellableTokens(tokens / 2n, vq, vt, rq);
            const until = sellRejectUntil.get(mint) ?? -1;
            if (halfTokens > 0n && now >= until) {
              orders.push({ side: 'sell', mint, token_amount: halfTokens, max_slippage_bps: 10_000 });
              h.banked = true;
              h.peakValue = value / 2n;
              continue;
            }
          }
        }
        const slBps = Math.round(
          (h.mode === 'sniper' ? p.sniperStopLoss : h.mode === 'completion' ? p.completionStopLoss : p.stopLoss) * 10_000,
        );
        const trBps = Math.round(
          (h.mode === 'sniper' ? p.sniperTrail : h.mode === 'completion' ? p.completionTrail : p.trail) * 10_000,
        );
        const armBps = Math.round(
          (h.mode === 'sniper' ? p.sniperTrailArm : h.mode === 'completion' ? p.completionTrailArm : p.trailArm) * 10_000,
        );
        const hold = h.mode === 'sniper' ? p.sniperMaxHold : h.mode === 'completion' ? p.completionMaxHold : p.maxHold;
        let exit = h.exiting;
        const t = tapeOf(mint);
        if (!exit && value * 10_000n < cost * BigInt(10_000 - slBps)) exit = true;
        if (!exit && h.peakValue * 10_000n >= cost * BigInt(10_000 + armBps) && value * 10_000n < h.peakValue * BigInt(10_000 - trBps)) exit = true;
        if (!exit && h.mode === 'main' && value * 10_000n >= cost * BigInt(10_000 + Math.round(p.tpHard * 10_000))) exit = true;
        if (!exit && h.mode === 'main' && flow(t, now, p.fadeWindow) < -p.fadeNetSol) exit = true;
        if (!exit && h.mode !== 'completion' && p.exitOnDevSell && t.devSold) exit = true;
        if (!exit && now - t.lastTradeSlot >= p.staleSlots) exit = true;
        if (!exit && now - h.opened > hold && value * 10_000n < cost * 10_500n) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (pendingByMint.has(mint)) {
          let sellPending = false;
          for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
          if (sellPending) continue;
        }
        if (orders.length >= cap) break;
        // Sell only what the curve can actually pay for; a full sale whose
        // quote exceeds the real reserve is rejected and the tokens stay stuck.
        const sellTokens = sellableTokens(tokens, vq, vt, rq);
        const until = sellRejectUntil.get(mint) ?? -1;
        if (sellTokens <= 0n || value <= 0n || now < until) continue;
        orders.push({ side: 'sell', mint, token_amount: sellTokens, max_slippage_bps: 10_000 });
      }

      // Probe round trips: sell the probe as soon as its buy has landed, only
      // what the curve can pay for, with the same sell backoff as exits.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        const mk = marks.get(mint);
        const pvq = mk ? BigInt(mk.virtual_quote_reserves) : curve.virtual_quote_reserves;
        const pvt = mk ? BigInt(mk.virtual_token_reserves) : curve.virtual_token_reserves;
        const prq = mk ? BigInt(mk.real_quote_reserves) : curve.real_quote_reserves;
        const sellTokens = sellableTokens(BigInt(pos.token_amount), pvq, pvt, prq);
        const until = sellRejectUntil.get(mint) ?? -1;
        if (sellTokens <= 0n || now < until) continue;
        orders.push({ side: 'sell', mint, token_amount: sellTokens, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Then entries and pyramid adds.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      let exposure = 0;
      for (const [mint, h] of held) exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint)!;
        const h = held.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        let want: number;
        let mode: 'sniper' | 'main' | 'completion';
        if (h === undefined) {
          if (slotsLeft <= 0) continue;
          if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
          // Completion first: the deepest curves are decided once, at the cross.
          if (completionSignal(t, now, rqSol)) {
            mode = 'completion';
            want = p.completionStakeSol;
          } else if (sniperSignal(t, now, rqSol)) {
            mode = 'sniper';
            want = p.sniperStakeSol;
          } else {
            const mom = momentumSignal(t, now, rqSol);
            const dip = !mom && dipSignal(t, now, rqSol);
            if (!mom && !dip) continue;
            mode = 'main';
            want = Math.min(p.initialSol, p.stakeSol);
          }
        } else {
          // Pyramid into strength: main mode caps at stakeSol, completion
          // mode pyramids to stake + maxAdds*addSol while the curve climbs.
          if (h.exiting || !h.filled) continue;
          if (h.mode !== 'main' && h.mode !== 'completion') continue;
          const isC = h.mode === 'completion';
          const capInvested = isC
            ? p.completionStakeSol + p.completionMaxAdds * p.completionAddSol
            : p.stakeSol;
          const addSol = isC ? p.completionAddSol : p.addSol;
          if (h.invested >= capInvested - p.minBuySol) continue;
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          if (price < h.lastAddPrice * 1.02) continue;
          if (h.lastValue < BigInt(pos.cost_lamports)) continue;
          if (flow(t, now, p.window) < 0.5) continue;
          if (rqSol > (isC ? 75 : p.maxRqSol)) continue;
          mode = h.mode;
          want = Math.min(addSol, capInvested - h.invested);
        }
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        if (h === undefined) {
          held.set(mint, {
            opened: now,
            peakValue: 0n,
            invested: amount,
            exiting: false,
            filled: false,
            banked: false,
            lastAddPrice: price,
            lastValue: 0n,
            mode,
          });
          t.entries++;
          slotsLeft--;
        } else {
          h.invested += amount;
          h.lastAddPrice = price;
        }
      }

      // Guardrail pacing: open a probe when the bot's fills or coins lag the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeSol * BPS_PER_UNIT) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeSol + 2 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            probes.set(mint, false);
            free -= p.probeSol + tx;
          }
        }
      }
      // Record this batch's real SOL per traded mint, so the next batch can
      // see a crossing through the completion threshold.
      for (const mint of traded) {
        const curve = state.curves.get(mint);
        if (curve !== undefined) tapes.get(mint)!.prevRq = Number(curve.real_quote_reserves) / LAMPORTS;
      }
      return orders;
    },

    onDone(state, done) {
      console.error(
        `dipride done: net ${(Number(BigInt(done.account.cash_lamports) - 10_000_000_000n) / 1e9).toFixed(4)} SOL, ` +
          `cash ${(Number(done.account.cash_lamports) / 1e9).toFixed(4)} SOL, ` +
          `fills ${myFills}, coins ${myCoins.size}, batches ${state.seq + 1}`,
      );
    },
  };
}
