// A visszajelzés-űrlapból GitHub issue-t nyit.
//
// A nyilvános issue-ba CSAK a bejelentés szövege kerül. A teljes bejelentés
// (szöveg + a megadott elérhetőség) külön, privát KV-tárolóba megy az issue
// számához kötve, lásd reports.js és az /admin oldalt. Az email cím soha nem
// kerül az issue szövegébe.
//
// Környezeti változók és kötések (Cloudflare → a Worker → Settings):
//   GITHUB_TOKEN      — fine-grained personal access token, egyetlen joggal:
//                       Issues: Read and write, csak a neptun-powerup repóra. (Secret!)
//   GITHUB_REPO       — "rozsadomb/neptun-powerup" (wrangler.jsonc, vars)
//   FEEDBACK          — KV-kötés a bejelentéseknek (wrangler.jsonc, kv_namespaces)
//   FEEDBACK_TTL_DAYS — ennyi nap után törlődik magától a privát másolat (vars, alap: 90)
//   GITHUB_API_URL    — csak helyi teszthez: hova menjen az issue-nyitó kérés
//                       (alap: https://api.github.com)
//   FEEDBACK_RATE     — gyakorisági korlát kliensenként (wrangler.jsonc, ratelimits)
//   FEEDBACK_DAILY_LIMIT — ennyi jegy nyílhat egy nap alatt összesen (vars, alap: 40)
//
// Visszaélés ellen. A jegy a karbantartó GitHub-fiókjából nyílik, ezért az űrlap
// két dolgot nem engedhet meg: hogy valaki tömegesen nyisson jegyeket a nevében,
// és hogy a szöveg idegeneket értesítsen vagy más repókban hagyjon nyomot.
//  - Kliensenként percenként néhány kérés (FEEDBACK_RATE); a cím csak a korlátozó
//    kulcsa, sehova nem mentjük.
//  - Naponta összesen legfeljebb FEEDBACK_DAILY_LIMIT jegy, akárhány címről jön
//    (számláló a KV-ban): ez szab határt annak, ami a fiók nevében történhet.
//  - A nyilvános szövegben az @említés és a más repóra mutató hivatkozás
//    hatástalan (lásd neutralize). A privát másolat az eredeti szöveg marad.

import { json } from "./http.js";
import { saveReport } from "./reports.js";

const MAX_TITLE = 120;
// A diagnosztikai napló (Beállítások → Napló másolása) több ezer karakter is lehet,
// ezért a szöveg korlátja bőven a GitHub 65 536-os határa alatt, de tágasan van.
const MAX_BODY = 30000;
const MAX_CONTACT = 120;
const MAX_UNIVERSITY = 80;
const DEFAULT_DAILY_LIMIT = 40;
const RATE_PERIOD_SECONDS = 60; // a wrangler.jsonc ratelimits beállításával együtt változik
const QUOTA_PREFIX = "quota:"; // nem "report:", így a bejelentések listájában nem jelenik meg

// Nulla szélességű szóköz: olvasva láthatatlan, de megtöri azt a mintát, amiből
// a GitHub említést vagy kereszthivatkozást csinálna.
const ZW = "\u200B";

// A nyilvános jegy szövegéből kiveszi, ami a karbantartó nevében másokat érne el:
//  - @név és @szervezet/csapat említés (értesítést küldene);
//  - más repó jegyére mutató hivatkozás, tulajdonos/repo#szám alakban vagy
//    GitHub-linkként (nyomot hagyna az ottani jegy idővonalán).
// A saját repó hivatkozásai és a sima #szám érintetlenek: azok csak ide mutatnak.
export function neutralize(text, ownRepo) {
  const own = String(ownRepo ?? "").toLowerCase();
  return String(text)
    .replace(/@(?=[A-Za-z0-9])/g, "@" + ZW)
    .replace(/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(?=\d)/g, (match, repo) =>
      repo.toLowerCase() === own ? match : `${repo}#${ZW}`
    )
    .replace(/(github\.com)\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/gi, (match, host, repo) =>
      repo.toLowerCase() === own ? match : `${host}${ZW}/${repo}`
    );
}

function dailyLimit(env) {
  const n = Number(env?.FEEDBACK_DAILY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_DAILY_LIMIT;
}

function quotaKey(now = new Date()) {
  return QUOTA_PREFIX + now.toISOString().slice(0, 10);
}

// A mai napon eddig megnyitott jegyek száma. KV nélkül nincs számláló: az
// űrlap akkor is működjön, ha a tároló épp nincs bekötve vagy hibázik.
async function openedToday(env) {
  if (!env.FEEDBACK) return 0;
  try {
    return Number(await env.FEEDBACK.get(quotaKey())) || 0;
  } catch {
    return 0;
  }
}

async function countOpened(env, before) {
  if (!env.FEEDBACK) return;
  try {
    // Két nap múlva magától eltűnik; a KV végül-konzisztens, a határ ezért
    // puha: párhuzamos kéréseknél egy-kettővel túlfuthat, ami itt nem számít.
    await env.FEEDBACK.put(quotaKey(), String(before + 1), { expirationTtl: 2 * 86400 });
  } catch (err) {
    console.error("Feedback quota error", err && err.message);
  }
}

function tooMany(message) {
  return json(429, { error: message }, { "Retry-After": String(RATE_PERIOD_SECONDS) });
}

export async function handleFeedback(request, env) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) {
    return json(503, { error: "A visszajelzés-funkció még nincs beállítva. Kérlek, nyiss issue-t a GitHubon." });
  }

  // Kliensenkénti korlát, a legolcsóbb ellenőrzés legelöl. Ha a korlátozó nincs
  // bekötve vagy hibázik, a kérés átmegy: a napi határ akkor is véd.
  if (env.FEEDBACK_RATE) {
    try {
      const key = request.headers.get("CF-Connecting-IP") || "ismeretlen";
      const { success } = await env.FEEDBACK_RATE.limit({ key });
      if (!success) {
        return tooMany("Túl sok bejelentés érkezett rövid idő alatt. Várj egy percet, és próbáld újra.");
      }
    } catch (err) {
      console.error("Feedback rate limiter error", err && err.message);
    }
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json(400, { error: "Érvénytelen kérés." });
  }

  // Honeypot: embernek láthatatlan mező — ha ki van töltve, robot küldte.
  // Sikeres választ adunk, hogy a botnak ne legyen mit tanulnia.
  if (typeof payload.website === "string" && payload.website !== "") {
    return json(200, { url: `https://github.com/${env.GITHUB_REPO}/issues`, contactSaved: null });
  }

  const type = payload.type === "idea" ? "idea" : "bug";
  const title = String(payload.title ?? "").trim().slice(0, MAX_TITLE);
  const body = String(payload.body ?? "").trim().slice(0, MAX_BODY);
  const contact = String(payload.contact ?? "").trim().slice(0, MAX_CONTACT);
  // Az egyetem nyilvános: enélkül egy naplóhoz nem lehet tudni, melyik Neptun
  // viselkedéséről szól. Egy sorba fér, ezért új sorokat nem engedünk bele.
  const university = String(payload.university ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_UNIVERSITY);

  if (title.length < 5 || body.length < 10) {
    return json(400, { error: "Kérlek, adj meg egy rövid címet és néhány mondat leírást." });
  }

  const opened = await openedToday(env);
  if (opened >= dailyLimit(env)) {
    return tooMany("Ma már nagyon sok bejelentés érkezett, ezért az űrlap holnapig szünetel. Sürgős esetben nyiss issue-t a GitHubon.");
  }

  const label = type === "bug" ? "bug" : "enhancement";
  const prefix = type === "bug" ? "🐞" : "💡";
  const issueBody =
    (university ? `**Egyetem:** ${neutralize(university, env.GITHUB_REPO)}\n\n` : "") +
    neutralize(body, env.GITHUB_REPO) +
    "\n\n---\n" +
    "*A weboldal visszajelzés-űrlapjáról érkezett.*" +
    (contact ? "\n*A bejelentő megadott egy elérhetőséget. Az nem nyilvános, csak a karbantartó látja.*" : "");

  const apiBase = String(env.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
  const response = await fetch(`${apiBase}/repos/${env.GITHUB_REPO}/issues`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "npu-feedback-form",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({ title: `${prefix} ${title}`, body: issueBody, labels: [label] }),
  });

  if (!response.ok) {
    // A hibaszöveg a GitHubtól jön; a bejelentő adatai nincsenek benne.
    console.error("GitHub API error", response.status, await response.text());
    return json(502, {
      error: "Nem sikerült rögzíteni a bejelentést. Próbáld újra később, vagy nyiss issue-t a GitHubon.",
    });
  }

  const issue = await response.json();
  await countOpened(env, opened);

  // A teljes bejelentés a privát tárolóba, az issue számához kötve. Ha ez nem
  // megy (nincs bekötve a KV, vagy hibázik), az issue akkor is megvan; a válasz
  // csak azt mondja meg az űrlapnak, hogy a megadott email cím el lett-e mentve.
  let contactSaved = contact ? false : null;
  try {
    const saved = await saveReport(env, { issueNumber: issue.number, issueUrl: issue.html_url, type, title, body, contact, university });
    if (saved && contact) contactSaved = true;
  } catch (err) {
    console.error("Feedback store error", err && err.message);
  }

  return json(200, { url: issue.html_url, contactSaved });
}
