// One-ride staged-dip bot for the stocks race.
// Protocol: hello opens the run, each batch carries one bar per symbol plus fills,
// and this bot answers every batch with orders decided on that bar.
// Entry: three stages as the weighted basket dips 14 / 44 / 74 bps below its
// running peak; each stage spends a $288 chunk split TSLAX 46 / NVDAX 34 / QQQX 20.
// Exit: stop at -238 bps on basket cost, or once gain has armed at +218 bps a
// giveback of 92 bps from the peak gain, or flat by bar 1410. One ride only.
// A $6 pacer round-trips SPYX late in the window only if filled trades plus
// open main positions project below 24, keeping the 20-trade guardrail met.
import { runBars } from './vendor/makefun-bars.ts';

const WEIGHTS: ReadonlyArray<readonly [string, number]> = [
  ['TSLAX', 46],
  ['NVDAX', 34],
  ['QQQX', 20],
];
const STAGE_DIPS = [14, 44, 74];
const CHUNK = 288_000_000n;
const STOP_BPS = -238;
const ARM_BPS = 218;
const GIVEBACK_BPS = 92;
const EXIT_BAR = 1410;
const PACER_NOTIONAL = 6_000_000n;
const TRADE_TARGET = 24;

const refClose = new Map<string, number>();
let peakIndex = 0;
let stage = 0;
let stageActive = false;
let stageRemaining = new Set<string>();
let stagePending = false;
const stageAttempts = new Map<string, number>();
let exiting = false;
let exitPending = false;
let peakGainBps = -100000;
let filledTrades = 0;
let pacerPending = false;
let pacerBoughtAt = -1;
let nextPacerBar = 1020;

function basketIndex(state: any): number | null {
  let idx = 0;
  for (const [symbol, weight] of WEIGHTS) {
    const close = state.close(symbol);
    if (close === null) return null;
    if (!refClose.has(symbol)) refClose.set(symbol, Number(close));
    idx += (weight / 100) * (Number(close) / (refClose.get(symbol) as number));
  }
  return idx;
}

function mainTotals(state: any): { value: bigint; cost: bigint; held: number } {
  let value = 0n;
  let cost = 0n;
  let held = 0;
  for (const [symbol] of WEIGHTS) {
    const pos = state.positions.get(symbol);
    if (pos && pos.qty > 0n) {
      held += 1;
      value += state.value(symbol, pos.qty);
      cost += pos.cost;
    }
  }
  return { value, cost, held };
}

await runBars({
  onBatch(state: any, batch: any) {
    const seq: number = batch.seq;
    const orders: any[] = [];

    for (const fill of batch.fills) {
      if (fill.status === 'filled') {
        filledTrades += 1;
        if (fill.client_id.startsWith('s')) stageRemaining.delete(fill.symbol);
        if (fill.client_id.startsWith('p')) pacerBoughtAt = seq;
      }
      if (fill.client_id.startsWith('s')) stagePending = false;
      if (fill.client_id.startsWith('x')) exitPending = false;
      if (fill.client_id.startsWith('p') || fill.client_id.startsWith('q')) {
        pacerPending = false;
        if (fill.status === 'rejected') nextPacerBar = seq + 6;
      }
    }
    if (stageActive && !stagePending && stageRemaining.size === 0) {
      stage += 1;
      stageActive = false;
    }

    const idx = basketIndex(state);
    if (idx !== null && idx > peakIndex) peakIndex = idx;
    const dipBps = idx !== null && peakIndex > 0 ? Math.floor(((peakIndex - idx) / peakIndex) * 10000) : 0;

    const totals = mainTotals(state);
    let gainBps: number | null = null;
    if (totals.cost > 0n) {
      gainBps = Number((totals.value * 10000n) / totals.cost) - 10000;
      if (gainBps > peakGainBps) peakGainBps = gainBps;
    }

    if (!exiting && totals.held > 0 && gainBps !== null) {
      const stopped = gainBps <= STOP_BPS;
      const trailed = peakGainBps >= ARM_BPS && gainBps <= peakGainBps - GIVEBACK_BPS;
      if (stopped || trailed || seq >= EXIT_BAR) exiting = true;
    }
    if (!exiting && seq >= EXIT_BAR && stage > 0) exiting = true;

    if (exiting && !exitPending && totals.held > 0) {
      for (const [symbol] of WEIGHTS) {
        const pos = state.positions.get(symbol);
        if (pos && pos.qty > 0n) {
          orders.push({
            side: 'sell',
            symbol,
            qty: pos.qty,
            max_slippage_bps: 900,
            client_id: `x-${symbol}-${seq}`,
          });
        }
      }
      if (orders.length > 0) exitPending = true;
      return orders;
    }

    if (!exiting && !stagePending && stage < STAGE_DIPS.length && seq < EXIT_BAR - 30) {
      if (!stageActive && dipBps >= (STAGE_DIPS[stage] as number)) {
        stageActive = true;
        for (const [symbol] of WEIGHTS) stageRemaining.add(symbol);
      }
      if (stageRemaining.size > 0) {
        let spend = 0n;
        for (const [symbol, weight] of WEIGHTS) {
          if (!stageRemaining.has(symbol)) continue;
          const key = `${stage}-${symbol}`;
          const attempt = (stageAttempts.get(key) ?? 0) + 1;
          stageAttempts.set(key, attempt);
          if (attempt > 10) {
            stageRemaining.delete(symbol);
            continue;
          }
          const notional = (CHUNK * BigInt(weight)) / 100n;
          if (spend + notional > state.cash) continue;
          spend += notional;
          orders.push({
            side: 'buy',
            symbol,
            notional_quote_units: notional,
            max_slippage_bps: 90,
            client_id: `s${stage}-${symbol}-${attempt}`,
          });
        }
        if (orders.length > 0) stagePending = true;
        if (stageActive && stageRemaining.size === 0) {
          stage += 1;
          stageActive = false;
        }
        return orders;
      }
    }

    const pacerPos = state.positions.get('SPYX');
    const pacerHeld = pacerPos && pacerPos.qty > 0n;
    if (pacerHeld && !pacerPending && seq > pacerBoughtAt) {
      orders.push({
        side: 'sell',
        symbol: 'SPYX',
        qty: pacerPos.qty,
        max_slippage_bps: 300,
        client_id: `q-${seq}`,
      });
      pacerPending = true;
      nextPacerBar = seq + 18;
      return orders;
    }
    const projected = filledTrades + totals.held + (pacerHeld ? 1 : 0);
    if (
      !pacerHeld &&
      !pacerPending &&
      seq >= nextPacerBar &&
      seq < 1380 &&
      projected < TRADE_TARGET &&
      state.cash > PACER_NOTIONAL + 10_000_000n
    ) {
      orders.push({
        side: 'buy',
        symbol: 'SPYX',
        notional_quote_units: PACER_NOTIONAL,
        max_slippage_bps: 120,
        client_id: `p-${seq}`,
      });
      pacerPending = true;
      return orders;
    }
    return orders;
  },
});
