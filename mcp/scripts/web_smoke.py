"""Smoke test ponta a ponta do SITE contra os três Workers rodando (padrão: wrangler dev local).

    uv run scripts/web_smoke.py [--web http://localhost:8789] [--email dev@example.com]

1. Sem sessão: /api/me → 401; /config.json expõe a URL do MCP; o site estático sai com os cabeçalhos de segurança.
2. O cliente "da casa" só recebe leitura: mesmo pedindo mcp:write no formulário de consentimento, o token não tem escrita.
3. Login pelo site: /auth/login → /authorize (página de login do site) → login dev → /auth/callback → cookie de sessão.
4. Com a sessão: as 5 rotas da /api; POST e rota fora da lista são recusados.
5. Logout: exige mesma origem; depois dele a sessão não vale mais.
"""

import argparse
import base64
import hashlib
import re
import secrets
import sys
from urllib.parse import parse_qs, urlparse

import httpx

sys.stdout.reconfigure(encoding="utf-8")

p = argparse.ArgumentParser()
p.add_argument("--web", default="http://localhost:8789")
p.add_argument("--email", default="dev@example.com")
a = p.parse_args()
WEB = a.web.rstrip("/")
failures = 0


def check(ok: bool, msg: str) -> None:
    global failures
    print(("✔ " if ok else "✘ ") + msg)
    failures += 0 if ok else 1


def cookies_of(r: httpx.Response) -> dict[str, str]:
    out = {}
    for c in r.headers.get_list("set-cookie"):
        k, _, v = c.split(";", 1)[0].partition("=")
        out[k] = v
    return out


def b64url(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def consent_submit(h: httpx.Client, authorize_url: str, scope_tamper: bool) -> httpx.Response:
    """Abre a página de login do auth e envia o login dev (o cookie de vínculo vai à mão: __Host- por http)."""
    page = h.get(authorize_url)
    m = re.search(r'name="handle" value="([^"]+)"', page.text)
    check(page.status_code == 200 and m is not None, "página de login do auth abre")
    check("Entrar no limafinance" in page.text and 'name="scope"' not in page.text,
          "o site aparece como login do próprio limafinance, sem opção de escrita")
    cookie = "; ".join(f"{k}={v}" for k, v in cookies_of(page).items())
    data = {"handle": m.group(1) if m else "", "method": "dev", "email": a.email}
    if scope_tamper:
        data["scope"] = "mcp:write"  # formulário adulterado: o auth tem que ignorar para o site
    return h.post(urlparse(authorize_url)._replace(query="").geturl(), headers={"cookie": cookie}, data=data)


with httpx.Client(timeout=30, follow_redirects=False) as h:
    # 1. sem sessão
    r = h.get(f"{WEB}/api/me")
    check(r.status_code == 401, "/api/me sem sessão → 401")
    cfg = h.get(f"{WEB}/config.json").json()
    check(cfg.get("mcpUrl", "").endswith("/mcp"), f"/config.json → {cfg.get('mcpUrl')}")
    home = h.get(f"{WEB}/")
    csp = home.headers.get("content-security-policy", "")
    check(home.status_code == 200 and "<div id=\"root\">" in home.text, "site estático no ar")
    check("frame-ancestors 'none'" in csp and home.headers.get("x-frame-options") == "DENY",
          "cabeçalhos de segurança no site (CSP + X-Frame-Options)")
    check(h.get(f"{WEB}/lancamentos").status_code == 200, "rota da SPA cai no index.html")
    health = h.get(f"{WEB}/health?deep=1")
    check(health.status_code == 200 and health.json().get("ok") is True, f"/health?deep=1 → {health.text[:120]}")

    # 2. o site só ganha leitura, mesmo com o formulário adulterado
    start = h.get(f"{WEB}/auth/login")
    auth_url = start.headers.get("location", "")
    q = parse_qs(urlparse(auth_url).query)
    client_id, redirect_uri = q["client_id"][0], q["redirect_uri"][0]
    check(q.get("scope") == ["mcp:read offline_access"] and q.get("code_challenge_method") == ["S256"],
          "login do site pede só mcp:read, com PKCE")
    verifier = b64url(secrets.token_bytes(32))
    challenge = b64url(hashlib.sha256(verifier.encode()).digest())
    own = urlparse(auth_url)._replace(query=httpx.QueryParams({
        "response_type": "code", "client_id": client_id, "redirect_uri": redirect_uri,
        "scope": "mcp:read mcp:write offline_access", "state": "t", "code_challenge": challenge,
        "code_challenge_method": "S256", "resource": q["resource"][0],
    }).__str__()).geturl()
    r = consent_submit(h, own, scope_tamper=True)
    code = parse_qs(urlparse(r.headers.get("location", "")).query).get("code", [""])[0]
    issuer = f"{urlparse(auth_url).scheme}://{urlparse(auth_url).netloc}"
    tok = h.post(f"{issuer}/oauth/token", data={
        "grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri, "client_id": client_id,
        "code_verifier": verifier, "resource": q["resource"][0],
    }).json()
    check("mcp:read" in tok.get("scope", "") and "mcp:write" not in tok.get("scope", ""),
          f"token do site sem escrita, mesmo pedindo e adulterando (scope = {tok.get('scope')!r})")

    # 3. login de verdade pelo site
    start = h.get(f"{WEB}/auth/login")
    state_cookie = cookies_of(start).get("__Host-lf_state", "")
    r = consent_submit(h, start.headers["location"], scope_tamper=False)
    cb = r.headers.get("location", "")
    check(cb.startswith(f"{WEB}/auth/callback?"), "auth devolve ao callback do site")
    no_state = h.get(cb)
    check(no_state.headers.get("location") == "/?login=invalido", "callback sem o cookie de state é recusado (login CSRF)")
    # o code foi consumido? não: a recusa acontece antes da troca. Refaz o login inteiro para o caminho feliz.
    start = h.get(f"{WEB}/auth/login")
    state_cookie = cookies_of(start).get("__Host-lf_state", "")
    cb = consent_submit(h, start.headers["location"], scope_tamper=False).headers.get("location", "")
    done = h.get(cb, headers={"cookie": f"__Host-lf_state={state_cookie}"})
    sid = cookies_of(done).get("__Host-lf_session", "")
    set_cookie = " ".join(done.headers.get_list("set-cookie"))
    check(done.status_code == 302 and done.headers.get("location") == "/" and bool(sid), "callback cria a sessão e volta ao painel")
    check("HttpOnly" in set_cookie and "SameSite=Lax" in set_cookie and "Secure" in set_cookie, "cookie de sessão HttpOnly, Secure, SameSite=Lax")
    session = {"cookie": f"__Host-lf_session={sid}"}

    # 4. API com a sessão
    me = h.get(f"{WEB}/api/me", headers=session)
    check(me.status_code == 200 and me.json().get("email") == a.email, f"/api/me → {me.json().get('email') if me.status_code == 200 else me.status_code}")
    for path in ("summary", "trend", "transactions", "recurrences"):
        r = h.get(f"{WEB}/api/{path}", headers=session)
        check(r.status_code == 200 and r.headers.get("cache-control") == "no-store", f"/api/{path} → {r.status_code}")
    check(len(h.get(f"{WEB}/api/trend", headers=session).json().get("months", [])) == 12, "/api/trend: 12 meses")
    check(h.post(f"{WEB}/api/me", headers=session).status_code == 405, "POST na API do site → 405 (só leitura)")
    check(h.get(f"{WEB}/api/tokens", headers=session).status_code == 404, "rota fora da lista → 404")

    # 5. logout
    check(h.post(f"{WEB}/auth/logout", headers=session).status_code == 403, "logout sem Origin → 403")
    out = h.post(f"{WEB}/auth/logout", headers={**session, "origin": WEB})
    check(out.status_code == 204, "logout da mesma origem → 204")
    check(h.get(f"{WEB}/api/me", headers=session).status_code == 401, "depois do logout a sessão não vale mais")

if failures:
    raise SystemExit(f"\n{failures} falha(s) no smoke do site.")
print("\nSite ok.")
