# Üzemeltetés: Cloudflare deploy

A weboldal és a script ugyanabból a repóból megy ki, két ággal:

- **`main`** a fejlesztési ág. Ami ide kerül, az nyilvános, de **nem** élesedik.
- **`release`** a kiadási ág. Ami ide kerül, az automatikusan élesedik, és a
  Tampermonkey-t használó felhasználók a frissített scriptet is maguktól megkapják.

A kiadás így tudatos második lépés: egy véletlen `git push` a `main`-re nem jut
el a felhasználókhoz. Ehhez a Cloudflare-en a production ágnak a `release`-nek
kell lennie (lásd 1. pont, 5. lépés); amíg ott a `main` áll, a `main` élesedik.

**Felállás:** Cloudflare **Worker + static assets** (`wrangler.jsonc`). A `site/`
mappát a Workers assets szolgálja ki, a `worker/` mappában lévő kód pedig
kizárólag az `/api/*` és az `/admin` útvonalakon fut (`run_worker_first`).

> A régi Pages Functions modell (`functions/` mappa) itt **nem** működik: a
> Cloudflare ilyenkor „csak statikus assetek” projektként hozza létre, amihez
> nem enged környezeti változót adni — és az API-végpont sem jön létre. Ha a
> dashboardon ezt látod:
> *„Variables cannot be added to a Worker that only has static assets”*,
> akkor a projektben nincs Worker kód. A `wrangler.jsonc` `main` mezője oldja meg.

## 1. A projekt bekötése (egyszeri)

1. Lépj be a [dash.cloudflare.com](https://dash.cloudflare.com) oldalon.
2. **Workers & Pages** → **Create** → **Import a repository** → `rozsadomb/neptun-powerup`.
3. Build beállítások:

   | Mező | Érték |
   |---|---|
   | Build command | `npm run build:site` |
   | Deploy command | `npx wrangler deploy` |
   | Root directory | *(üresen hagyni)* |

   A többit a `wrangler.jsonc` adja (projektnév, statikus mappa, API-útvonal),
   a Node verziót pedig a `.node-version` fájl (22 — a wrangler ennél régebbivel nem fut).
4. **Deploy**. Egy-két perc múlva él a `https://<projekt>.workers.dev` címen.
5. **Production ág.** A Worker → **Settings** → **Build** → **Branch control** alatt
   a production ág legyen `release` (alapból a repó alapága, a `main`). Ugyanitt az
   **Enable Preview Builds** kapcsoló dönti el, hogy a többi ág (így a `main`)
   pushaira fusson-e előnézeti build; az élesbe az sem kerül ki.

Ha a projekt már létezik és statikus assetként jött létre, nem kell újra
létrehozni: elég egy push a `wrangler.jsonc`-vel, a következő build már
Workerként deployol, és megjelenik a **Variables and Secrets** szekció.

## 2. A visszajelzés-űrlap bekapcsolása (ide kell a token)

Az űrlap GitHub issue-t nyit a repóban. Ehhez egy token kell, amit **csak**
erre a repóra és **csak** issue-írásra adunk ki.

1. GitHub → [Fine-grained personal access token](https://github.com/settings/personal-access-tokens/new)
   - **Repository access:** Only select repositories → `neptun-powerup`
   - **Permissions → Repository permissions → Issues:** `Read and write`
   - (Minden más maradjon `No access`.)
2. Cloudflare → a `neptun-powerup` Worker → **Settings** → **Variables and secrets** → **Add**:

   | Név | Típus | Érték |
   |---|---|---|
   | `GITHUB_TOKEN` | **Secret** | a most kapott token |

   A `GITHUB_REPO` értéke a `wrangler.jsonc` `vars` szekciójából jön, azt nem kell felvenni.
3. Mentés után **Deployments** → a legutóbbi deploy → **Retry**, hogy a token életbe lépjen.

Az ellenőrzéshez hívd meg a **https://neptun-powerup.com/api/health** címet: megmondja,
be van-e állítva mindkettő (az értéküket sosem mutatja).

Amíg ez nincs beállítva, az űrlap udvarias hibaüzenetet ad, és a felhasználót a
GitHub issue-khoz irányítja — tehát semmi nem törik el.

## 2b. A bejelentések privát tárolója és az admin oldal (GDPR)

Az űrlapon megadott email cím **nem kerül a nyilvános GitHub issue-ba**: oda csak a
bejelentés szövege megy. A teljes bejelentést (szöveg + a megadott email cím) a Worker
egy privát Cloudflare KV-tárolóba teszi az issue számához kötve, ahonnan
`FEEDBACK_TTL_DAYS` (alapból 90) nap után magától törlődik. A karbantartó a
**https://neptun-powerup.com/admin** oldalon látja őket egy tokennel: onnan tud emailt
írni, elolvasni a szöveget, és törölni.

Amíg ez nincs beállítva, semmi nem törik el: az issue megnyílik, az űrlap pedig
megmondja a bejelentőnek, hogy az email címét most nem tudta elmenteni.

1. **KV-névtér létrehozása** (egyszer). Helyben, bejelentkezve:

   ```bash
   npx wrangler login
   ```

   ```bash
   npx wrangler kv namespace create FEEDBACK
   ```

   A kimenetben egy `id` van. (Dashboardon ugyanez: **Storage & Databases** → **KV** →
   **Create**, a név tetszőleges, az ID-t onnan is kimásolhatod.)
2. Az ID-t a `wrangler.jsonc` `kv_namespaces` sorába kell írni, és a sort bekapcsolni
   (a fájlban ki van kommentezve, a helye jelölve). A `binding` maradjon `FEEDBACK`.
3. **Admin token.** Generálj egy hosszú, véletlen értéket:

   ```bash
   openssl rand -hex 32
   ```

   Cloudflare → a Worker → **Settings** → **Variables and secrets** → **Add**:

   | Név | Típus | Érték |
   |---|---|---|
   | `ADMIN_TOKEN` | **Secret** | a generált érték |

4. Push (a `wrangler.jsonc` változása miatt), majd a **/api/health** mutatja:
   `feedbackStoreConfigured: true`, `adminTokenConfigured: true`.
5. Nyisd meg a **/admin** oldalt, add meg a tokent. A böngésző megjegyzi
   (a „Kilépés” gomb törli).

A megőrzési időt a `wrangler.jsonc` `FEEDBACK_TTL_DAYS` értéke szabja meg; az űrlap
és az adatkezelési tájékoztató a számot a `/api/health`-ből olvassa, tehát elég itt
átírni. A korábbi issue-kban kézzel bent maradt email címeket a GitHubon kell
kiszerkeszteni, és az issue „edited” előzményéből is törölni (a szerkesztési előzmény
mellett a három pont → *Delete*), különben ott továbbra is látható marad.

## 2c. Telepítés-számláló az admin oldalon (Analytics Engine)

A `/npu.user.js` letöltései a Workeren mennek át (`run_worker_first`), és a Worker
minden letöltésről egy adatpontot ír a Workers Analytics Engine-be: nap, fajta
(telepítés-kattintás / napi frissítés-ellenőrzés / teljes letöltés), böngésző-család,
ország, a válasz státusza. IP-címet, sütit nem tárol. Az admin oldal **Telepítések**
blokkja innen számol: a tegnapi háttérkérések száma az aktív telepítések becslése,
mert a Tampermonkey naponta kb. egyszer ellenőrzi a frissítést minden telepítésről.

A frissítés-ellenőrzést a Worker az `Accept: text/x-userscript-meta` fejlécről ismeri
fel (ezt küldi a Tampermonkey, a Violentmonkey és a Greasemonkey az `@updateURL`-re),
és arra csak a szkript fejlécblokkját adja vissza, ahogy a GreasyFork és az OpenUserJS:
az `@version` ott van, a teljes fájl csak telepítéskor és tényleges frissítéskor megy.
2026-09-11 előtt a számláló Range-fejlécet figyelt, amit a Tampermonkey nem küld, ezért
az addigi napokon az ellenőrzések a „letöltés” oszlopban vannak.

A kötés a `wrangler.jsonc`-ben van (`INSTALLS` → `npu_installs`), az adathalmaz az
első íráskor magától létrejön; a deploy után a számlálás már megy. A lekérdezéshez
a Cloudflare SQL API-ja kell, ehhez két secret:

1. **API-token.** Cloudflare → profil (jobb felül) → **API Tokens** → **Create Token** →
   **Create Custom Token**: *Permissions* → **Account** · **Account Analytics** · **Read**,
   *Account Resources* → a saját fiók. Más jog nem kell.
2. **Account ID.** A dashboard bármelyik Worker-oldalán jobb oldalt, vagy:

   ```bash
   npx wrangler whoami
   ```

3. Mindkettő secretként (a kérdésre az értéket kell beírni):

   ```bash
   npx wrangler secret put CF_ANALYTICS_TOKEN
   ```

   ```bash
   npx wrangler secret put CF_ACCOUNT_ID
   ```

4. A **/api/health** mutatja: `installStatsConfigured: true` (kötés) és
   `installQueryConfigured: true` (secretek). A **/admin** oldalon ezután megjelenik a
   blokk; amíg a secretek hiányoznak, a blokk ezt írja ki, minden más megy tovább.

Az Analytics Engine az ingyenes csomagban is elérhető (napi százezres nagyságrendű
adatpont belefér), az adatot kb. három hónapig őrzi, ezért az admin oldal legfeljebb
90 napot mutat.

## 2d. Az űrlap védelme visszaélés ellen

A jegyek a te GitHub-fiókodból nyílnak, ezért az űrlap nem hívható korlátlanul:

- **Kliensenként percenként 3 kérés.** A `wrangler.jsonc` `ratelimits` kötése (`FEEDBACK_RATE`); külön
  beállítani nem kell, a deploy hozza. A kliens címe csak a korlátozó kulcsa, sehova nem mentjük.
- **Naponta összesen legfeljebb 40 jegy**, akárhány címről jön. A Worker a KV-ban számolja
  (`quota:ÉÉÉÉ-HH-NN` kulcs, két nap után magától eltűnik). Más határ a `FEEDBACK_DAILY_LIMIT`
  változóval adható meg (`wrangler.jsonc`, `vars`). KV nélkül ez a határ nem él.
- **Az `@említés` és a más repóra mutató hivatkozás hatástalan** a nyilvános jegyben (láthatatlan
  elválasztó kerül bele), így a szöveg nem értesíthet idegeneket a nevedben. A privát másolat az eredeti.

A határon túl az űrlap 429-es választ és érthető üzenetet ad. Az **/api/health**
`feedbackRateLimitConfigured: true` értéke mutatja, hogy a kliensenkénti korlát be van kötve.

## 3. Saját domain — `neptun-powerup.com`

A projekt címe **https://neptun-powerup.com**; a script fejléce (`src/meta.txt`) és a
weboldal metaadatai már erre mutatnak.

A Cloudflare-oldali bekötés:

1. Ha a domain még nem a Cloudflare-nél van: **Account home** → **Domains** → **Add a domain**,
   majd a névszervereket (nameserver) állítsd át a regisztrátornál a kapott Cloudflare-esekre.
   Ez néhány perctől pár óráig tart, amíg átáll.
2. **Workers & Pages** → `neptun-powerup` → **Domains & Routes** → **Add** → **Custom domain**.
3. Add meg: `neptun-powerup.com`, majd ismételd meg a `www.neptun-powerup.com` címmel is,
   ha azt is szeretnéd (a Cloudflare a DNS-rekordot magától felveszi).

Ha később mégis változna a cím, ezeket kell átírni (és utána verziót emelni + pusholni,
különben a meglévő telepítések a régi címről próbálnának frissülni):

- `src/meta.txt` → `@homepageURL`, `@supportURL`, `@downloadURL`, `@updateURL`
- `site/index.html`, `site/visszajelzes.html` → `canonical` és `og:url`
- `README.md` → a fejlécben lévő link

## 4. Új verzió kiadása

```bash
npm version patch --no-git-tag-version   # vagy minor / major
npm test                                 # build:site + tesztek (a site-konzisztenciát is nézi)
git add -A && git commit -m "vX.Y.Z: ..."
git push origin main                     # nyilvános, de még nem éles
git push origin main:release             # KIADÁS: ettől élesedik
```

Ha a `main` tetején olyan commit ül, ami még nem mehet ki, a kiadás egy korábbi
commitig megy: `git push origin <commit>:release`. A `release` ágra csak előre
lehet tolni (sosem `--force`), és mindig olyan commitot, ami a `main`-en is megvan.

A kézi `npx wrangler deploy` (Node 22 kell: `nvm use 22`) megkerüli az ágakat: azt
élesíti, ami éppen a gépeden a munkakönyvtárban van, kiadatlan változásokkal együtt.
Csak vészhelyzetre való, és csak a kiadott commitot kicsekkolva.

A verziószám egyetlen helyen él, a `package.json`-ban: a build innen süti bele a
szkript fejlécébe (`site/npu.user.js`) és a weboldal bemutatóiba (`site/demo.js`,
a `src/site/demo.ts`-ből). Mindkettő generált fájl, nincs a gitben; a deploy a
frissen buildelt `site/` mappát tölti fel. A `test/site.test.mjs` bukik, ha a
HTML-ben kézzel beírt verziószám vagy a szkript CSS-ének másolata van, és a
`.githooks/pre-push` (egyszeri bekapcsolás: `git config core.hooksPath .githooks`)
push előtt lefuttatja az `npm test`-et, így elavult bemutató nem mehet ki.

A Cloudflare git-integrációja a `release` ág minden pushára deployol
(`npm run build:site` + `npx wrangler deploy`). A Tampermonkey néhány órán belül észreveszi az új verziószámot a
`@updateURL`-en, és frissíti a felhasználók scriptjét.

> A verziószámot mindig emelni kell, különben a Tampermonkey nem tekinti frissítésnek.

## 5. Helyi próba

Node 22 kell hozzá (`nvm use 22`), mert a wrangler ennél régebbivel nem indul.

```bash
npm run build:site
npx wrangler dev --port 8788
```

Ekkor a statikus oldal és az `/api/feedback` is fut. A GitHub-token nélkül az
űrlap a „még nincs beállítva” ágra fut; tokennel együtt így próbálható:

```bash
npx wrangler dev --port 8788 \
  --var GITHUB_TOKEN:<token> --var GITHUB_REPO:rozsadomb/neptun-powerup
```

A privát tároló és az admin oldal is kipróbálható helyben. Ehhez a KV-kötés legyen
bekapcsolva a `wrangler.jsonc`-ben (helyi módban az id-t a wrangler nem ellenőrzi,
a KV a gépeden, a `.wrangler/` mappában él), a token pedig változóként adható:

```bash
npx wrangler dev --port 8788 --var ADMIN_TOKEN:proba
```

Utána a http://localhost:8788/admin oldalon a `proba` tokennel lehet belépni.

## 6. A régi weboldal visszaállítása

Két korábbi változat van megőrizve gitben:

- `regi-weboldal` (ág és tag): a 2026-09-02-i újratervezés előtti, első weboldal;
- `weboldal-v2` (tag): a 2026-10-02-i plakát-újratervezés előtti, második weboldal
  (Geist és Bricolage betűk, bento-rács, készülékkeretes bemutató).

Ha vissza kell hozni valamelyiket, két út van (a példák a `regi-weboldal` tagre
mutatnak, a `weboldal-v2` ugyanígy használható):

**Gitből, tartósan** (a `main`-re kerül, és a push után magától élesedik):

```bash
git checkout regi-weboldal -- site
git commit -m "Weboldal: visszaállás a régi változatra"
git push
```

Ez csak a `site/` mappát állítja vissza; a szkript, a worker és a build érintetlen
marad. (A `site/fonts/` mappa a régi változatban nem létezett, a checkout azt is
eltünteti, ez rendben van.) Az új változat ugyanígy visszahozható a `main` korábbi
commitjából.

**Cloudflare-en, azonnal, git nélkül:** a Worker **Deployments** listájában bármelyik
korábbi deploy mellett van **Rollback**. Ez percek alatt visszaáll, de a következő
push újra a `main` tartalmát élesíti, ezért hosszabb távra a git-utat használd.
