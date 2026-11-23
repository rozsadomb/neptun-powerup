// A visszajelzés-worker: a nyilvános GitHub-issue-ba csak a szöveg kerül, az
// email cím soha. A teljes bejelentés (szöveg + elérhetőség) a privát KV-tárolóba
// megy, és csak az admin token birtokában olvasható. A GitHub-hívás és a KV
// stubolva van, kérés nem megy ki sehova.
import worker from "../worker/index.js";

const results = [];
const check = (label, actual, expected) => { const pass = actual === expected; results.push(pass); console.log(`  ${pass ? "✓" : "✗ FAIL"}  ${label}${pass ? "" : `  (kapott: ${JSON.stringify(actual)}, várt: ${JSON.stringify(expected)})`}`); };

function fakeKv() {
  const store = new Map();
  return {
    puts: [],
    async put(key, value, opts) { this.puts.push({ key, value, opts }); store.set(key, { value, metadata: opts?.metadata }); },
    async get(key, type) { const e = store.get(key); return e ? (type === "json" ? JSON.parse(e.value) : e.value) : null; },
    async delete(key) { store.delete(key); },
    async list({ prefix = "" } = {}) {
      const keys = [...store.keys()].filter((k) => k.startsWith(prefix)).sort().map((name) => ({ name, metadata: store.get(name).metadata }));
      return { keys, list_complete: true };
    },
  };
}

const githubCalls = [];
let nextIssue = 41;
globalThis.fetch = async (url, init) => {
  githubCalls.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) });
  nextIssue++;
  return { ok: true, status: 201, json: async () => ({ number: nextIssue, html_url: `https://github.com/x/y/issues/${nextIssue}` }), text: async () => "" };
};

const kv = fakeKv();
// A tárolóba a napi számláló is ír (quota:...); a bejelentések írásai ezek.
const reportPuts = () => kv.puts.filter((p) => p.key.startsWith("report:"));
const env = { GITHUB_TOKEN: "t", GITHUB_REPO: "x/y", FEEDBACK: kv, ADMIN_TOKEN: "s3cret-token", FEEDBACK_TTL_DAYS: 30, ASSETS: { fetch: async () => new Response("asset") } };
const post = (path, payload, e = env) => worker.fetch(new Request("https://example.test" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }), e);
const req = (path, init = {}, e = env) => worker.fetch(new Request("https://example.test" + path, init), e);
const auth = { Authorization: "Bearer s3cret-token" };
const EMAIL = "hallgato@example.com";
const BODY = "Részletes leírás a hibáról, tíz karakternél hosszabb.";
const base = { type: "bug", title: "A helyfigyelő nem jelez", body: BODY, website: "" };

console.log("1) elérhetőséggel: az issue-ban csak a szöveg, a KV-ban minden");
let res = await post("/api/feedback", { ...base, contact: EMAIL });
let data = await res.json();
check("200-as válasz", res.status, 200);
check("issue url visszajön", data.url, "https://github.com/x/y/issues/42");
check("contactSaved: true", data.contactSaved, true);
check("az issue-ban ott a szöveg", githubCalls[0].body.body.startsWith(BODY), true);
check("az issue szövegében nincs email", githubCalls[0].body.body.includes(EMAIL), false);
check("a teljes GitHub-kérésben sincs email", JSON.stringify(githubCalls[0]).includes(EMAIL), false);
check("az issue jelzi, hogy van privát elérhetőség", githubCalls[0].body.body.includes("csak a karbantartó látja"), true);
check("KV-kulcs az issue számával, feltöltve", reportPuts()[0].key, "report:00000042");
check("lejárat: 30 nap", reportPuts()[0].opts.expirationTtl, 30 * 86400);
const stored = JSON.parse(reportPuts()[0].value);
check("a tárolt rekordban a szöveg", stored.body, BODY);
check("és az email", stored.contact, EMAIL);
check("és a típus", stored.type, "bug");
check("a kivonatban (metaadat) az email", reportPuts()[0].opts.metadata.contact, EMAIL);
check("a kivonatban nincs szöveg (méretkorlát)", "body" in reportPuts()[0].opts.metadata, false);

console.log("2) elérhetőség nélkül: a bejelentés akkor is a tárolóba kerül");
res = await post("/api/feedback", { ...base, contact: "" }); data = await res.json();
check("contactSaved: null", data.contactSaved, null);
check("van új KV-írás", reportPuts().length, 2);
check("üres elérhetőséggel", JSON.parse(reportPuts()[1].value).contact, "");
check("az issue nem emlegeti", githubCalls[1].body.body.includes("elérhetőséget"), false);

console.log("3) a KV nincs bekötve: az issue megnyílik, a válasz jelzi a hiányt");
res = await post("/api/feedback", { ...base, contact: EMAIL }, { ...env, FEEDBACK: undefined }); data = await res.json();
check("200-as válasz", res.status, 200);
check("contactSaved: false", data.contactSaved, false);
check("az issue-ban ekkor sincs email", githubCalls[2].body.body.includes(EMAIL), false);

console.log("4) honeypot: nem nyit issue-t");
const before = githubCalls.length;
res = await post("/api/feedback", { ...base, contact: EMAIL, website: "http://spam" });
check("200 (a botnak siker)", res.status, 200);
check("nem ment GitHub-kérés", githubCalls.length, before);

console.log("5) admin API: csak tokennel, legfrissebb elöl, szöveg külön kérésre");
await post("/api/feedback", { ...base, type: "idea", title: "Második bejelentés", contact: "masik@example.com" });
res = await req("/api/admin/reports"); check("token nélkül 401", res.status, 401);
res = await req("/api/admin/reports", { headers: { Authorization: "Bearer rossz" } }); check("rossz tokennel 401", res.status, 401);
res = await req("/api/admin/reports", { headers: auth }); data = await res.json();
check("jó tokennel 200", res.status, 200);
check("ttlDays", data.ttlDays, 30);
check("három elem", data.items.length, 3);
check("a legfrissebb elöl", data.items[0].issue, 45);
check("típusa: ötlet", data.items[0].type, "idea");
check("a legrégebbi a végén", data.items[2].contact, EMAIL);
check("a listában nincs szöveg", data.items.some((it) => "body" in it), false);
check("a válasz nem cache-elhető", res.headers.get("Cache-Control"), "no-store");
res = await req("/api/admin/reports/42", { headers: auth }); data = await res.json();
check("egy bejelentés lekérése 200", res.status, 200);
check("szöveggel", data.body, BODY);
check("és emaillel", data.contact, EMAIL);
res = await req("/api/admin/reports/999", { headers: auth }); check("nem létező: 404", res.status, 404);
res = await req("/api/admin/reports", { headers: auth }, { ...env, ADMIN_TOKEN: undefined }); check("ADMIN_TOKEN nélkül 503", res.status, 503);
res = await req("/api/admin/reports", { headers: auth }, { ...env, FEEDBACK: undefined }); check("KV nélkül 503", res.status, 503);

console.log("6) admin törlés");
res = await req("/api/admin/reports/42", { method: "DELETE" }); check("törlés token nélkül 401", res.status, 401);
res = await req("/api/admin/reports/42", { method: "DELETE", headers: auth }); check("törlés 200", res.status, 200);
res = await req("/api/admin/reports", { headers: auth }); data = await res.json();
check("két elem maradt", data.items.length, 2);
check("a 42-es nincs köztük", data.items.some((it) => it.issue === 42), false);

console.log("7) admin oldal és health");
res = await req("/admin");
check("admin oldal 200", res.status, 200);
check("html", (res.headers.get("Content-Type") || "").startsWith("text/html"), true);
check("noindex", (res.headers.get("X-Robots-Tag") || "").includes("noindex"), true);
check("az oldal maga nem tartalmaz adatot", (await res.text()).includes("example.com"), false);
res = await req("/api/health"); data = await res.json();
check("health: KV bekötve", data.feedbackStoreConfigured, true);
check("health: admin token", data.adminTokenConfigured, true);
check("health: ttl", data.feedbackTtlDays, 30);
check("health: a gyakorisági korlát hiánya látszik", data.feedbackRateLimitConfigured, false);
res = await req("/api/health", {}, { ...env, FEEDBACK_RATE: { limit: async () => ({ success: true }) } }); data = await res.json();
check("health: és a megléte is", data.feedbackRateLimitConfigured, true);
res = await req("/api/health"); data = await res.json();
res = await req("/api/health", {}, { ...env, FEEDBACK_TTL_DAYS: undefined }); data = await res.json();
check("health: ttl alapértéke 90", data.feedbackTtlDays, 90);

console.log("8) hosszú szöveg (diagnosztikai napló) nem csonkolódik");
const longBody = ("12:00:01  keepAlive: frissítés indul, fül látható\n").repeat(400);
res = await post("/api/feedback", { ...base, body: longBody, contact: "" });
check("200-as válasz", res.status, 200);
check("20 000+ karakter átment", githubCalls[githubCalls.length - 1].body.body.startsWith(longBody.trim()), true);

console.log("\nEgyetem-mező");
githubCalls.length = 0;
{
  const res = await post("/api/feedback", { ...base, university: "  Debreceni   Egyetem \n", contact: EMAIL });
  const data = await res.json();
  const issue = githubCalls[githubCalls.length - 1].body;
  check("az egyetem a nyilvános issue elejére kerül", issue.body.startsWith("**Egyetem:** Debreceni Egyetem\n\n"), true);
  check("a szöveg utána következik", issue.body.includes(BODY), true);
  check("az email TOVÁBBRA SEM kerül az issue-ba", issue.body.includes(EMAIL), false);
  const num = Number(data.url.split("/").pop());
  const detail = await (await req("/api/admin/reports/" + num, { headers: auth })).json();
  check("a privát rekordban is ott az egyetem", detail.university, "Debreceni Egyetem");
}
{
  githubCalls.length = 0;
  await post("/api/feedback", { ...base, university: "" });
  const issue = githubCalls[githubCalls.length - 1].body;
  check("egyetem nélkül nincs fejléc", issue.body.startsWith("**Egyetem:**"), false);
}
{
  githubCalls.length = 0;
  await post("/api/feedback", { ...base, university: "X".repeat(200) });
  const issue = githubCalls[githubCalls.length - 1].body;
  const line = issue.body.split("\n")[0];
  check("a hosszú egyetemnév 80 karakterre vágva", line.length, "**Egyetem:** ".length + 80);
}

console.log("\nVisszaélés ellen: a jegy a karbantartó nevében nyílik, ezért a szöveg nem értesíthet idegeneket");
{
  githubCalls.length = 0;
  const ZW = "\u200B";
  const nasty = "Szia @torvalds és @github/staff! Lásd facebook/react#1 és https://github.com/facebook/react/issues/2 meg HTTP://GitHub.com/a/b/pull/3";
  const res = await post("/api/feedback", { ...base, body: nasty, university: "@valaki Egyetem", contact: EMAIL });
  const data = await res.json();
  const issue = githubCalls[githubCalls.length - 1].body.body;
  check("a jegy megnyílik", res.status, 200);
  check("nincs élő @említés a szövegben", /@[A-Za-z0-9]/.test(issue), false);
  check("az említés olvasható marad", issue.includes("@" + ZW + "torvalds") && issue.includes("@" + ZW + "github/staff"), true);
  check("az egyetem mezőben sem", issue.includes("@" + ZW + "valaki Egyetem"), true);
  check("más repóra mutató hivatkozás nem él", /[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#\d/.test(issue), false);
  check("más repó GitHub-linkje nem él", /github\.com\/(facebook|a)\//i.test(issue), false);
  check("a link szövege olvasható marad", issue.includes("github.com" + ZW + "/facebook/react/issues/2"), true);
  const num = Number(data.url.split("/").pop());
  const detail = await (await req("/api/admin/reports/" + num, { headers: auth })).json();
  check("a privát másolat az eredeti szöveg", detail.body, nasty);
}
{
  githubCalls.length = 0;
  const own = "Ugyanaz, mint a #3, lásd https://github.com/x/y/issues/3 és x/y#3. A napló: 12:00:01  npu → UserInfo 200";
  await post("/api/feedback", { ...base, body: own });
  check("a saját repó hivatkozásai és a napló érintetlenek", githubCalls[githubCalls.length - 1].body.body.startsWith(own), true);
}

console.log("\nVisszaélés ellen: gyakorisági korlát kliensenként");
{
  githubCalls.length = 0;
  const seen = [];
  const limiter = { allow: true, async limit({ key }) { seen.push(key); return { success: this.allow }; } };
  const limited = { ...env, FEEDBACK: fakeKv(), FEEDBACK_RATE: limiter };
  const send = (ip) => worker.fetch(new Request("https://example.test/api/feedback", { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: JSON.stringify(base) }), limited);
  let res = await send("203.0.113.7");
  check("a korláton belül átmegy", res.status, 200);
  check("a kulcs a kliens címe", seen[0], "203.0.113.7");
  limiter.allow = false;
  res = await send("203.0.113.7");
  const data = await res.json();
  check("a korláton túl 429", res.status, 429);
  check("megmondja, mikor próbálja újra", res.headers.get("Retry-After"), "60");
  check("érthető üzenettel", typeof data.error === "string" && data.error.length > 10, true);
  check("és nem nyit jegyet", githubCalls.length, 1);
  limiter.limit = async () => { throw new Error("a korlátozó nem elérhető"); };
  res = await send("203.0.113.7");
  check("ha a korlátozó hibázik, az űrlap akkor is működik", res.status, 200);
}

console.log("\nVisszaélés ellen: napi felső határ, akárhány címről jön");
{
  githubCalls.length = 0;
  const store = fakeKv();
  const capped = { ...env, FEEDBACK: store, FEEDBACK_DAILY_LIMIT: 3 };
  const statuses = [];
  for (let i = 0; i < 5; i++) statuses.push((await post("/api/feedback", base, capped)).status);
  check("három átmegy, a többi 429", statuses.join(","), "200,200,200,429,429");
  check("a határon túl nem megy GitHub-kérés", githubCalls.length, 3);
  const quota = store.puts.filter((p) => p.key.startsWith("quota:"));
  check("a számláló a mai napra szól", quota[0].key, "quota:" + new Date().toISOString().slice(0, 10));
  check("és magától lejár", quota[0].opts.expirationTtl > 0, true);
  const res = await req("/api/admin/reports", { headers: auth }, capped);
  const list = await res.json();
  check("a számláló nem jelenik meg bejelentésként", list.items.length, 3);
  check("a határ alapértéke él, ha nincs megadva", (await post("/api/feedback", base, { ...env, FEEDBACK: fakeKv() })).status, 200);
  const before = githubCalls.length;
  await post("/api/feedback", { ...base, title: "x" }, capped);
  check("érvénytelen kérés nem fogyasztja a keretet", store.puts.filter((p) => p.key.startsWith("quota:")).length, 3);
  check("és jegyet sem nyit", githubCalls.length, before);
}

const failed = results.filter((r) => !r).length;
console.log(failed === 0 ? `MIND A(Z) ${results.length} RENDBEN` : `${failed} BUKOTT`);
process.exit(failed ? 1 : 0);
