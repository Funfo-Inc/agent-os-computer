-- The remote entrance's check (remote-entrance.conf): a browser this Mac
-- approved gets through, and nothing else. Step 3 of
-- docs/plans/mac-remote-access.md.
--
-- Which browsers those are is kept by the VM tool on the Mac
-- (RemoteAccess.swift), and asked over a socket shared into this container
-- alone, with a secret made at each start. A session is a cookie of 64
-- letters and digits; the answer for one is kept here for a few seconds, so
-- a page's every request does not ask again, and a browser removed on the
-- Mac is out within that time.
--
-- Both of this entrance's cookies are "__Host-" cookies: a browser takes one
-- only from this very address, over https, for every path, and never from a
-- page at another name under agent-os.computer. Every Mac's address is such
-- a name, so with a plain name a page at another Mac's address could plant
-- its own pairing here, and the person would approve the other browser.
--
-- A new browser asks to be approved on the pairing page: the Mac shows a
-- code and what the browser is, the page shows the same code, and the person
-- answers on the Mac. Until then a page asked for goes to the pairing page,
-- and anything else (a fetch, a socket) is refused.
--
-- Runs in the gateway's nginx (Kong's OpenResty), which the VM tool points at
-- this file with KONG_LUA_PACKAGE_PATH, and fills in the two lines below.

local cjson = require("cjson.safe")

local _M = {}

local SECRET = "{{REMOTE_SECRET}}"
local SOCKET = "unix:{{REMOTE_SOCKET}}"
local COOKIE = "__Host-agent_os_remote"
local PAIR_COOKIE = "__Host-agent_os_pair"
-- The name the session goes on under, to the one route that is handed it
-- (FOLDERS below; REMOTE_PASS_COOKIE in src/lib/local/mac-folders.ts). Not a
-- browser's cookie: this check writes it into the request it sends on.
local PASS_ON = "agent_os_remote"
-- Every name this entrance has used: these two, and the two plain names of
-- before 2026-12, which a page at another Mac's address could set. None of
-- them goes on to anything behind the entrance as the browser sent it.
local OURS = {
  [COOKIE] = true, [PAIR_COOKIE] = true,
  ["agent_os_remote"] = true, ["agent_os_pair"] = true,
}
local PAIR = "/_agent-os/pair"
local PAIR_STATUS = "/_agent-os/pair/status"
-- How long an answer about a session is kept here.
local KEEP_SECONDS = 15
-- As long as a browser keeps a cookie: the Mac decides how long a session
-- is good (30 days unused, RemoteAccess.swift).
local SESSION_SECONDS = 400 * 86400
-- The one address the session is sent on to: the web app's route for the
-- folders coding agents work in. The Mac app adds a folder to an agent's
-- list only for a session it approved (MacFolders.swift), because everything
-- inside the VM can reach the web app. Every other request has the session
-- taken out before it goes on, so nothing behind this entrance (the agent
-- computer's sockets, the data API, the rest of the web app) is ever handed
-- one.
local FOLDERS = "/api/local/mac-folders"

-- The lines above left as written (no secret filled in) open nothing.
if #SECRET ~= 64 or not SECRET:match("^%x+$") then
  error("remote entrance: no secret")
end

-- One question to the Mac: a JSON body, a JSON answer, or nil and why not.
local function ask(path, body)
  local sock = ngx.socket.tcp()
  sock:settimeout(5000)
  local ok, err = sock:connect(SOCKET)
  if not ok then return nil, err end
  local payload = cjson.encode(body) or "{}"
  local sent, send_err = sock:send(table.concat({
    "POST ", path, " HTTP/1.1\r\n",
    "Host: agent-os\r\n",
    "Authorization: Bearer ", SECRET, "\r\n",
    "Content-Type: application/json\r\n",
    "Content-Length: ", #payload, "\r\n",
    "Connection: close\r\n\r\n",
    payload,
  }))
  if not sent then
    sock:close()
    return nil, send_err
  end
  local reply, receive_err = sock:receive("*a")
  sock:close()
  if not reply then return nil, receive_err end
  local status = tonumber(reply:match("^HTTP/1%.%d (%d+)"))
  local answer = reply:match("\r\n\r\n(.*)$")
  if status ~= 200 or not answer then return nil, "answered " .. tostring(status) end
  return cjson.decode(answer)
end

-- The value of the cookie with exactly this name, or nil. Read here and not
-- through nginx's $cookie_ variables, which take a name in any mix of upper
-- and lower case: "__host-…" is a name some browsers let any page set.
function _M.cookie(cookies, name)
  for part in (cookies or ""):gmatch("[^;]+") do
    local found, value = part:match("^%s*([^=]-)%s*=%s*(.-)%s*$")
    if found == name then return value end
  end
  return nil
end

local function secret_cookie(name)
  local value = _M.cookie(ngx.var.http_cookie, name)
  if value and #value == 64 and value:match("^%x+$") then return value end
  return nil
end

local function session_cookie() return secret_cookie(COOKIE) end

local function pair_cookie() return secret_cookie(PAIR_COOKIE) end

-- Whether this session is one the Mac approved: true, false, or "off".
local function approved(token)
  local kept = ngx.shared.agent_os_remote
  if kept:get(token) then return true end
  local answer = ask("/check", { token = token })
  if not answer then return false end
  if answer.ok == true then
    kept:set(token, true, KEEP_SECONDS)
    return true
  end
  if answer.why == "off" then return "off" end
  return false
end

-- The cookies a browser sent, without this entrance's own.
function _M.without_ours(cookies)
  local kept = {}
  for part in cookies:gmatch("[^;]+") do
    local name = part:match("^%s*([^=]-)%s*=")
    if not OURS[name] then
      local trimmed = part:match("^%s*(.-)%s*$")
      if trimmed ~= "" then kept[#kept + 1] = trimmed end
    end
  end
  return table.concat(kept, "; ")
end

local function keep_pass_here()
  local cookies = ngx.var.http_cookie
  -- Every one of this entrance's names holds "agent_os_".
  if not cookies or not cookies:find("agent_os_", 1, true) then return end
  local rest = _M.without_ours(cookies)
  if ngx.var.uri == FOLDERS then
    -- The session goes on here, alone of this entrance's cookies.
    local token = session_cookie()
    if token then rest = (rest ~= "" and (rest .. "; ") or "") .. PASS_ON .. "=" .. token end
  end
  if rest == "" then
    ngx.req.clear_header("Cookie")
  else
    ngx.req.set_header("Cookie", rest)
  end
end

-- A path of this app to go back to, or the start: never another site
-- (`//host`), and never the pairing page itself.
local function safe_next(value)
  if type(value) ~= "string" or value:sub(1, 1) ~= "/" then return "/" end
  local second = value:sub(2, 2)
  if second == "/" or second == "\\" or value:find("%c") then return "/" end
  if value:sub(1, #PAIR) == PAIR then return "/" end
  return value
end

-- Whether a request comes from a page of this address, as the browser says
-- in Origin: a form sent from another site may not start a pairing, and a
-- page elsewhere may not change anything here with an approved session. No
-- Origin at all is not a browser's cross-site request.
local function same_origin()
  local origin = ngx.var.http_origin
  if not origin or origin == "null" then return origin == nil end
  local host = ngx.var.http_host or ""
  return origin == "https://" .. host or origin == "http://" .. host
end

-- Asking is all a request of these does; anything else may change something.
local READS = { GET = true, HEAD = true, OPTIONS = true }

-- A browser sends the session with a request from any page of the same
-- site, not only this address's. Every Mac's address is a name under
-- agent-os.computer, and that is one site to a browser (the public suffix
-- is "computer"): a page at another Mac's address could send a form or a
-- fetch here with this one's session, and SameSite=Lax would not stop it.
-- So a request that may change something, or opens a socket, must come from
-- this address's own pages.
local function from_elsewhere()
  local writes = not READS[ngx.req.get_method()] or ngx.var.http_upgrade ~= nil
  return writes and not same_origin()
end

local function wants_page()
  local accept = ngx.var.http_accept or ""
  return ngx.req.get_method() == "GET" and not ngx.var.http_upgrade and accept:find("text/html", 1, true)
end

local show

function _M.check()
  local uri = ngx.var.uri
  if uri == PAIR or uri == PAIR_STATUS then return end
  local token = session_cookie()
  if token then
    local ok = approved(token)
    if ok == true then
      if from_elsewhere() then
        ngx.header["Cache-Control"] = "no-store"
        return ngx.exit(ngx.HTTP_FORBIDDEN)
      end
      return keep_pass_here()
    end
    if ok == "off" and wants_page() then return show("off", "/", nil, 403) end
  end
  if wants_page() then
    return ngx.redirect(PAIR .. "?next=" .. ngx.escape_uri(ngx.var.request_uri), 302)
  end
  ngx.header["Cache-Control"] = "no-store"
  return ngx.exit(ngx.HTTP_UNAUTHORIZED)
end

-- The pages ------------------------------------------------------------------

local TEXT = {
  en = {
    lang = "en",
    ask_heading = "Use this Mac from here",
    ask_hint = "Your Mac will ask whether to allow this browser. Have it nearby.",
    ask_button = "Ask my Mac",
    wait_heading = "Allow it on your Mac",
    wait_hint = "Your Mac shows this code. If it is the same, click Allow there.",
    waiting = "Waiting for your Mac…",
    refused_heading = "Not allowed",
    refused_hint = "Your Mac didn't allow this browser.",
    again = "Ask again",
    busy_heading = "Your Mac is busy",
    busy_hint = "Another browser is waiting for an answer on your Mac. Try again in a few minutes.",
    limit_heading = "Too many requests",
    limit_hint = "Your Mac has been asked too many times in the last hour. Try again later.",
    off_heading = "This Mac isn't open to other devices",
    off_hint = "Turn it on in Settings in Agent OS on the Mac.",
    down_heading = "This Mac can't answer right now",
    down_hint = "Try again in a moment.",
    retry = "Try again",
  },
  ja = {
    lang = "ja",
    ask_heading = "ここからこの Mac を使う",
    ask_hint = "このブラウザを許可するかどうか、Mac に確認が表示されます。Mac の近くで操作してください。",
    ask_button = "Mac に確認する",
    wait_heading = "Mac で許可してください",
    wait_hint = "Mac に同じコードが表示されます。一致していれば、Mac で「許可」をクリックしてください。",
    waiting = "Mac の応答を待っています…",
    refused_heading = "許可されませんでした",
    refused_hint = "Mac でこのブラウザが許可されませんでした。",
    again = "もう一度確認する",
    busy_heading = "Mac は別の確認を待っています",
    busy_hint = "別のブラウザが Mac の応答を待っています。数分後にもう一度お試しください。",
    limit_heading = "確認の回数が多すぎます",
    limit_hint = "この 1 時間に Mac への確認が多すぎました。しばらくしてからお試しください。",
    off_heading = "この Mac はほかのデバイスに公開されていません",
    off_hint = "Mac の Agent OS の「設定」でオンにしてください。",
    down_heading = "Mac が応答していません",
    down_hint = "少し待ってからもう一度お試しください。",
    retry = "もう一度試す",
  },
  zh = {
    lang = "zh-CN",
    ask_heading = "在这里使用这台 Mac",
    ask_hint = "Mac 上会询问是否允许这个浏览器。请在 Mac 旁边操作。",
    ask_button = "向 Mac 请求",
    wait_heading = "请在 Mac 上允许",
    wait_hint = "Mac 上会显示这个代码。如果一致，请在 Mac 上点按“允许”。",
    waiting = "正在等待 Mac 回应…",
    refused_heading = "未被允许",
    refused_hint = "Mac 没有允许这个浏览器。",
    again = "再次请求",
    busy_heading = "Mac 正在等待另一个请求",
    busy_hint = "另一个浏览器正在等待 Mac 的回应。请几分钟后再试。",
    limit_heading = "请求次数过多",
    limit_hint = "过去一小时内向这台 Mac 发出的请求太多。请稍后再试。",
    off_heading = "这台 Mac 未向其他设备开放",
    off_hint = "请在 Mac 上 Agent OS 的“设置”中开启。",
    down_heading = "Mac 暂时无法回应",
    down_hint = "请稍后再试。",
    retry = "重试",
  },
}

-- The browser's first language, if it is one the app has.
local function words()
  local first = string.lower(ngx.var.http_accept_language or ""):match("^%s*(%a%a)")
  return TEXT[first] or TEXT.en
end

local function escape_html(text)
  return (text:gsub("[&<>\"']", {
    ["&"] = "&amp;", ["<"] = "&lt;", [">"] = "&gt;", ['"'] = "&quot;", ["'"] = "&#39;",
  }))
end

local STYLE = [[
:root { color-scheme: light dark; --bg: #f6f6f4; --card: #ffffff; --text: #1d1d1b; --muted: #6b6b66;
  --line: #d9d9d4; --accent: #1d1d1b; --accent-text: #ffffff; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #141413; --card: #1f1f1d; --text: #ecece8; --muted: #a3a39c; --line: #3a3a37;
    --accent: #ecece8; --accent-text: #141413; }
}
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
  padding: 16px; background: var(--bg); color: var(--text);
  font: 16px/1.5 -apple-system, BlinkMacSystemFont, "Hiragino Sans", "PingFang SC", "Segoe UI", sans-serif; }
main { width: 100%; max-width: 380px; background: var(--card); border: 1px solid var(--line);
  border-radius: 16px; padding: 28px 24px; }
.brand { margin: 0 0 20px; font-size: 14px; font-weight: 600; color: var(--muted); }
h1 { margin: 0 0 6px; font-size: 20px; font-weight: 600; }
p { margin: 0 0 20px; color: var(--muted); font-size: 14px; }
.code { margin: 4px 0 16px; font: 600 34px/1.2 ui-monospace, Menlo, monospace; letter-spacing: 0.08em; }
.waiting { margin: 0; font-size: 13px; color: var(--muted); }
button { width: 100%; padding: 12px; border: 0; border-radius: 10px;
  background: var(--accent); color: var(--accent-text); font: inherit; font-weight: 600; }
]]

-- Polls the pairing's status, and goes on when the Mac has allowed it.
local POLL = [[
(function () {
  var next = document.getElementById("pair").getAttribute("data-next");
  function look() {
    fetch("/_agent-os/pair/status", { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (a) {
        if (a.state === "allowed") { location.replace(next); return; }
        if (a.state === "waiting") { setTimeout(look, 2000); return; }
        location.replace("/_agent-os/pair?" + (a.state === "refused" ? "refused=1&" : "") +
          "next=" + encodeURIComponent(next));
      })
      .catch(function () { setTimeout(look, 4000); });
  }
  setTimeout(look, 2000);
})();
]]

local function page(kind, next_path, code, status)
  local t = words()
  local heading, hint, button = t[kind .. "_heading"], t[kind .. "_hint"], nil
  if kind == "ask" then button = t.ask_button
  elseif kind == "refused" then button = t.again
  elseif kind == "busy" or kind == "limit" or kind == "down" then button = t.retry end
  ngx.status = status or ngx.HTTP_OK
  ngx.header["Content-Type"] = "text/html; charset=utf-8"
  ngx.header["Cache-Control"] = "no-store"
  ngx.header["X-Frame-Options"] = "DENY"
  -- Never "no-referrer": with it, a browser sends "Origin: null" when the
  -- page's own form is sent, and same_origin() then refuses the person's
  -- own "Ask my Mac" (a bare 403). "same-origin" keeps the Mac's address
  -- from other sites and leaves the form its real origin.
  ngx.header["Referrer-Policy"] = "same-origin"
  local parts = {
    '<!doctype html><html lang="', t.lang, '"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="robots" content="noindex">',
  }
  if kind == "wait" then
    -- Without scripts, the page looks again by itself.
    parts[#parts + 1] = '<noscript><meta http-equiv="refresh" content="4"></noscript>'
  end
  for _, part in ipairs({
    '<title>Agent OS</title><style>', STYLE, '</style></head><body>',
    '<main id="pair" data-next="', escape_html(next_path), '">',
    '<div class="brand">Agent OS</div>',
    '<h1>', heading, '</h1><p>', hint, '</p>',
  }) do parts[#parts + 1] = part end
  if kind == "wait" then
    parts[#parts + 1] = '<div class="code" aria-label="code">' .. escape_html(code or "") .. '</div>'
    parts[#parts + 1] = '<p class="waiting" role="status">' .. t.waiting .. '</p>'
    parts[#parts + 1] = '<script>' .. POLL .. '</script>'
  elseif button then
    parts[#parts + 1] = '<form method="post" action="' .. PAIR .. '">'
    parts[#parts + 1] = '<input type="hidden" name="next" value="' .. escape_html(next_path) .. '">'
    parts[#parts + 1] = '<button type="submit">' .. button .. '</button></form>'
  end
  parts[#parts + 1] = '</main></body></html>'
  ngx.print(table.concat(parts))
  return ngx.exit(ngx.status)
end
show = page

local function set_cookies(list)
  ngx.header["Set-Cookie"] = list
end

-- A "__Host-" cookie must be Secure, for the path "/", and name no Domain,
-- or the browser does not keep it.
local ATTRIBUTES = "; HttpOnly; Secure; SameSite=Lax"

local function pair_cookie_line(secret)
  return PAIR_COOKIE .. "=" .. secret .. "; Path=/; Max-Age=600" .. ATTRIBUTES
end

local function no_pair_cookie_line()
  return PAIR_COOKIE .. "=; Path=/; Max-Age=0" .. ATTRIBUTES
end

-- The session, and the end of the pairing. A browser approved under the
-- two plain names still holds them: those are no longer read (it pairs once
-- more), and are taken away here, each at the path it was set for.
local function session_cookie_lines(token)
  return {
    COOKIE .. "=" .. token .. "; Path=/; Max-Age=" .. SESSION_SECONDS .. ATTRIBUTES,
    no_pair_cookie_line(),
    "agent_os_remote=; Path=/; Max-Age=0" .. ATTRIBUTES,
    "agent_os_pair=; Path=/_agent-os/; Max-Age=0" .. ATTRIBUTES,
  }
end

function _M.pair()
  local method = ngx.req.get_method()
  if method == "POST" then
    ngx.req.read_body()
    local args = ngx.req.get_post_args(10) or {}
    local next_path = safe_next(type(args.next) == "string" and args.next or nil)
    if not same_origin() then return ngx.exit(ngx.HTTP_FORBIDDEN) end
    local answer = ask("/pair/start", {
      agent = ngx.var.http_user_agent or "",
      from = ngx.var.http_cf_ipcountry,
    })
    if not answer then return page("down", next_path, nil, 503) end
    if answer.error then
      local kinds = { busy = "busy", limit = "limit", off = "off" }
      return page(kinds[answer.error] or "down", next_path, nil, answer.error == "off" and 403 or 429)
    end
    set_cookies({ pair_cookie_line(answer.secret) })
    return ngx.redirect(PAIR .. "?next=" .. ngx.escape_uri(next_path), ngx.HTTP_SEE_OTHER)
  end
  if method ~= "GET" and method ~= "HEAD" then
    return ngx.exit(ngx.HTTP_NOT_ALLOWED)
  end
  local asked = ngx.var.arg_next
  local next_path = safe_next(asked and ngx.unescape_uri(asked))
  -- Already approved: on to the page.
  local token = session_cookie()
  if token and approved(token) == true then return ngx.redirect(next_path, 302) end
  local secret = pair_cookie()
  if secret then
    local answer = ask("/pair/status", { secret = secret })
    if not answer then return page("down", next_path, nil, 503) end
    if answer.state == "waiting" then return page("wait", next_path, answer.code) end
    if answer.state == "allowed" and type(answer.token) == "string" then
      set_cookies(session_cookie_lines(answer.token))
      return ngx.redirect(next_path, 302)
    end
    if answer.state == "refused" then
      set_cookies({ no_pair_cookie_line() })
      return page("refused", next_path, nil, 403)
    end
  end
  -- The waiting page heard "refused" (and the Mac then forgot the request).
  if ngx.var.arg_refused == "1" then return page("refused", next_path, nil, 403) end
  return page("ask", next_path)
end

-- What the waiting page asks every two seconds.
function _M.pair_status()
  ngx.header["Content-Type"] = "application/json"
  ngx.header["Cache-Control"] = "no-store"
  local secret = pair_cookie()
  local answer = secret and ask("/pair/status", { secret = secret }) or { state = "gone" }
  if not answer then
    ngx.status = 503
    ngx.print('{"state":"down"}')
    return ngx.exit(503)
  end
  if answer.state == "allowed" and type(answer.token) == "string" then
    set_cookies(session_cookie_lines(answer.token))
    ngx.print('{"state":"allowed"}')
  elseif answer.state == "waiting" then
    ngx.print('{"state":"waiting"}')
  else
    ngx.print(cjson.encode({ state = answer.state == "refused" and "refused" or "gone" }))
  end
  return ngx.exit(ngx.HTTP_OK)
end

return _M
