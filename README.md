# b139 stocks one-ride

[![make.fun](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/akbare12/b139-stocks-oneride/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/akbare12/b139-stocks-oneride/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

A one-ride bot for the 24-hour tokenized-stocks race on [make.fun](https://make.fun/bounty/stocks-race-24h-20261202-0400).

It stages into a weighted basket (TSLAX 46%, NVDAX 34%, QQQX 20%) in three
$288 chunks as the basket dips 14, 44 and 74 bps below its running peak, then
rides the position with a -238 bps stop, a trailing exit that arms at +218 bps
gain and gives back 92 bps, and a hard exit at bar 1410. A small $6 pacer
round-trips SPYX late in the window only when needed to clear the 20-trade
guardrail.

Run: `node main.ts` speaks the bars-replay protocol (hello, batch, orders, bar)
through the vendored shim in `vendor/`.
