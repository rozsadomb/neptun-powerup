// A szkript a Neptun oldalán fut, a diák munkamenetével. Ami szöveg a
// szervertől vagy a felhasználótól jön (tárgynév, oktató, félév, hibaüzenet,
// beírt Neptun-kód), az HTML-sablonba nem kerülhet, csak textContent-tel
// írható ki: különben egy tárgynévbe vagy felhasználónévbe írt script a diák
// nevében futna le.
//
// Ez a teszt a forrást olvassa: minden HTML-t tartalmazó sablonszövegben
// megnézi a ${...} behelyettesítéseket, és csak azt engedi át, amit lent
// egyenként átnéztünk (saját konstans, szám, vagy a mi kódunk rögzített
// felirata). Új behelyettesítésnél elbukik, és itt kell dönteni róla.
import { readdirSync, readFileSync } from "node:fs";

const results = [];
const check = (label, pass, extra = "") => { results.push(pass); console.log(`  ${pass ? "✓" : "✗ FAIL"}  ${label}${pass || !extra ? "" : `\n        ${extra}`}`); };

// Átnézett, biztonságos behelyettesítések fájlonként (a kifejezés szövege pontosan).
const REVIEWED = {
  "src/core/badge.ts": [
    "VERSION", // a build verziószáma
    "name", // a verziócímke, a fenti kettőből
    "state.watchCount", // szám
    "state.remaining", // a mi időformázónk kimenete (pp:mm)
    "keep", // rögzített feliratok
    "watching", // rögzített felirat + szám
    'IS_BETA ? ` <span class="npu-beta">béta</span>` : ""', // a build kapcsolója, rögzített felirat
    'state.keepAlive === "active" ? "aktív" : `frissítve ${state.keepAlive.refreshedAt}`', // rögzített felirat + a mi óraformázónk
  ],
  "src/modules/betaNotice.ts": ["ABOUT_LOG_URL"], // saját konstans
  "src/modules/examPlanner.ts": [
    'card.attempts > 0 ? "Újra" : "Felvétel"', // rögzített feliratok
  ],
  "src/modules/quickSignup.ts": [
    'card.attempts > 0 ? "Újra" : "Felvétel"',
    'result.isWaiting ? "várólistára kerültél" : "sikeresen felvéve ✓"',
    'watching ? "🔔 figyelve" : "🔔 figyelem"',
    "watches.length",
  ],
  "src/modules/settingsPanel.ts": ["VERSION"], // a build verziószáma
};

// Közvetlen HTML-írás csak itt lehet: a panel rögzített váza, az el() segéd
// maga (amit a fenti szabály véd), és a jelvény, amit a saját renderelőnk ad.
const HTML_WRITES = [
  "src/core/ui.ts: panel.innerHTML =",
  "src/core/ui.ts: template.innerHTML = html.trim();",
  "src/modules/statusBadge.ts: text.innerHTML = renderBadgeHtml({",
];

// Sablonszövegek kigyűjtése: a ${...} belsejét kapcsos zárójelek számolásával lépi át.
function templates(source) {
  const found = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === "/" && source[i + 1] === "/") { i = source.indexOf("\n", i); if (i < 0) break; continue; }
    if (ch === "/" && source[i + 1] === "*") { i = source.indexOf("*/", i) + 1; if (i <= 0) break; continue; }
    if (ch === '"' || ch === "'") { for (i++; i < source.length && source[i] !== ch; i++) if (source[i] === "\\") i++; continue; }
    if (ch !== "`") continue;
    const start = i;
    let text = "";
    const exprs = [];
    for (i++; i < source.length && source[i] !== "`"; i++) {
      if (source[i] === "\\") { text += source[i] + source[i + 1]; i++; continue; }
      if (source[i] === "$" && source[i + 1] === "{") {
        let depth = 1, j = i + 2;
        for (; j < source.length && depth > 0; j++) {
          if (source[j] === "{") depth++;
          else if (source[j] === "}") depth--;
          else if (source[j] === "`") { for (j++; j < source.length && source[j] !== "`"; j++) if (source[j] === "\\") j++; }
        }
        exprs.push(source.slice(i + 2, j - 1).trim());
        i = j - 1;
        continue;
      }
      text += source[i];
    }
    found.push({ line: source.slice(0, start).split("\n").length, text, exprs });
  }
  return found;
}

const files = ["src/core", "src/modules"].flatMap(dir => readdirSync(dir).filter(f => f.endsWith(".ts")).map(f => `${dir}/${f}`));
const unreviewed = [];
let htmlTemplates = 0;
for (const file of files) {
  const source = readFileSync(file, "utf8");
  for (const t of templates(source)) {
    if (!/<\/?[a-z][^>]*>?/i.test(t.text) || t.exprs.length === 0) continue;
    htmlTemplates++;
    for (const expr of t.exprs) {
      if (!(REVIEWED[file] ?? []).includes(expr)) unreviewed.push(`${file}:${t.line}  \${${expr}}`);
    }
  }
}

console.log("A) HTML-sablonba csak átnézett, saját érték kerülhet");
check(`${htmlTemplates} behelyettesítéses HTML-sablon, mind átnézve`, unreviewed.length === 0, unreviewed.join("\n        "));

console.log("\nB) az átnézett lista nem hord halott tételeket");
const stale = [];
for (const [file, exprs] of Object.entries(REVIEWED)) {
  const source = readFileSync(file, "utf8");
  const present = new Set(templates(source).flatMap(t => t.exprs));
  exprs.forEach(expr => { if (!present.has(expr)) stale.push(`${file}  \${${expr}}`); });
}
check("minden tétel ma is szerepel a forrásban", stale.length === 0, stale.join("\n        "));

console.log("\nC) közvetlen HTML-írás csak az ismert helyeken van");
const writes = [];
for (const file of files) {
  readFileSync(file, "utf8").split("\n").forEach(line => {
    const t = line.trim();
    if (/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write/.test(t) && !/innerHTML = "";/.test(t)) writes.push(`${file}: ${t}`);
  });
}
const unknownWrites = writes.filter(w => !HTML_WRITES.includes(w));
check(`${writes.length} hely, mind ismert`, unknownWrites.length === 0, unknownWrites.join("\n        "));
check("az ismert lista nem hord halott tételt", HTML_WRITES.every(w => writes.includes(w)), HTML_WRITES.filter(w => !writes.includes(w)).join("\n        "));

const failed = results.filter(r => !r).length;
console.log(failed === 0 ? `MIND A(Z) ${results.length} RENDBEN` : `${failed} BUKOTT`);
process.exit(failed ? 1 : 0);
