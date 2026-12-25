/* okpick.me 익명 페이지뷰 카운터 — 쿠키·개인정보 없음.
   ?me=1 이면 이 기기에서 전송하지 않음(?me=0 으로 해제). 탭 세션당 경로별 1회만 전송. */
(function () {
  var K = "okpick_me", S = "okpick_pv_", A = "https://okpick-clicks.jinsonamoo.workers.dev/pv";
  try {
    var m = /[?&]me=(1|0)(?:&|#|$)/.exec(location.search);
    if (m) { if (m[1] === "1") localStorage.setItem(K, "1"); else localStorage.removeItem(K); }
  } catch (e) {}
  try { if (localStorage.getItem(K) === "1") return; } catch (e1) {}
  if (location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname)) return;
  var p = String(location.pathname || "/").toLowerCase().replace(/[^a-z0-9\-_/.]/g, "").replace(/\/{2,}/g, "/");
  if (p.indexOf("/") !== 0) p = "/" + p;
  if (p.length > 80) p = p.slice(0, 80);
  var k = S + p;
  try { if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, "1"); } catch (e2) {}
  var body = JSON.stringify({ p: p });
  try {
    if (typeof fetch === "function") {
      fetch(A, { method: "POST", headers: { "Content-Type": "application/json" }, body: body, keepalive: true }).catch(function () {});
    } else if (navigator.sendBeacon) {
      navigator.sendBeacon(A, new Blob([body], { type: "application/json" }));
    }
  } catch (e3) {}
})();
