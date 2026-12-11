/* Duman testi: gerçek tarayıcıda uygulamayı (Supabase/veri katmanı SAHTE modüllerle) açar, sekmeleri gezer ve
   konsolda hata / yakalanmamış istisna olmadığını doğrular. Ağ ve gerçek veri gerekmez.
   Kullanım:  npm run test:smoke      (ilk kez:  npx playwright install chromium)
   Ortam:     CHROMIUM_PATH=/yol/chrome  (isteğe bağlı) */
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sahte = path.join(kok, "tests/smoke/stubs");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };
/* Veri katmanı dosyaları sahte karşılıklarıyla değiştirilir (src/veri/*.js → tests/smoke/stubs/veri-*.js) */
const degisim = { "/src/veri/firestore.js": "veri-firestore.js", "/src/veri/auth.js": "veri-auth.js", "/src/veri/client.js": "veri-client.js" };

const sunucu = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split("?")[0]).replace(/\/$/, "/index.html");
  let f = degisim[p] ? path.join(sahte, degisim[p]) : path.join(kok, p);
  if (!fs.existsSync(f)) f = path.join(kok, "public", p);
  if (!f.startsWith(kok) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": mime[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res);
});
await new Promise(r => sunucu.listen(0, r));
const port = sunucu.address().port;
const tarayici = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ["--no-sandbox"] });

async function senaryo(ad, girisli) {
  const sayfa = await tarayici.newPage({ viewport: { width: 420, height: 900 } });
  const hatalar = [];
  sayfa.on("pageerror", e => hatalar.push("PAGEERROR: " + e.message));
  sayfa.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) hatalar.push("console.error: " + m.text()); });
  if (girisli) await sayfa.addInitScript(() => { window.__FAKE_USER__ = { email: "test@enorpa.com", uid: "u1" }; });
  await sayfa.route("**/*", r => { const u = new URL(r.request().url()); return u.hostname === "localhost" || u.hostname === "127.0.0.1" ? r.continue() : r.fulfill({ status: 200, contentType: "text/plain", body: "" }); });
  await sayfa.goto(`http://localhost:${port}/`, { waitUntil: "load" });
  await sayfa.waitForTimeout(1200);
  let hub = null;
  if (girisli) {
    /* Girişten sonra doğrudan İş Formları açılır; ızgara düğmesi uygulamalar ekranını açar, İş Formları kartı geri döner */
    const ilk = await sayfa.evaluate(() => ({ hub: getComputedStyle(document.getElementById("hubEkrani")).display, app: getComputedStyle(document.getElementById("mainApp")).display }));
    await sayfa.click("#btnServisSaha"); await sayfa.waitForTimeout(300);
    hub = await sayfa.evaluate(() => ({ gorunur: getComputedStyle(document.getElementById("hubEkrani")).display, kart: document.querySelectorAll("#ssListe .ss-kart").length,
      isFormlari: !!document.querySelector('#ssListe [data-uyg="is-formlari"]') }));
    hub.ilk = ilk;
    await sayfa.click('#ssListe [data-uyg="is-formlari"]'); await sayfa.waitForTimeout(300);
    for (const n of await sayfa.$$(".nav-item")) { await n.click().catch(() => {}); await sayfa.waitForTimeout(200); }
    await sayfa.fill("#aiSoru", "merhaba").catch(() => {});
    await sayfa.fill("#aramaKutusu", "test").catch(() => {});
    await sayfa.waitForTimeout(500);
  }
  const gorunur = await sayfa.evaluate(() => ({ giris: getComputedStyle(document.getElementById("loginScreen")).display, ana: getComputedStyle(document.getElementById("mainApp")).display,
    akis: document.getElementById("canliAkanlar").textContent, bakim: document.getElementById("yaklasanKart").textContent }));
  await sayfa.close();
  assert.deepEqual(hatalar, [], `${ad}: konsol hataları`);
  return { ...gorunur, hub };
}

try {
  const anon = await senaryo("oturumsuz", false);
  assert.notEqual(anon.giris, "none", "oturumsuz: giriş ekranı görünmeli");
  assert.equal(anon.ana, "none", "oturumsuz: ana uygulama gizli olmalı");
  const auth = await senaryo("oturumlu", true);
  assert.equal(auth.giris, "none", "oturumlu: giriş ekranı gizlenmeli");
  assert.deepEqual(auth.hub.ilk, { hub: "none", app: "block" }, "oturumlu: girişte doğrudan İş Formları açılmalı");
  assert.equal(auth.hub.gorunur, "block", "ızgara düğmesi uygulamalar ekranını açmalı");
  assert.ok(auth.hub.kart >= 9 && auth.hub.isFormlari, "ana ekranda İş Formları dahil tüm uygulama kartları olmalı");
  assert.notEqual(auth.ana, "none", "oturumlu: ana uygulama görünmeli");
  // Gerileme: kesme işareti ve ters bölü olduğu gibi görünmeli (eskiden "Ali\\'nin" çıkıyordu)
  assert.match(auth.akis, /ALİ'NİN SERASI/, "akış: firma adı kesme işaretiyle görünmeli");
  assert.match(auth.akis, /Kazan'ın basıncı düşüktü \\ ayarlandı/, "akış: açıklama bozulmadan görünmeli");
  assert.doesNotMatch(auth.akis + auth.bakim, /\\'/, "hiçbir yerde \\' görünmemeli");
  // Gerileme: kartta bakım rozeti ve Kopyala butonu (eskiden hiç çıkmıyordu)
  assert.match(auth.akis, /Bakıma 3 gün/, "akış kartı: bakım rozeti");
  assert.match(auth.akis, /Kopyala/, "akış kartı: Kopyala butonu");
  assert.match(auth.bakim, /Yaklaşan bakımlar/, "bakım listesi görünmeli");
  console.log("✔ duman testi geçti (oturumsuz + oturumlu, sekmeler gezildi, konsol temiz)");
} finally { await tarayici.close(); sunucu.close(); }
