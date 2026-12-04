// A szkript tárolója (GM-tároló) minden oldalra közös, a szkript pedig tág
// címmintákkal indul: egy Neptunnak álcázott oldalon is elfut, és az ottani
// „API” bármilyen Neptun-kódot mondhat. Ezért ami egy hallgatóhoz vagy egy
// Neptun-telepítéshez tartozik (figyelések, vizsgaterv, tárolt belépés, a
// legutóbbi oldal), az a telepítés címéhez (gép + az app útvonala) kötve
// tárolódik: egy másik oldal se kiolvasni, se átírni nem tudja.
//
// A hallgató saját adata (figyelések, vizsgaterv) a számozott testvérgépeken
// közös (hallgato1…5.neptun.elte.hu, neptun2/neptun3.ppke.hu): ez ugyanaz a
// Neptun több gépen. A tárolt belépés (jelszó) a pontos gépen marad.
//
// Ugyanitt: a tárgyfigyelő „azonnal fel is veszi” kapcsolója a hallgató saját
// figyelését állítja (0.11.0 óta a régi, közös listába írt, így se nem
// érvényesült, se nem maradt a hallgatónál).
import { readFileSync } from "node:fs";

const ENTRY = process.argv[2];
const results = [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (label, actual, expected) => { const pass = same(actual, expected); results.push(pass); console.log(`  ${pass ? "✓" : "✗ FAIL"}  ${label}${pass ? "" : `  (kapott: ${JSON.stringify(actual)}, várt: ${JSON.stringify(expected)})`}`); };
function makeStore() { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), get length() { return m.size; }, key: i => [...m.keys()][i] ?? null }; }

globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.sessionStorage = makeStore();
globalThis.localStorage = makeStore(); // GM nélkül ez a szkript tárolója: minden „oldal” ugyanazt látja, mint élesben
globalThis.window = { setInterval, clearInterval, setTimeout, clearTimeout };
globalThis.Notification = undefined;
const b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = session => `${b64({ alg: "HS256" })}.${b64({ SessionId: session, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 300 })}.s`;

let neptunCode = "ABC123";
globalThis.fetch = async url => {
  const p = url.split("/api/")[1].split("?")[0];
  const data = p === "UserInfo" ? { neptunCode } : [];
  return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data }), text: async () => "{}" };
};

// Egy „oldal”: friss szkript-példány a megadott címen, ugyanazzal a tárolóval.
let instance = 0;
async function open({ host, baseHref, pathname, code = "ABC123" }) {
  neptunCode = code;
  globalThis.location = { pathname: pathname ?? `${baseHref.replace(/\/$/, "")}/dashboard`, origin: `https://${host}`, host };
  globalThis.document = {
    title: "Neptun Web", visibilityState: "visible",
    querySelector: s => (s === "base" ? { getAttribute: () => baseHref } : null),
    addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
  };
  sessionStorage.setItem("access_token", jwt(`s${instance}`));
  const m = await import(`../${ENTRY}?v=${instance++}`);
  await m.storage.initialize();
  return m;
}
const flush = m => m.storage.reload(); // a sorban álló írások után tér vissza
const keys = o => Object.keys(o ?? {}).sort();

// Ami a frissítés ELŐTT a tárolóban van: kódhoz kötött adatok cím nélkül, a
// régi közös figyeléslista, géphez kötött belépések, közös „legutóbbi oldal”.
const watch = { subjectId: "a", courseId: "b", curriculumTemplateId: "c", curriculumTemplateLineId: "l", termId: "t", termValue: 1, subjectTitle: "Analízis", courseCode: "A1", courseType: "E" };
localStorage.setItem("npu-ng:data", JSON.stringify({
  watchesByUser: { ABC123: { "a:b": { ...watch, key: "a:b", autoSignup: true, addedAt: "2026-09-01T10:00:00.000Z" } } },
  examPlanByUser: { PPKE01: { "p1:c1": { key: "p1:c1", examId: "p1", courseId: "c1", subjectId: "s1", subjectCode: "BBNSF", subjectName: "Logika", fromDate: "2026-12-15T09:00:00", addedAt: "2026-11-25T10:00:00.000Z" } }, ABC123: { "e1:c1": { key: "e1:c1", examId: "e1", courseId: "c1", subjectId: "s1", subjectCode: "BMETE90", subjectName: "Analízis 1", fromDate: "2026-12-14T10:00:00", addedAt: "2026-11-20T10:00:00.000Z" } } },
  watches: { "x:y": { ...watch, key: "x:y", subjectId: "x", courseId: "y", subjectTitle: "Valaki másé", autoSignup: true } },
  logins: {
    "neptun.bme.hu": { ABC123: { password: "cGFzcw==" } },
    "host.sdakft.hu": { MOME01: { password: "bW9tZQ==" } },
    "neptun.pelda.hu": { ROOT01: { password: "cm9vdA==" } },
    "hallgato5.neptun.elte.hu": { ELTE01: { password: "ZWx0ZQ==" } },
  },
  backToLastPage: { enabled: true, lastPage: "//gonosz.example/belepes" },
  settings: { modules: { keepAlive: false } },
}));

console.log("A) frissítés után a saját Neptunon: a régi adatok átkerülnek a telepítés címe alá");
let bme = await open({ host: "neptun.bme.hu", baseHref: "/hallgatoi/" });
check("a telepítés címe: gép + az app útvonala", bme.base.siteKey(), "neptun.bme.hu/hallgatoi");
check("amíg nem tudni, ki van belépve, nincs figyelés", keys(bme.getWatches()), []);
await bme.user.ensureUser();
check("a hallgató régi figyelése megvan", keys(bme.getWatches()), ["a:b"]);
check("átvételkor az azonnali felvétel kikapcsol (nem bizonyítható, kié volt)", bme.getWatches()["a:b"].autoSignup, false);
check("a régi vizsgaterv megvan", keys(bme.planner.getPlan()), ["e1:c1"]);
check("a cím nélküli figyeléslista megszűnt", bme.storage.get("watchesByUser", "ABC123"), undefined);
check("a cím nélküli vizsgaterv megszűnt", bme.storage.get("examPlanByUser", "ABC123"), undefined);
check("a közös beállítások érintetlenek", bme.storage.get("settings", "modules", "keepAlive"), false);

console.log("\nB) az „azonnal fel is veszi” kapcsoló a hallgató saját figyelését állítja");
bme.setWatchAuto("a", "b", true);
check("bekapcsolva megmarad", bme.getWatches()["a:b"].autoSignup, true);
check("a régi közös listába nem ír", bme.storage.get("watches", "a:b"), undefined);
bme.setWatchAuto("a", "b", false);
check("kikapcsolható", bme.getWatches()["a:b"].autoSignup, false);
bme.setWatchAuto("nincs", "ilyen", true);
check("nem létező figyelést nem hoz létre", keys(bme.getWatches()), ["a:b"]);
check("a panel nem ír közvetlenül a közös listába", /storage\.set\(\s*"watches"/.test(readFileSync("src/modules/quickSignup.ts", "utf8")), false);

console.log("\nC) a régi közös figyeléslistát senki nem örökli meg");
const stop = await bme.courseWatch.activate();
await bme.user.ensureUser();
await new Promise(resolve => setTimeout(resolve, 20));
stop();
check("a másé nem került a hallgatóhoz", keys(bme.getWatches()), ["a:b"]);
check("a közös lista törlődött", bme.storage.get("watches"), undefined);

console.log("\nD) tárolt belépés: a gép + útvonal alatt, a régi (csak gépnév) átvéve");
bme.logins.adoptHostLogins();
check("a belépés megvan", keys(bme.logins.storedLogins()), ["ABC123"]);
check("az új kulcs alatt", keys(bme.storage.get("logins", "neptun.bme.hu/hallgatoi")), ["ABC123"]);
check("a régi kulcs megszűnt", bme.storage.get("logins", "neptun.bme.hu"), undefined);

console.log("\nE) legutóbbi oldal: telepítésenként, és csak az app saját útvonala");
check("a régi közös érték nem számít", bme.lastPage.lastPageHere(), undefined);
bme.lastPage.rememberPage("/exams/overview");
check("megjegyzi", bme.lastPage.lastPageHere(), "/exams/overview");
bme.lastPage.rememberPage("//gonosz.example/belepes");
check("idegen gépre mutatót nem jegyez meg", bme.lastPage.lastPageHere(), "/exams/overview");
check("biztonságos: /exams", bme.base.isSafeAppPath("/exams"), true);
check("nem az: //gép", bme.base.isSafeAppPath("//gonosz.example/x"), false);
check("nem az: /\\gép", bme.base.isSafeAppPath("/\\gonosz.example/x"), false);
check("nem az: teljes cím", bme.base.isSafeAppPath("https://gonosz.example/x"), false);
check("nem az: nem szöveg", bme.base.isSafeAppPath({ toString: () => "/exams" }), false);
await flush(bme);

console.log("\nF) egy Neptunnak álcázott oldal ugyanazzal a kóddal semmit nem lát");
const fake = await open({ host: "neptun-bme.example", baseHref: "/hallgatoi/" });
await fake.user.ensureUser();
check("figyelést nem lát", keys(fake.getWatches()), []);
check("vizsgatervet nem lát", keys(fake.planner.getPlan()), []);
fake.logins.adoptHostLogins();
check("tárolt belépést nem lát", keys(fake.logins.storedLogins()), []);
check("legutóbbi oldalt nem lát", fake.lastPage.lastPageHere(), undefined);
fake.addWatch({ ...watch, subjectId: "hamis", courseId: "k9", subjectTitle: "Hamis tárgy", autoSignup: false });
fake.planner.addToPlan({ key: "e9:c9", examId: "e9", courseId: "c9", subjectId: "s9", subjectCode: "X", subjectName: "Analízis 1", fromDate: "2026-12-14T10:00:00" });
fake.lastPage.rememberPage("/hamis");
await flush(fake);

console.log("\nG) és amit odaír, az az igazi Neptunon nem jelenik meg");
bme = await open({ host: "neptun.bme.hu", baseHref: "/hallgatoi/" });
await bme.user.ensureUser();
check("a figyelések változatlanok", keys(bme.getWatches()), ["a:b"]);
check("a vizsgaterv változatlan", keys(bme.planner.getPlan()), ["e1:c1"]);
check("a legutóbbi oldal változatlan", bme.lastPage.lastPageHere(), "/exams/overview");
check("a belépés megvan", keys(bme.logins.storedLogins()), ["ABC123"]);

console.log("\nH) közös gépen két intézmény (SDA): a belépés nem megy át a másikra");
const mome = await open({ host: "host.sdakft.hu", baseHref: "/momehw/", code: "MOME01" });
mome.logins.adoptHostLogins();
check("az első intézmény átveszi a gépen tárolt belépést", keys(mome.logins.storedLogins()), ["MOME01"]);
await flush(mome);
const bhf = await open({ host: "host.sdakft.hu", baseHref: "/bhfhw/", code: "BHF001" });
bhf.logins.adoptHostLogins();
check("a másik intézmény belépőoldalán nincs ott", keys(bhf.logins.storedLogins()), []);

console.log("\nI) a webhely gyökerébe telepített Neptun: a kulcs maga a gépnév");
const root = await open({ host: "neptun.pelda.hu", baseHref: "/", pathname: "/login", code: "ROOT01" });
check("a telepítés címe", root.base.siteKey(), "neptun.pelda.hu");
root.logins.adoptHostLogins();
check("a belépés a helyén marad", keys(root.logins.storedLogins()), ["ROOT01"]);

console.log("\nJ) a <base> nem vihet idegen gépre");
const odd = await open({ host: "neptun.bme.hu", baseHref: "/.//gonosz.example/", pathname: "/hallgatoi/login" });
check("az API címe a saját gépen marad", odd.base.API_BASE, "/hallgatoi/api/");
check("és nem kezdődik //-rel", odd.base.API_BASE.startsWith("//"), false);

console.log("\nK) tükörgépek: a számozott testvérgépek egy telepítésnek számítanak (ELTE, PPKE, Metropolitan)");
const plan9 = { key: "e9:c9", examId: "e9", courseId: "c9", subjectId: "s9", subjectCode: "IP-18", subjectName: "Programozás", fromDate: "2026-12-16T10:00:00" };
const elte5 = await open({ host: "hallgato5.neptun.elte.hu", baseHref: "/", pathname: "/dashboard", code: "ELTE01" });
check("a hallgatói adat kulcsa a gépcsalád", elte5.base.installKey(), "hallgato#.neptun.elte.hu");
check("a pontos cím (belépés, legutóbbi oldal) marad a gép", elte5.base.siteKey(), "hallgato5.neptun.elte.hu");
check("az ezen a gépen tárolt belépés megvan", keys(elte5.logins.storedLogins()), ["ELTE01"]);
await elte5.user.ensureUser();
elte5.addWatch({ ...watch, subjectId: "elte", courseId: "k1", subjectTitle: "Programozás", autoSignup: true });
elte5.planner.addToPlan(plan9);
await flush(elte5);
const elte3 = await open({ host: "hallgato3.neptun.elte.hu", baseHref: "/", pathname: "/dashboard", code: "ELTE01" });
await elte3.user.ensureUser();
check("a másik gépen ott a figyelés", keys(elte3.getWatches()), ["elte:k1"]);
check("az azonnali felvétel beállításával együtt", elte3.getWatches()["elte:k1"]?.autoSignup, true);
check("és a vizsgaterv", keys(elte3.planner.getPlan()), ["e9:c9"]);
check("a tárolt belépés viszont nem megy át a másik gépre", keys(elte3.logins.storedLogins()), []);
const web = await open({ host: "valaki.web.elte.hu", baseHref: "/", pathname: "/neptun", code: "ELTE01" });
await web.user.ensureUser();
check("az egyetem egy másik oldala (nem testvérgép) nem lát figyelést", keys(web.getWatches()), []);
check("se vizsgatervet", keys(web.planner.getPlan()), []);
const plain = await open({ host: "hallgato.neptun.elte.hu", baseHref: "/", pathname: "/dashboard", code: "ELTE01" });
await plain.user.ensureUser();
check("a számozatlan névrokon sem", keys(plain.getWatches()), []);
const ppke2 = await open({ host: "neptun2.ppke.hu", baseHref: "/hallgato_uj/", code: "PPKE01" });
check("PPKE: a kulcs a gépcsalád + az útvonal", ppke2.base.installKey(), "neptun#.ppke.hu/hallgato_uj");
await ppke2.user.ensureUser();
check("a régi (cím nélküli) terv átkerül az első gépen", keys(ppke2.planner.getPlan()), ["p1:c1"]);
await flush(ppke2);
const ppke3 = await open({ host: "neptun3.ppke.hu", baseHref: "/hallgato_uj/", code: "PPKE01" });
await ppke3.user.ensureUser();
check("és a testvérgépen is látszik", keys(ppke3.planner.getPlan()), ["p1:c1"]);
const ppkeOther = await open({ host: "neptun3.ppke.hu", baseHref: "/hallgato2_uj/", code: "PPKE01" });
await ppkeOther.user.ensureUser();
check("más útvonal más telepítés", keys(ppkeOther.planner.getPlan()), []);
const local = await open({ host: "localhost:8788", baseHref: "/hallgato/", code: "LOC001" });
check("egytagú gépnévnél a kapu száma nem változik", local.base.installKey(), "localhost:8788/hallgato");
const ip = await open({ host: "127.0.0.1:8788", baseHref: "/hallgato/", code: "LOC001" });
check("IP-címnél sem", ip.base.installKey(), "127.0.0.1:8788/hallgato");
const deep = await open({ host: "neptun.kar2.pelda.hu", baseHref: "/hallgato/", code: "LOC001" });
check("csak a gépnév első tagjának számai számítanak", deep.base.installKey(), "neptun.kar2.pelda.hu/hallgato");

const failed = results.filter(r => !r).length;
console.log(failed === 0 ? `MIND A(Z) ${results.length} RENDBEN` : `${failed} BUKOTT`);
process.exit(failed ? 1 : 0);
