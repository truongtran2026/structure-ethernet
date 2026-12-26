// Vercel Routing Middleware: trang đăng nhập + phiên cookie + đăng xuất cho toàn bộ site tĩnh.
// Tài khoản/mật khẩu lấy từ biến môi trường BASIC_AUTH_USER / BASIC_AUTH_PASSWORD (không lưu trong code).
// Chưa đặt biến → chặn hết (an toàn mặc định).
//
// Phiên: cookie "<hết hạn>.<chữ ký>", chữ ký = HMAC-SHA256(khóa = mật khẩu, nội dung = user|hết hạn).
// Đổi mật khẩu trên Vercel ⇒ mọi phiên cũ tự mất hiệu lực.

export const config = { matcher: "/:path*" };

const COOKIE = "se_session";
const MAX_AGE = 7 * 24 * 3600; // 7 ngày
const enc = new TextEncoder();

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sign(secret, message) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function makeToken(user, pass) {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  return `${exp}.${await sign(pass, `${user}|${exp}`)}`;
}

async function isValidToken(token, user, pass) {
  const [exp, sig] = (token || "").split(".");
  if (!exp || !sig || !/^\d+$/.test(exp) || Number(exp) < Date.now() / 1000) return false;
  return safeEqual(sig, await sign(pass, `${user}|${exp}`));
}

function readCookie(request, name) {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

// Chỉ cho chuyển hướng về đường dẫn nội bộ, chặn open redirect ("//evil.com", "http://…").
function safeNext(value) {
  return typeof value === "string" && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/\\")
    ? value
    : "/";
}

function redirect(location, cookie) {
  const headers = { Location: location, "Cache-Control": "no-store" };
  if (cookie) headers["Set-Cookie"] = cookie;
  return new Response(null, { status: 303, headers });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function loginPage(next, error, status = 200) {
  const html = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Đăng nhập · Frame Structure</title>
<style>
:root{--bg:#f5f6f8;--surface:#fff;--surface2:#f0f2f5;--border:#dde1e7;--bstrong:#c3c9d2;--text:#1b2230;--muted:#5f6b7c;--accent:#2856d6;--on-accent:#fff;--soft:#e6edfd;--err:#b42318;--err-bg:#fdecea;
--l2:#3b6fd8;--l2b:#dbe8ff;--l3:#2f9445;--l3b:#dcf3dc;--l4:#c98410;--l4b:#fdebc8;--tn:#8250d8;--tnb:#ece1fb;--pl:#9a8f80;--plb:#eeebe6;--tr:#cc3f55;--trb:#fbe0e3;
--mono:ui-monospace,"Cascadia Mono",Consolas,"Liberation Mono",monospace;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#0f1218;--surface:#171b23;--surface2:#1f2430;--border:#2c3341;--bstrong:#404a5c;--text:#e6e9ef;--muted:#98a2b3;--accent:#7da2ff;--on-accent:#0b1020;--soft:#1d2a4a;--err:#ff8a80;--err-bg:#3a1714;
--l2:#6d9bff;--l2b:#1b2d55;--l3:#58c46f;--l3b:#173a20;--l4:#e6a93a;--l4b:#3d2e0e;--tn:#a983f0;--tnb:#2f1f52;--pl:#b0a493;--plb:#302c27;--tr:#f06b7f;--trb:#46191f;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);background:var(--bg);color:var(--text);font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.brand{position:relative;overflow:hidden;display:flex;flex-direction:column;justify-content:center;gap:28px;padding:56px clamp(32px,6vw,88px);background:radial-gradient(900px 500px at 0% 0%,var(--soft),transparent 70%),var(--surface2);border-right:1px solid var(--border)}
.logo{display:flex;align-items:center;gap:12px;font-weight:700;font-size:1.15rem;letter-spacing:.2px}
.mark{display:flex;gap:3px;align-items:flex-end}.mark i{display:block;width:7px;height:26px;border-radius:2px}
.brand h2{margin:0;font-size:clamp(1.6rem,2.6vw,2.3rem);line-height:1.2;letter-spacing:-.01em;max-width:18em}
.brand h2 em{font-style:normal;color:var(--accent)}
.lead{margin:0;color:var(--muted);max-width:34em;font-size:1rem}
.strip{display:flex;height:46px;border-radius:10px;overflow:hidden;border:1px solid var(--bstrong);background:var(--surface);box-shadow:0 1px 2px rgba(16,24,40,.08)}
.strip span{display:flex;align-items:center;justify-content:center;font:600 .68rem var(--mono);border-right:1px solid var(--bstrong);min-width:0;overflow:hidden;white-space:nowrap}
.strip span:last-child{border-right:0}
.c-l2{background:var(--l2b);color:var(--l2);flex:14}.c-tn{background:var(--tnb);color:var(--tn);flex:6}.c-l3{background:var(--l3b);color:var(--l3);flex:20}.c-l4{background:var(--l4b);color:var(--l4);flex:20}.c-pl{background:var(--plb);color:var(--pl);flex:26}.c-tr{background:var(--trb);color:var(--tr);flex:5}
.bits{display:grid;grid-template-columns:repeat(32,1fr);gap:3px}
.bits i{aspect-ratio:1;border-radius:3px;background:var(--l3);opacity:.25}
.bits i:nth-child(-n+8){background:var(--l2)}.bits i:nth-child(n+9):nth-child(-n+16){background:var(--tn)}.bits i:nth-child(n+17):nth-child(-n+24){background:var(--l4)}.bits i:nth-child(n+25){background:var(--tr)}
.bits i:nth-child(3n),.bits i:nth-child(7n+1){opacity:.85}
.cap{margin:-14px 0 0;font:.72rem var(--mono);color:var(--muted)}
.tags{display:flex;flex-wrap:wrap;gap:8px;margin:0;padding:0;list-style:none}
.tags li{padding:4px 12px;border:1px solid var(--bstrong);border-radius:999px;background:var(--surface);font-size:.82rem;color:var(--muted)}
.tags b{color:var(--text);font-weight:600}
.pane{display:grid;place-items:center;padding:32px 20px}
.card{width:100%;max-width:400px;background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:34px 30px;box-shadow:0 10px 30px rgba(16,24,40,.08),0 1px 3px rgba(16,24,40,.08)}
.card h1{font-size:1.45rem;margin:0 0 4px;letter-spacing:-.01em}
.sub{margin:0 0 22px;color:var(--muted);font-size:.92rem}
.card .mark{display:none;margin-bottom:16px}
label{display:block;font-size:.85rem;font-weight:600;margin:16px 0 6px}
.field{position:relative}
input{width:100%;padding:11px 13px;border:1px solid var(--bstrong);border-radius:9px;background:var(--bg);color:var(--text);font:inherit;transition:border-color .15s,box-shadow .15s}
input:hover{border-color:var(--muted)}
input:focus{outline:0;border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 28%,transparent)}
#p{padding-right:64px}
.eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:auto;margin:0;padding:5px 9px;border:0;border-radius:6px;background:transparent;color:var(--accent);font-weight:600;font-size:.78rem;font-family:inherit;cursor:pointer}
.eye:hover{background:var(--soft)}.eye:focus-visible{outline:2px solid var(--accent)}
.go{width:100%;margin-top:24px;padding:12px;border:0;border-radius:9px;background:var(--accent);color:var(--on-accent);font:inherit;font-weight:700;cursor:pointer;transition:filter .15s,transform .1s}
.go:hover{filter:brightness(1.08)}.go:active{transform:translateY(1px)}.go:focus-visible{outline:3px solid color-mix(in srgb,var(--accent) 40%,transparent);outline-offset:2px}
.go[disabled]{opacity:.75;cursor:progress}
.err{display:flex;gap:8px;align-items:flex-start;background:var(--err-bg);color:var(--err);border:1px solid color-mix(in srgb,var(--err) 35%,transparent);padding:10px 12px;border-radius:9px;font-size:.88rem;margin-bottom:6px}
.err:before{content:"!";flex:none;width:18px;height:18px;border-radius:50%;background:var(--err);color:var(--err-bg);font:700 .75rem/18px system-ui;text-align:center}
.foot{margin:18px 0 0;text-align:center;font-size:.78rem;color:var(--muted)}
@media (max-width:860px){body{grid-template-columns:1fr}.brand{display:none}.card .mark{display:flex}.pane{padding:20px 14px;align-items:start;padding-top:8vh}.card{padding:28px 22px}}
@media (prefers-reduced-motion:no-preference){.bits i{animation:bt 3.2s ease-in-out infinite}.bits i:nth-child(odd){animation-delay:-1.4s}@keyframes bt{50%{transform:scale(.8)}}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
</style></head><body>
<aside class="brand" aria-hidden="true">
  <div class="logo"><span class="mark"><i style="background:var(--l2)"></i><i style="background:var(--tn);width:4px"></i><i style="background:var(--l3)"></i><i style="background:var(--tr);width:4px"></i></span>Frame Structure</div>
  <h2>Nhìn thấu từng <em>byte, từng bit</em> của một khung.</h2>
  <p class="lead">Học cấu trúc khung bằng cách thu gọn và bung ra theo từng cấp: header IP/Ethernet, ghép kênh truyền dẫn PDH, SDH, OTN và sơ đồ chân đầu nối.</p>
  <div class="strip"><span class="c-l2">ETH</span><span class="c-tn">VLAN</span><span class="c-l3">IPv4</span><span class="c-l4">TCP</span><span class="c-pl">Payload</span><span class="c-tr">FCS</span></div>
  <div class="bits"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
  <p class="cap">màu theo lớp: liên kết · thẻ VLAN · mạng · giao vận · dữ liệu · kiểm lỗi</p>
  <ul class="tags"><li><b>IP</b> / Ethernet</li><li><b>Truyền dẫn</b> PDH · SDH · OTN</li><li><b>Đấu nối</b> chân &amp; cáp</li></ul>
</aside>
<main class="pane">
<form class="card" method="post" action="/login" id="f">
  <div class="mark" aria-hidden="true"><i style="background:#3b6fd8"></i><i style="background:#8250d8;width:4px"></i><i style="background:#2f9445"></i><i style="background:#d0475a;width:4px"></i></div>
  <h1>Đăng nhập</h1>
  <p class="sub">Vào Frame Structure để xem cấu trúc khung.</p>
  ${error ? `<div class="err" role="alert">${escapeHtml(error)}</div>` : ""}
  <input type="hidden" name="next" value="${escapeHtml(next)}">
  <label for="u">Tài khoản</label><div class="field"><input id="u" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus></div>
  <label for="p">Mật khẩu</label><div class="field"><input id="p" name="password" type="password" autocomplete="current-password" required><button type="button" class="eye" id="eye" aria-controls="p" aria-pressed="false">Hiện</button></div>
  <button type="submit" class="go" id="go">Đăng nhập</button>
  <p class="foot">Phiên đăng nhập có hiệu lực 7 ngày.</p>
</form>
</main>
<script>
(function(){var p=document.getElementById("p"),e=document.getElementById("eye"),f=document.getElementById("f"),g=document.getElementById("go");
e.addEventListener("click",function(){var s=p.type==="password";p.type=s?"text":"password";e.textContent=s?"Ẩn":"Hiện";e.setAttribute("aria-pressed",s?"true":"false")});
f.addEventListener("submit",function(){g.disabled=true;g.textContent="Đang đăng nhập…"});
window.addEventListener("pageshow",function(){g.disabled=false;g.textContent="Đăng nhập"})})();
</script>
</body></html>`;
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY" },
  });
}

export default async function middleware(request) {
  const url = new URL(request.url);
  const user = process.env.BASIC_AUTH_USER;
  const pass = process.env.BASIC_AUTH_PASSWORD;
  if (!user || !pass) {
    return new Response("Trang chưa được cấu hình tài khoản đăng nhập.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const secure = url.protocol === "https:" ? "; Secure" : "";

  if (url.pathname === "/logout") {
    return redirect("/login", `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`);
  }

  const loggedIn = await isValidToken(readCookie(request, COOKIE), user, pass);

  if (url.pathname === "/login") {
    if (request.method === "POST") {
      let form;
      try {
        form = await request.formData();
      } catch {
        return loginPage("/", "Dữ liệu đăng nhập không hợp lệ.", 400);
      }
      const next = safeNext(String(form.get("next") || "/"));
      const okUser = safeEqual(String(form.get("username") || ""), user);
      const okPass = safeEqual(String(form.get("password") || ""), pass);
      if (okUser && okPass) {
        const token = await makeToken(user, pass);
        return redirect(next, `${COOKIE}=${token}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; SameSite=Lax${secure}`);
      }
      return loginPage(next, "Sai tài khoản hoặc mật khẩu.", 401);
    }
    return loggedIn ? redirect(safeNext(url.searchParams.get("next"))) : loginPage(safeNext(url.searchParams.get("next")));
  }

  if (loggedIn) return; // phiên hợp lệ → Vercel trả file tĩnh như bình thường

  // Chưa đăng nhập: điều hướng trang → về trang đăng nhập; tài nguyên (js/css/data) → 401.
  const wantsHtml = (request.headers.get("accept") || "").includes("text/html");
  if (request.method === "GET" && wantsHtml) {
    return redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  return new Response("Cần đăng nhập.", { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
