import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CELESTRAK_TLE_ENDPOINT,
  TRACKED_TARGETS,
  parseTleText,
  validateTleLines
} from "../public/lib/tle-cache.js";
import { twoline2satrec } from "../public/lib/vendor/satellite.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outPath = path.join(rootDir, "public", "data", "fallback-tle.json");
const TIMEOUT_MS = 10000;

async function fetchTargetTle(target) {
  const url = `${CELESTRAK_TLE_ENDPOINT}?CATNR=${target.satId}&FORMAT=TLE`;
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const text = await response.text();
  const parsed = parseTleText(text);
  if (!parsed || !validateTleLines(target.satId, parsed.line1, parsed.line2)) {
    throw new Error("Invalid TLE checksum or format");
  }
  const rec = twoline2satrec(parsed.line1, parsed.line2);
  if (rec.error !== 0) {
    throw new Error(`SGP4 init error ${rec.error}`);
  }
  return {
    satId: target.satId,
    name: parsed.name || target.name,
    line1: parsed.line1,
    line2: parsed.line2
  };
}

async function main() {
  const existing = JSON.parse(fs.readFileSync(outPath, "utf8"));
  const existingById = new Map((existing.targets || []).map((t) => [t.satId, t]));
  const updatedTargets = [];
  let refreshedCount = 0;

  for (const target of TRACKED_TARGETS) {
    try {
      const fresh = await fetchTargetTle(target);
      updatedTargets.push(fresh);
      refreshedCount += 1;
      console.log(`OK   ${target.satId} (${fresh.name})`);
    } catch (error) {
      const prev = existingById.get(target.satId);
      if (prev) {
        updatedTargets.push(prev);
        console.warn(`KEEP ${target.satId} (${target.name}) — ${error.message}`);
      } else {
        throw new Error(`No fallback or live TLE for ${target.satId}: ${error.message}`);
      }
    }
  }

  if (refreshedCount === 0) {
    console.warn("No targets refreshed; leaving fallback-tle.json unchanged.");
    return;
  }

  const today = new Date().toISOString().slice(0, 10);
  const next = {
    generated: today,
    source: `CelesTrak gp.php (CATNR per target), harvested ${today}`,
    conventions: existing.conventions || [],
    targets: updatedTargets
  };
  fs.writeFileSync(outPath, JSON.stringify(next, null, 2) + "\n", "utf8");
  console.log(`Updated fallback-tle.json (${refreshedCount}/${TRACKED_TARGETS.length} refreshed).`);
}

main().catch((error) => {
  console.error(`TLE refresh failed: ${error.message}`);
  process.exit(1);
});
