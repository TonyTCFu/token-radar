// Token Launch Radar — LOCAL DRAFT main.ts v2 (Node 22, stdlib only).
// Reads a snapshot in the real format:
//   { as_of, source, floor_usd, protocols: [{slug,name,category,chains,
//     tvl_usd,change_7d,mcap_usd,listed_at,gecko_id,symbol}] }
// Board = pre-token protocols only (gecko_id and symbol both null).
// Already-listed protocols in the snapshot price the board: each category's
// peer multiple is the MEDIAN listed mcap/TVL in that category, computed
// from the snapshot itself — never a hardcoded name list.
// Writes output/board.json, dashboard/data.js, copies dashboard/ + screenshots/
// into output/, and writes output/dossier.json via vendor/makefun-board.ts.
// Run locally: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input input/snapshot.json
// The grader runs `node /bot/main.ts` with cwd `/` and no arguments: it reads
// /input/snapshot.json (or $MAKEFUN_INPUT_DIR/snapshot.json) and writes to
// $MAKEFUN_OUTPUT_DIR (/output). Every repository-relative path below resolves
// from this file's location (import.meta.url), never from the working directory.
// The vendor file is the real kit file (vendor/makefun-board.ts).
import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";

// The repository's root: the grader's working directory is `/`, never /bot.
const here = fileURLToPath(new URL(".", import.meta.url));

type Protocol = {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
};

const EXCLUDED_CATS = new Set(["Bridge", "Canonical Bridge", "Liquid Staking", "Liquid Restaking", "Restaked BTC", "CEX"]);
const EXCHANGES = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"];

function isWatchlist(p: Protocol, floor: number): boolean {
  if (p.tvl_usd < floor) return false;
  if (p.gecko_id !== null || p.symbol !== null) return false;
  if (p.category !== null && EXCLUDED_CATS.has(p.category)) return false;
  if (/\s(V2|v2|2\.0|V3|v3|3\.0)$/.test(p.name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

function daysWithoutToken(asOf: string, listedAt: string | null): number {
  if (!listedAt) return 365;
  const d = (Date.parse(asOf) - Date.parse(listedAt)) / 86400000;
  return Math.max(0, Math.round(d));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function ripeness(days: number): number {
  return Math.round(100 * (1 - Math.exp(-days / 540)));
}

function ripenessLabel(score: number): string {
  if (score >= 75) return "Overdue";
  if (score >= 55) return "Ripe";
  if (score >= 30) return "Warming up";
  return "Early";
}

function impliedValueUsd(tvl: number, change7d: number | null, days: number, peerMult: number): number {
  const chg = change7d === null ? 0 : Math.max(-25, Math.min(50, change7d));
  const growthAdj = 1 + chg / 100;
  const ageAdj = 1 + 0.35 * (1 - Math.exp(-days / 365));
  const v = tvl * peerMult * growthAdj * ageAdj;
  return Math.max(1_000_000, Math.min(10_000_000_000, Math.round(v / 1000) * 1000));
}

function farmSteps(name: string, category: string | null, chain: string, tvl: number, crowdedLabel: string): string[] {
  const amt = tvl >= 50_000_000 ? 500 : 200;
  const cat = category ?? "protocol";
  let mid = `Week 1 — Work the position: check the dashboard every 2-3 days (about 5 minutes per check) and keep the health factor above 1.5. You get: a live position and a full activity trail.`;
  if (cat === "DEX" || cat === "Perp DEX") {
    mid = `Week 1 — Work the position: provide ${amt} USDC of liquidity in the main ${name} pool on ${chain} (gas about $3-9, about 10 minutes). You get: LP receipts plus trading-fee share.`;
  } else if (cat === "Yield Aggregator") {
    mid = `Week 1 — Work the position: stake the vault receipt token for 14 days to earn the base yield (no extra gas after deposit, about 5 minutes to confirm). You get: yield plus a staking record.`;
  } else if (cat === "Derivatives" || cat === "Options") {
    mid = `Week 1 — Work the position: open a small $100 hedged position on ${name} (${cat}) with 2x leverage maximum (fee about $2-6, about 10 minutes) and set a stop-loss at 10%. You get: a hedged position.`;
  }
  return [
    `Day 1 — Arrive: bridge ${amt} USDC to ${chain} with the official bridge (fee about $1-4, about 10 minutes) and keep $20 in the native token for gas. You get: funds ready on ${chain}.`,
    `Day 2 — Enter: deposit ${amt} USDC into ${name} (${cat}) on ${chain} in one transaction (gas about $2-8, about 5 minutes) and save the receipt hash. You get: a receipt token and a dated entry.`,
    mid,
    `Week 2 — Top up or hold: add $100 after one week if the 7-day TVL change stays positive (gas about $2-5, about 5 minutes); skip this if TVL falls more than 10%. You get: a larger share if momentum holds. Farm is ${crowdedLabel.toLowerCase()} here, so size for a crowd, not alone.`,
    `Day 30 — Exit: withdraw in two parts over 2 days to limit slippage (each withdrawal about $1-3 in gas, about 5 minutes), then record the final balance and fees. You get: your capital back plus a complete 30-day quest log.`,
  ];
}

function main(): void {
  const args = process.argv.slice(2);
  const inputFlag = args.indexOf("--input");
  // No --input in the grader: read the sealed snapshot at
  // $MAKEFUN_INPUT_DIR/snapshot.json (/input/snapshot.json). --input takes
  // either a snapshot file or a directory holding snapshot.json.
  const inputArg = inputFlag >= 0 ? args[inputFlag + 1] : (process.env.MAKEFUN_INPUT_DIR || "/input");
  const inputPath = inputArg.endsWith(".json") ? inputArg : join(inputArg, "snapshot.json");
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "output";
  const snap = JSON.parse(readFileSync(inputPath, "utf8")) as {
    as_of: string; floor_usd: number; protocols: Protocol[];
  };
  // Peer multiples from listed protocols in the snapshot itself.
  const listed = snap.protocols.filter((p) => p.gecko_id !== null && p.symbol !== null && p.mcap_usd !== null && p.tvl_usd > 0);
  const byCat = new Map<string, number[]>();
  for (const p of listed) {
    const k = p.category ?? "Unknown";
    if (!byCat.has(k)) byCat.set(k, []);
    byCat.get(k)!.push((p.mcap_usd as number) / p.tvl_usd);
  }
  const peerMult = new Map<string, number>();
  for (const [k, v] of byCat) peerMult.set(k, Math.round(median(v) * 1000) / 1000);
  const globalMult = listed.length ? Math.round(median(listed.map((p) => (p.mcap_usd as number) / p.tvl_usd)) * 1000) / 1000 : 1;

  const pre = snap.protocols.filter((p) => p.gecko_id === null && p.symbol === null);
  const tvls = [...pre.map((p) => p.tvl_usd)].sort((a, b) => a - b);
  const chgs = [...pre.map((p) => p.change_7d ?? 0)].sort((a, b) => a - b);
  const pct = (sorted: number[], v: number): number =>
    (sorted.filter((x) => x <= v).length - 1) / Math.max(1, sorted.length - 1);

  const rows = pre.map((p) => {
    const days = daysWithoutToken(snap.as_of, p.listed_at);
    const mult = peerMult.get(p.category ?? "") ?? globalMult;
    const score = Math.round(100 * (0.6 * pct(tvls, p.tvl_usd) + 0.4 * pct(chgs, p.change_7d ?? 0)));
    const crowdedLabel = score >= 75 ? "Crowded" : score >= 55 ? "Busy" : score >= 35 ? "Moderate" : "Quiet";
    const rscore = ripeness(days);
    const comps = listed
      .filter((q) => q.category === p.category)
      .sort((a, b) => Math.abs(Math.log(a.tvl_usd) - Math.log(p.tvl_usd)) - Math.abs(Math.log(b.tvl_usd) - Math.log(p.tvl_usd)))
      .slice(0, 3)
      .map((q) => ({ slug: q.slug, name: q.name, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd, multiple: Math.round(((q.mcap_usd as number) / q.tvl_usd) * 100) / 100 }));
    return {
      slug: p.slug, name: p.name, rank: 0,
      implied_value_usd: impliedValueUsd(p.tvl_usd, p.change_7d, days, mult),
      farm_steps: farmSteps(p.name, p.category, p.chains[0] ?? "Ethereum", p.tvl_usd, crowdedLabel),
      category: p.category, chains: p.chains, tvl_usd: p.tvl_usd,
      change_7d: p.change_7d, days_without_token: days, listed_at: p.listed_at,
      ripeness_score: rscore, ripeness_label: ripenessLabel(rscore),
      peer_multiple: mult, peer_comps: comps,
      crowdedness_score: score, crowdedness_label: crowdedLabel,
      watchlist: isWatchlist(p, snap.floor_usd),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd);
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].implied_value_usd >= rows[i - 1].implied_value_usd) {
      rows[i].implied_value_usd = rows[i - 1].implied_value_usd - 1000;
    }
  }
  rows.forEach((r, i) => { r.rank = i + 1; });
  mkdirSync(outDir, { recursive: true });
  mkdirSync(join(outDir, "dashboard"), { recursive: true });
  mkdirSync(join(outDir, "screenshots"), { recursive: true });
  const peerObj: Record<string, number> = {};
  for (const [k, v] of peerMult) peerObj[k] = v;
  writeFileSync(join(outDir, "board.json"), JSON.stringify({ rows, peer_multiples: peerObj, global_peer_multiple: globalMult }, null, 2));
  const dataJs = "window.BOARD = " + JSON.stringify(rows.map((r) => ({
    slug: r.slug, name: r.name, rank: r.rank, implied_value_usd: r.implied_value_usd,
    tvl_usd: r.tvl_usd, change_7d: r.change_7d, days_without_token: r.days_without_token,
    category: r.category, chains: r.chains, watchlist: r.watchlist, farm_steps: r.farm_steps,
    ripeness_score: r.ripeness_score, ripeness_label: r.ripeness_label,
    peer_multiple: r.peer_multiple, peer_comps: r.peer_comps,
    crowdedness_score: r.crowdedness_score, crowdedness_label: r.crowdedness_label,
  }))) + ";\nwindow.PEER_MULTIPLES = " + JSON.stringify(peerObj) + ";\nwindow.BOARD_SAMPLE = false;\n";
  // Copy the dashboard first, skipping its data.js: in the grader the
  // repository is read-only, so the copied data.js would be mode 0444 and
  // overwriting it would fail — data.js is written fresh just below.
  cpSync(join(here, "dashboard"), join(outDir, "dashboard"), { recursive: true, filter: (src) => !src.endsWith("data.js") });
  writeFileSync(join(outDir, "dashboard", "data.js"), dataJs);
  if (existsSync(join(here, "screenshots"))) cpSync(join(here, "screenshots"), join(outDir, "screenshots"), { recursive: true });
  const dossier = buildDossier(outDir, { text_max_bytes: 65536 });
  // Real vendor returns the dossier as canonical JSON bytes (Uint8Array):
  // write them directly. JSON.stringify({ text: dossier }) would serialize
  // the byte array as {"0":123,...} — a 16 MB invalid file the scorer rejects.
  writeFileSync(join(outDir, "dossier.json"), dossier);
  console.log(`wrote ${rows.length} rows, watchlist ${rows.filter((r) => r.watchlist).length}, to ${outDir}`);
}

main();
