import { onAuthStateChanged, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, sifreDegistir } from "../veri/auth.js";
import { doc, getDoc } from "../veri/firestore.js";
import { state } from "./state.js";
import { auth, db } from "../veri/init.js";
import { $ } from "../lib/dom.js";
import { tarihiInputaCevir } from "../lib/dates.js";
import { duzenleyebilirMi, yoneticiMi } from "./session.js";
import { disaridanKapat, temizSay } from "../ui/modal.js";

/* Açılış ekranı: ilk karar verilince (giriş ekranı ya da ana uygulama) yumuşakça kaybolur */
const acilisBitir = () => {
  const a = $("acilisEkrani"); if (!a || a.classList.contains("bitti")) return;
  a.classList.add("bitti"); setTimeout(() => a.remove(), 400);
};
setTimeout(acilisBitir, 6000);   // ağ çok yavaşsa kullanıcı beklemesin

onAuthStateChanged(auth, user => {
  if (!user) acilisBitir();
  if (user) {
    state.aktifKullaniciMail = (user.email || "").toLowerCase();
    state.rolHazir = (async () => {
      const onbellekAnahtari = "rol_" + state.aktifKullaniciMail;
      try {
        const sn = await getDoc(doc(db, "kullanicilar", state.aktifKullaniciMail));
        const v = sn.exists() ? sn.data() : null;
        if (!v || v.aktif !== true || !["yonetici", "duzenleyen", "goruntuleyen"].includes(v.rol)) { localStorage.removeItem(onbellekAnahtari); state.aktifRol = ""; return false; }
        state.aktifRol = v.rol; localStorage.setItem(onbellekAnahtari, v.rol); return true;
      } catch (e) {
        console.warn("Rol okunamadı:", e.code || e);
        if (e.code === "permission-denied") { localStorage.removeItem(onbellekAnahtari); state.aktifRol = ""; return false; }
        const eski = localStorage.getItem(onbellekAnahtari);   // internet yoksa son bilinen rol
        if (eski) { state.aktifRol = eski; return true; }
        state.aktifRol = ""; return false;
      }
    })();
    state.rolHazir.then(ok => {
      acilisBitir();
      if (!ok) { showToast("Hesabınız yetkilendirilmemiş. Lütfen yöneticiyle görüşün.", "error"); signOut(auth); return; }
      $("loginScreen").style.display = "none";
      window.servisSahaGoster();   // ana ekran ya da (#is-formlari ise) İş Formları
      if (!$("formTarihi").value) $("formTarihi").value = tarihiInputaCevir();
      showToast("Giriş başarılı, hoş geldin!", "success");
      $("btnKullanicilar").style.display = yoneticiMi() ? "block" : "none";
      const navlar = document.querySelectorAll(".nav-item");
      if (navlar[0]) navlar[0].style.display = duzenleyebilirMi() ? "" : "none";   // görüntüleyen form ekleyemez
      if (!duzenleyebilirMi() && navlar[1]) sekmeyiDegistir("ara", navlar[1]);
    });
  } else {
    state.aktifKullaniciMail = ""; state.aktifRol = ""; state.rolHazir = Promise.resolve(false);
    $("loginScreen").style.display = "flex";
    $("mainApp").style.display = "none";
    if (window.servisSahaGizle) window.servisSahaGizle();
  }
});

$("loginForm").addEventListener("submit", e => {
  e.preventDefault();
  const btn = $("loginBtn");
  btn.innerText = "Bekleyin…"; btn.disabled = true;
  $("loginError").style.display = "none";
  signInWithEmailAndPassword(auth, $("loginEmail").value.trim(), $("loginPassword").value)
    .catch(err => {
      console.error("Giriş hatası:", err.code, err.message);
      const kod = err.code || "";
      const dogruMu = ["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "auth/invalid-email", "auth/validation_failed"].includes(kod);
      $("loginError").textContent = dogruMu
        ? "Giriş başarısız. E-posta ve şifreyi kontrol edin."
        : "Giriş yapılamadı (" + (kod || "bilinmeyen hata") + "). Bu hata e-posta/şifreden değil, ayarlardan olabilir.";
      $("loginError").style.display = "block";
    })
    .finally(() => { btn.innerText = "Giriş yap"; btn.disabled = false; });
});

$("logoutBtn").addEventListener("click", () => signOut(auth));

$("forgotPasswordLink").addEventListener("click", (e) => {
    e.preventDefault();
    temizSay($("resetPasswordModal")); $("resetPasswordModal").style.display = "flex";
});

$("btnResetCancel").addEventListener("click", () => {
    $("resetPasswordModal").style.display = "none";
    $("resetEmail").value = "";
});

$("btnResetSend").addEventListener("click", () => {
    const email = $("resetEmail").value.trim();
    if(!email) { showToast("Lütfen e-posta adresinizi girin.", "error"); return; }
    const btn = $("btnResetSend");
    btn.innerText = "⏳..."; btn.disabled = true;

    sendPasswordResetEmail(auth, email)
    /* Hesabın var olup olmadığı belli edilmez (e-posta taraması yapılamasın): bulunamasa da aynı mesaj gösterilir */
    .catch(error => {
        if (error.code === "auth/user-not-found") return;
        if (error.code === "auth/invalid-email") { showToast("E-posta adresi geçersiz.", "error"); throw error; }
        if (error.code === "auth/too-many-requests") { showToast("Çok fazla deneme yapıldı, biraz sonra tekrar deneyin.", "error"); throw error; }
        console.error("Şifre sıfırlama:", error.code); showToast("Gönderilemedi, bağlantınızı kontrol edip tekrar deneyin.", "error"); throw error;
    })
    .then(() => {
        showToast("Bu adres kayıtlıysa şifre sıfırlama bağlantısı gönderildi.", "success");
        $("resetPasswordModal").style.display = "none";
        $("resetEmail").value = "";
    })
    .catch(() => { })
    .finally(() => { btn.innerText = "Gönder"; btn.disabled = false; });
});

disaridanKapat($("resetPasswordModal"), () => { $("resetPasswordModal").style.display = "none"; $("resetEmail").value = ""; });

/* ===== Şifreyi değiştir (giriş yaptıktan sonra ⋯ menüsünden) ===== */
const sdModal = $("sifreDegistirModal");
const sdKapat = () => { sdModal.style.display = "none"; $("sifreDegistirForm").reset(); $("sdHata").hidden = true; };
const sdHata = m => { $("sdHata").textContent = m; $("sdHata").hidden = false; };
$("btnSifreDegistir").addEventListener("click", () => {
  if (!state.aktifKullaniciMail) return;
  $("sdEposta").value = state.aktifKullaniciMail;   // tarayıcının şifre yöneticisi doğru hesabı güncellesin
  $("sdHesap").textContent = state.aktifKullaniciMail;
  $("sdHata").hidden = true; temizSay(sdModal); sdModal.style.display = "flex";
  setTimeout(() => $("sdMevcut").focus(), 50);
});
$("sdIptal").addEventListener("click", sdKapat);
disaridanKapat(sdModal, sdKapat);
document.addEventListener("keydown", e => { if (e.key === "Escape" && sdModal.style.display === "flex") sdKapat(); });
$("sifreDegistirForm").addEventListener("submit", async e => {
  e.preventDefault();
  const eposta = state.aktifKullaniciMail, mevcut = $("sdMevcut").value, yeni = $("sdYeni").value, yeni2 = $("sdYeni2").value;
  $("sdHata").hidden = true;
  if (!mevcut) { sdHata("Mevcut şifrenizi girin."); return; }
  if (yeni.length < 8) { sdHata("Yeni şifre en az 8 karakter olmalı."); return; }
  if (yeni !== yeni2) { sdHata("Yeni şifreler birbiriyle aynı değil."); return; }
  if (yeni === mevcut) { sdHata("Yeni şifre mevcut şifreyle aynı olamaz."); return; }
  const btn = $("sdKaydet"); btn.disabled = true; btn.textContent = "Bekleyin…";
  try {
    await sifreDegistir(eposta, mevcut, yeni);
    sdKapat();
    showToast("Şifreniz değiştirildi.", "success");
  } catch (err) {
    console.warn("Şifre değiştirme:", err.code || err);
    const k = err.code || "";
    sdHata(k === "auth/invalid-credential" ? "Mevcut şifre hatalı."
      : k === "auth/too-many-requests" ? "Çok fazla deneme yapıldı, biraz sonra tekrar deneyin."
      : k === "auth/ayni-sifre" ? "Yeni şifre eskisiyle aynı olamaz."
      : k === "auth/zayif-sifre" ? "Yeni şifre çok zayıf; harf ve rakam karıştırarak daha uzun bir şifre seçin."
      : "Şifre değiştirilemedi. Bağlantınızı kontrol edip tekrar deneyin.");
  } finally { btn.disabled = false; btn.textContent = "Değiştir"; }
});
