import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { FRONT_DOOR_AGENT_COMPUTER_PATH, FRONT_DOOR_PORT, frontDoorLink } from "./local-edition";
import { UNTRUSTED_FILE_SANDBOX_CSP } from "./untrusted-file-headers";

// The Mac app's front door (local/mac/vm/Sources/agentos-vm/Resources/front-door.conf,
// with what it does in front-door-routes.conf) is nginx, and what it carries is
// named in four other places. These keep them in step: a socket it does not
// carry, or a port it does not send to, is a part of the app that stops working
// in the Mac app and nowhere else.
const RESOURCES = "local/mac/vm/Sources/agentos-vm/Resources";
const frontDoor = readFileSync(`${RESOURCES}/front-door.conf`, "utf8");
const conf = readFileSync(`${RESOURCES}/front-door-routes.conf`, "utf8");
const remote = readFileSync(`${RESOURCES}/remote-entrance.conf`, "utf8");
const check = readFileSync(`${RESOURCES}/remote_entrance.lua`, "utf8");
const stack = readFileSync("local/mac/vm/Sources/agentos-vm/Stack.swift", "utf8");
// What puts the gateway's files together, and what fills in the two addresses.
const frontDoorSwift = readFileSync("local/mac/vm/Sources/agentos-vm/FrontDoor.swift", "utf8");
const machine = readFileSync("local/mac/vm/Sources/agentos-vm/Machine.swift", "utf8");
// Read, not imported: the module is the server's only.
const REMOTE_PASS_COOKIE = readFileSync("src/lib/local/mac-folders.ts", "utf8").match(/REMOTE_PASS_COOKIE = "([^"]+)"/)?.[1];

function swiftPort(name: string): string {
  const match = stack.match(new RegExp(`static let ${name} = (\\d+)`));
  assert.ok(match, `Ports.${name} in Stack.swift`);
  return match[1];
}

// What an nginx `map` in `text` makes of a variable, given the variables a
// connection has. As nginx decides: a plain key that is the whole value first
// (in any case), then each pattern ("~", or "~*" for any case) in the order
// written, then the default.
function nginxMap(text: string, name: string, variables: Record<string, string>): string {
  const block = text.match(new RegExp(`^map (\\S+) \\$${name} \\{\\n([\\s\\S]*?)^\\}`, "m"));
  assert.ok(block, `the map that makes $${name}`);
  const unquote = (word: string) => (/^(".*"|'.*')$/.test(word) ? word.slice(1, -1) : word);
  const source = unquote(block[1]).replace(/\$(\w+)/g, (_, variable: string) =>
    variable in variables ? variables[variable] : nginxMap(text, variable, variables),
  );
  const rules = [...block[2].matchAll(/^[ \t]*("[^"]*"|'[^']*'|[^\s#]\S*)[ \t]+("[^"]*"|'[^']*'|\S+);[ \t]*$/gm)].map(
    ([, key, value]) => ({ key: unquote(key), value: unquote(value) }),
  );
  const plain = rules.find(({ key }) => key !== "default" && !key.startsWith("~") && key.toLowerCase() === source.toLowerCase());
  if (plain) return plain.value;
  for (const { key, value } of rules) {
    if (key.startsWith("~*") ? new RegExp(key.slice(2), "i").test(source) : key.startsWith("~") && new RegExp(key.slice(1)).test(source)) {
      return value;
    }
  }
  return rules.find(({ key }) => key === "default")?.value ?? "";
}

// The two addresses the front door tells the Mac by, written into the
// gateway's files the way `FrontDoor.Network.fill` does once the VM's network
// is made.
const MAC = "192.168.64.1";
const VM = "192.168.64.7";
function filled(text: string): string {
  return text.split("{{MAC_ADDRESS}}").join(MAC).split("{{VM_ADDRESS}}").join(VM);
}

test("the front door listens on the page's port and sends the rest to the ports behind it", () => {
  // The server that listens there includes the routes (no other server between).
  const listen = frontDoor.indexOf(`listen ${swiftPort("web")};`);
  const include = frontDoor.indexOf("include /home/kong/front-door-routes.conf;", listen);
  assert.ok(listen > 0 && include > listen && !frontDoor.slice(listen, include).includes("server {"));
  assert.match(conf, new RegExp(`proxy_pass http://127\\.0\\.0\\.1:${swiftPort("webApp")};`));
  assert.match(conf, new RegExp(`proxy_pass http://127\\.0\\.0\\.1:${swiftPort("dataAPI")};`));
  assert.match(conf, new RegExp(`proxy_pass http://127\\.0\\.0\\.1:${swiftPort("agentComputer")}\\$1`));
});

test("a reply's headers get as much room at the front door as at the gateway", () => {
  // nginx's default is one memory page (4 KB). A page that renews the
  // person's sign-in sends the session back as a cookie of 3 KB or more, on
  // top of its own headers, and over the limit the front door answered
  // "502 Bad Gateway" in place of the page (2026-12-09).
  const gateway = stack.match(/"KONG_NGINX_PROXY_PROXY_BUFFER_SIZE": "(\d+)k"/)?.[1];
  assert.ok(gateway, "KONG_NGINX_PROXY_PROXY_BUFFER_SIZE in Stack.swift");
  assert.equal(conf.match(/^proxy_buffer_size (\d+)k;$/m)?.[1], gateway);
  assert.match(conf, new RegExp(`^proxy_buffers \\d+ ${gateway}k;$`, "m"));
});

test("links to the Mac app's own address open at the page's address instead", () => {
  assert.equal(String(FRONT_DOOR_PORT), swiftPort("web"));
  const before = process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR;
  try {
    process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR = "1";
    assert.equal(frontDoorLink("http://127.0.0.1:3110/f/abc?x=1#top"), "/f/abc?x=1#top");
    assert.equal(frontDoorLink("http://localhost:3110/w-mac/hq"), "/w-mac/hq");
    // Anything else stays: another port is a program on the device in use,
    // and another host or scheme is not the Mac app.
    for (const other of [
      "http://127.0.0.1:5173/",
      "http://localhost:3000/",
      "https://127.0.0.1:3110/f/abc",
      "https://example.com/f/abc",
      "not a link",
    ]) {
      assert.equal(frontDoorLink(other), other);
    }
    delete process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR;
    assert.equal(frontDoorLink("http://127.0.0.1:3110/f/abc"), "http://127.0.0.1:3110/f/abc");
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR;
    else process.env.NEXT_PUBLIC_LOCAL_FRONT_DOOR = before;
  }
});

test("it carries exactly the sockets the web app hands the browser, under the path it names", () => {
  const location = conf.match(/location ~ \^(\S+)\((\S+)\)\$ \{/);
  assert.ok(location, "the agent computer's location in front-door.conf");
  assert.equal(location[1], FRONT_DOOR_AGENT_COMPUTER_PATH);
  const carried = location[2].split("|").sort();

  const handed = [
    readFileSync("src/app/api/agents/[agentId]/terminal/token/route.ts", "utf8").match(/TERMINAL_SOCKET_PATH = "([^"]+)"/)?.[1],
    readFileSync("src/app/api/agents/[agentId]/browser/takeover-token/route.ts", "utf8").match(/TAKEOVER_SOCKET_PATH = "([^"]+)"/)?.[1],
    readFileSync("src/app/api/agents/[agentId]/voice/token/route.ts", "utf8").match(/runtimeSocketUrl\(record\.runtimeUrl, "([^"]+)"\)/)?.[1],
  ].sort();
  assert.deepEqual(carried, handed);

  // And the agent computer listens for them there.
  const runtime = [
    readFileSync("apps/mastra-runtime/src/terminal.ts", "utf8").match(/TERMINAL_PATH = "([^"]+)"/)?.[1],
    readFileSync("apps/mastra-runtime/src/browser-takeover.ts", "utf8").match(/BROWSER_TAKEOVER_PATH = "([^"]+)"/)?.[1],
    readFileSync("apps/mastra-runtime/src/server.ts", "utf8").match(/VOICE_WEB_STREAM_PATH = "([^"]+)"/)?.[1],
  ].sort();
  assert.deepEqual(carried, runtime);
});

test("the Mac web image is built to use it", () => {
  assert.match(readFileSync("local/vm/build-web-image.sh", "utf8"), /^export NEXT_PUBLIC_LOCAL_FRONT_DOOR=1$/m);
  assert.match(readFileSync("local/vm/web.Dockerfile", "utf8"), /NEXT_PUBLIC_LOCAL_FRONT_DOOR=1/);
});

// The remote entrance (step 3 of docs/plans/mac-remote-access.md): the same
// routes on another port, for a browser this Mac approved. Stack.swift writes
// the files it names into the gateway's /home/kong, and fills in where and
// with what secret the check asks the VM tool (RemoteAccess.swift).
test("the remote entrance is the same front door on its own port, behind the check", () => {
  assert.match(remote, new RegExp(`listen ${swiftPort("remoteEntrance")};`));
  assert.match(remote, /access_by_lua_block \{ require\("remote_entrance"\)\.check\(\) \}/);
  assert.match(remote, /include \/home\/kong\/front-door-routes\.conf;/);

  // Cloudflare keeps no copy of anything that came through it, or a browser
  // never approved would be handed one, and changes no page (its analytics
  // script, its rewriting of email addresses). A location with an add_header
  // of its own would drop the server's, so the routes have none.
  assert.match(remote, /add_header Cloudflare-CDN-Cache-Control "no-store" always;/);
  assert.match(remote, /add_header Cache-Control "no-transform" always;/);
  assert.doesNotMatch(conf, /add_header/);
  assert.doesNotMatch(remote.slice(remote.indexOf("location")), /add_header/);

  // The pairing page and its status are the only paths the check lets
  // through without a session, and each is a location of its own that goes
  // nowhere behind the entrance.
  const pair = check.match(/local PAIR = "([^"]+)"/)?.[1];
  const status = check.match(/local PAIR_STATUS = "([^"]+)"/)?.[1];
  assert.equal(pair, "/_agent-os/pair");
  assert.equal(status, "/_agent-os/pair/status");
  assert.match(remote, new RegExp(`location = ${pair} \\{[^}]*content_by_lua_block \\{ require\\("remote_entrance"\\)\\.pair\\(\\) \\}`));
  assert.match(remote, new RegExp(`location = ${status} \\{[^}]*content_by_lua_block \\{ require\\("remote_entrance"\\)\\.pair_status\\(\\) \\}`));
  assert.match(check, /if uri == PAIR or uri == PAIR_STATUS then return end/);
  // Only the page's own form may start a pairing, and that form must still
  // carry its origin: under "no-referrer" a browser sends "Origin: null" with
  // it, and every "Ask my Mac" was refused with a bare 403 (build
  // 202612101557). "same-origin" keeps the address from other sites.
  assert.match(check, /if not same_origin\(\) then return ngx\.exit\(ngx\.HTTP_FORBIDDEN\) end/);
  assert.match(check, /ngx\.header\["Referrer-Policy"\] = "same-origin"/);
  assert.doesNotMatch(check, /= "no-referrer"/);
  // What the Mac keeps for a few seconds lives in the shared dictionary the conf makes.
  assert.match(remote, /^lua_shared_dict agent_os_remote 1m;$/m);
  assert.match(check, /ngx\.shared\.agent_os_remote/);

  // The VM tool writes each file where nginx and Lua look for it, and fills
  // in the socket and the secret; with neither filled in, the check opens
  // nothing.
  for (const file of ["kong.yml", "front-door-routes.conf", "front-door.conf", "remote_entrance.lua", "remote-entrance.conf"]) {
    assert.ok(stack.includes(`text("${file}")`), `Stack.swift reads ${file}`);
  }
  // FrontDoor.swift writes them: the remote entrance's server at the end of
  // the front door's file, the rest under their own names.
  for (const file of ["kong.yml", "front-door-routes.conf", "front-door.conf", "remote_entrance.lua"]) {
    assert.ok(frontDoorSwift.includes(`("${file}", `), `FrontDoor.swift writes ${file}`);
  }
  assert.ok(frontDoorSwift.includes('frontDoor += "\\n" + sources.remoteEntrance'));
  assert.ok(frontDoorSwift.includes('static let folder = "/home/kong"'));
  assert.ok(frontDoorSwift.includes('writing(files, into: folder, then: "/docker-entrypoint.sh kong docker-start")'));
  assert.ok(stack.includes('"KONG_LUA_PACKAGE_PATH"] = "\\(FrontDoor.folder)/?.lua"'));
  assert.ok(stack.includes('arguments: ["sh", "-c", FrontDoor.startScript(files)]'));
  for (const placeholder of ["{{REMOTE_SECRET}}", "{{REMOTE_SOCKET}}"]) {
    assert.ok(check.includes(placeholder) && frontDoorSwift.includes(`replacingOccurrences(of: "${placeholder}"`), placeholder);
  }
  assert.match(check, /if #SECRET ~= 64 or not SECRET:match\("\^%x\+\$"\) then\s+error/);
  // Kong runs as its own user, not root, so the socket shared into its
  // container must let it connect. With no mode, the VM's agent made the file
  // with none at all: "Permission denied", and "Ask my Mac" said the Mac was
  // not answering (build 202612110134). Every shared socket gets a mode.
  assert.match(stack, /SocketSpec\(host: remote\.socket, guest: RemoteEntrance\.guestSocket, mode: 0o666\)/);
  assert.match(machine, /permissions: FilePermissions\(rawValue: CModeT\(\$0\.mode \?\? 0o600\)\), direction: \.into\)/);
  assert.equal(machine.match(/UnixSocketConfiguration\(/g)?.length, 1, "one place makes the shared sockets");

  // The Mac's tunnel goes to it inside the VM, and the port is not carried to
  // the Mac, where anything on the Mac could reach it.
  const main = readFileSync("local/mac/vm/Sources/agentos-vm/Main.swift", "utf8");
  assert.match(main, /origin: "http:\/\/\\\(machine\.address\):\\\(Ports\.remoteEntrance\)"/);
  const carried = main.match(/let carried = arguments\.contains\("--no-ports"\)\s+\? \[\]\s+: (\[[^\n]+\])/)?.[1];
  assert.ok(carried?.includes("Ports.web"), "the ports carried to the Mac");
  assert.ok(!carried?.includes("remoteEntrance"));
});

// Folders picked from another device (docs/mac-coding-folder.md, "From another
// device"): the session goes on to the web app's folder route and nowhere
// else, and the Mac app checks it there. Anything else behind the entrance
// never sees it.
test("the remote entrance hands its session to the folder route only", () => {
  // Under the name the route reads, which is not the browser's cookie: the
  // check writes it into the request it sends on.
  assert.equal(check.match(/local PASS_ON = "([^"]+)"/)?.[1], REMOTE_PASS_COOKIE);
  const folders = check.match(/local FOLDERS = "([^"]+)"/)?.[1];
  assert.equal(folders, "/api/local/mac-folders");
  assert.ok(existsSync(`src/app${folders}/route.ts`), "the route it names");
  // An approved request goes on without any of the entrance's cookies, the
  // two plain names of before included (a browser may send those as it
  // likes), except the session to that route.
  assert.match(check, /if ok == true then\s+if from_elsewhere\(\) then[\s\S]*?end\s+return keep_pass_here\(\)\s+end/);
  assert.match(check, /local rest = _M\.without_ours\(cookies\)\s+if ngx\.var\.uri == FOLDERS then/);
  assert.match(check, /if not OURS\[name\] then/);
  const ours = check.match(/local OURS = \{([^}]*)\}/)?.[1] ?? "";
  for (const name of ["[COOKIE]", "[PAIR_COOKIE]", '["agent_os_remote"]', '["agent_os_pair"]']) {
    assert.ok(ours.includes(`${name} = true`), `${name} never goes on as the browser sent it`);
  }
  assert.match(check, /local token = session_cookie\(\)\s+if token then rest = [^\n]* \.\. PASS_ON \.\. "=" \.\. token end/);
});

// Every Mac's address is under one site (agent-os.computer), and a page at
// one address can set a cookie for all of them (Domain=agent-os.computer). A
// browser keeps a "__Host-" cookie only from the address itself: set over
// HTTPS, for the path "/", with no Domain. So another Mac's page can neither
// plant a session here nor hide this one.
test("the remote entrance's cookies are ones only its own address can set", () => {
  const session = check.match(/local COOKIE = "([^"]+)"/)?.[1];
  const pairing = check.match(/local PAIR_COOKIE = "([^"]+)"/)?.[1];
  assert.equal(session, "__Host-agent_os_remote");
  assert.equal(pairing, "__Host-agent_os_pair");

  // Every cookie line: Secure, Path=/, no Domain.
  const attributes = check.match(/local ATTRIBUTES = "([^"]+)"/)?.[1];
  assert.equal(attributes, "; HttpOnly; Secure; SameSite=Lax");
  assert.doesNotMatch(check, /Domain=/i);
  const lines = [...check.matchAll(/^\s*(?:return )?((?:COOKIE|PAIR_COOKIE) \.\. "=[^\n]*?),?$/gm)].map(([, line]) => line);
  assert.equal(lines.length, 3, "the session, the pairing, and the pairing's end");
  for (const line of lines) {
    assert.match(line, /; Path=\/; Max-Age=/, line);
    assert.ok(line.endsWith(".. ATTRIBUTES"), line);
  }
  assert.doesNotMatch(check, /Path=\/_agent-os\/; Max-Age=600/, "a __Host- cookie for another path is not kept");

  // Read by its exact name. nginx's $cookie_ variables take a name in any
  // mix of upper and lower case, and "__host-…" is no protected name.
  assert.doesNotMatch(check, /ngx\.var\.cookie_|ngx\.var\["cookie_/);
  assert.match(check, /local found, value = part:match\("\^%s\*\(\[\^=\]-\)%s\*=%s\*\(\.-\)%s\*\$"\)\s+if found == name then return value end/);
  assert.match(check, /local function session_cookie\(\) return secret_cookie\(COOKIE\) end/);
  assert.match(check, /local function pair_cookie\(\) return secret_cookie\(PAIR_COOKIE\) end/);

  // A browser paired under the two plain names pairs once more: those are not
  // read as a session, and are taken away when the new one is set, each at
  // the path it was set for.
  assert.ok(check.includes('"agent_os_remote=; Path=/; Max-Age=0" .. ATTRIBUTES'));
  assert.ok(check.includes('"agent_os_pair=; Path=/_agent-os/; Max-Age=0" .. ATTRIBUTES'));
});

test("a file from the file store opens in a sandbox at either entrance", () => {
  const map = frontDoor.match(/map "\$uri\|\$upstream_http_content_type" \$front_door_file_sandbox \{([^}]*)\}/)?.[1];
  assert.ok(map, "the map in front-door.conf");
  assert.match(map, /default "";/);
  const rule = map.match(/"~\*\^\/storage\/v1\/\[\^\|\]\*\[\|\]\(\?!application\/pdf\)" "([^"]+)";/);
  assert.equal(rule?.[1], UNTRUSTED_FILE_SANDBOX_CSP, "the sandbox the web app's own file routes send");
  const header = "add_header Content-Security-Policy $front_door_file_sandbox always;";
  assert.ok(frontDoor.includes(header), "the Mac's own entrance");
  assert.ok(remote.includes(header), "the remote entrance");

  // What the rule matches, as nginx's PCRE would (case-insensitive).
  const pattern = new RegExp(map.match(/"~\*([^"]+)"/)![1], "i");
  assert.ok(pattern.test("/storage/v1/s3/files/report.html|text/html"));
  assert.ok(pattern.test("/storage/v1/object/sign/files/x.svg|image/svg+xml"));
  assert.ok(pattern.test("/storage/v1/s3/files/x|"), "no type said");
  assert.ok(!pattern.test("/storage/v1/s3/files/x.pdf|application/pdf"));
  assert.ok(!pattern.test("/storage/v1/s3/files/x.pdf|Application/PDF"));
  assert.ok(!pattern.test("/api/workspace/file|text/html"), "the web app sends its own");
  assert.ok(!pattern.test("/rest/v1/agents|application/json"));
});

// The route that signs the Mac's owner in without asking (/api/local/enter)
// takes "whoever reaches it" to mean the person at the Mac. Inside the VM
// every container shares one network, the agent computer's commands
// included, so the front door tells the web app which requests came from the
// Mac, with a secret made at each start that the agent computer never gets.
//
// "From the Mac" is one pair of addresses: the Mac's own on the VM's private
// network, to the VM's. A command in the VM chooses which of the VM's
// addresses it connects from and to, so a list of who is NOT the Mac always
// misses one; the build before had such a list.
const SECRET = "{{ENTER_SECRET}}";
// Who gets the secret at the Mac's entrance, under the rules in `text`.
function entersAsOwner(text: string) {
  return (from: string, to: string) =>
    nginxMap(text, "front_door_mac_enter", { remote_addr: from, realip_remote_addr: from, server_addr: to }) === SECRET;
}
// Every connection that is not the Mac's: [from, to, what it is].
const NOT_THE_MAC: [string, string, string][] = [
  ["127.0.0.1", "127.0.0.1", "a command in the VM, at 127.0.0.1"],
  ["127.0.0.53", "127.0.0.1", "anything on the loopback"],
  [VM, VM, "a command in the VM, at the VM's address"],
  [VM, "127.0.0.1", "a command in the VM that connects FROM the VM's address to 127.0.0.1"],
  [VM, "127.0.0.2", "the same, to another loopback address"],
  ["127.0.0.1", VM, "from the loopback to the VM's address"],
  ["127.9.9.9", VM, "from any loopback address to the VM's address"],
  ["192.168.64.17", VM, "another machine on the VM's network"],
  ["192.168.64.10", VM, "an address that only starts like the Mac's"],
  [MAC, "127.0.0.1", "the Mac's address at the loopback, where the Mac never arrives"],
  [MAC, "192.168.64.70", "the Mac's address at an address that only starts like the VM's"],
  ["::1", "::1", "the IPv6 loopback"],
  [`::ffff:${MAC}`, `::ffff:${VM}`, "the same two addresses written as IPv6"],
  ["", "", "no address at all"],
];

test("only a connection from the Mac's address to the VM's is the Mac", () => {
  // Who is handed the secret, as nginx decides it. Every line of the list
  // above is a way in that some rule could leave open; this names the open ones.
  const mac = entersAsOwner(filled(frontDoor));
  assert.deepEqual(NOT_THE_MAC.filter(([from, to]) => mac(from, to)).map(([, , what]) => what), []);
  assert.ok(mac(MAC, VM), "the Mac");

  // The rule names the connection's own addresses, which no header changes.
  const rule = frontDoor.match(/^map "([^"]+)" \$front_door_from_mac \{\n([\s\S]*?)^\}/m);
  assert.ok(rule, "the map in front-door.conf");
  assert.equal(rule[1], "$realip_remote_addr|$server_addr");
  // One pair, written whole: no pattern, and nothing by default.
  const keys = [...rule[2].matchAll(/^[ \t]*("[^"]*"|[^\s#]\S*)[ \t]+"([^"]*)";/gm)].map(([, key, value]) => [key, value]);
  assert.deepEqual(keys, [["default", ""], ['"{{MAC_ADDRESS}}|{{VM_ADDRESS}}"', "1"]]);

  // Until the two addresses are written in, nobody is the Mac.
  const unfilled = entersAsOwner(frontDoor);
  assert.ok(!unfilled(MAC, VM), "not even the Mac");
  assert.deepEqual(NOT_THE_MAC.filter(([from, to]) => unfilled(from, to)).map(([, , what]) => what), []);

  // These checks tell the two kinds of rule apart: the list of the build
  // before handed the secret to a command in the VM and to another machine.
  const before = entersAsOwner(
    [
      'map "$remote_addr|$server_addr" $front_door_mac_enter {',
      '    "~^127\\."          "";',
      '    "~^([^|]+)[|]\\1$"  "";',
      `    default            "${SECRET}";`,
      "}",
    ].join("\n"),
  );
  assert.ok(before(VM, "127.0.0.1"), "the old list: from the VM's address to 127.0.0.1");
  assert.ok(before("192.168.64.17", VM), "the old list: another machine on the network");
  assert.ok(!before("127.0.0.1", "127.0.0.1") && !before(VM, VM), "what the old list did refuse");

  // Neither entrance listens on IPv6, so no connection arrives under an
  // address the rule was not written for.
  assert.deepEqual([...`${frontDoor}\n${remote}`.matchAll(/^\s*listen ([^;]+);/gm)].map(([, port]) => port), [
    swiftPort("web"),
    swiftPort("remoteEntrance"),
  ]);

  // The VM tool writes the pair in when the VM's network is made, in the one
  // place a container's command is set, and stops the start when it has no
  // two addresses to write (FrontDoor.Network is nil for anything but two
  // different plain IPv4 addresses: local/mac/tests/FrontDoorTests.swift).
  assert.match(frontDoorSwift, /static let macPlaceholder = "\{\{MAC_ADDRESS\}\}"/);
  assert.match(frontDoorSwift, /static let vmPlaceholder = "\{\{VM_ADDRESS\}\}"/);
  assert.match(
    machine,
    /self\.gateway = gateway\.description\s+(?:\/\/[^\n]*\s+)*guard let addresses = FrontDoor\.Network\(mac: self\.gateway, vm: self\.address\) else \{\s+throw VMError\(/,
  );
  assert.match(machine, /if let arguments = spec\.arguments \{ config\.process\.arguments = arguments\.map\(addresses\.fill\) \}/);
  assert.equal(machine.match(/config\.process\.arguments = arguments/g)?.length, 1, "one place sets a container's command");
});

test("only a request from the Mac, or past the remote entrance, carries the owner's sign-in secret", () => {
  // One location is handed the header each entrance sets: the sign-in route
  // itself, at the web app. Everything else the web app gets has it emptied,
  // which also drops one a request brought with it.
  const signIn = conf.match(/^location = \/api\/local\/enter \{\n([\s\S]*?)^\}/m)?.[1];
  assert.ok(signIn, "the sign-in route's own location");
  assert.match(signIn, new RegExp(`proxy_pass http://127\\.0\\.0\\.1:${swiftPort("webApp")};`));
  assert.match(signIn, /proxy_set_header X-Agent-OS-Enter \$front_door_enter;/);
  const rest = conf.match(/^location \/ \{\n([\s\S]*?)^\}/m)?.[1];
  assert.ok(rest, "the web app's location");
  assert.match(rest, /proxy_set_header X-Agent-OS-Enter "";/);
  assert.deepEqual(
    [...conf.matchAll(/^\s*proxy_set_header X-Agent-OS-Enter ([^;]+);/gm)].map(([, value]) => value),
    ["$front_door_enter", '""'],
    "no other location sends it",
  );
  assert.equal(conf.match(/\$front_door_enter/g)?.length, 1);
  // What the sign-in route is told about the request, as every page is.
  for (const header of ["Host $http_host", "X-Forwarded-For $proxy_add_x_forwarded_for"]) {
    assert.ok(signIn.includes(`proxy_set_header ${header};`) && rest.includes(`proxy_set_header ${header};`), header);
  }

  // At the Mac's entrance the header is the secret for the Mac's connections
  // and empty for the rest; at the remote entrance, for a request past the check.
  assert.match(frontDoor, new RegExp(`listen ${swiftPort("web")};[\\s\\S]*set \\$front_door_enter \\$front_door_mac_enter;\\s+include /home/kong/front-door-routes\\.conf;`));
  assert.match(remote, /access_by_lua_block \{ require\("remote_entrance"\)\.check\(\) \}\s+[\s\S]*?set \$front_door_enter "\{\{ENTER_SECRET\}\}";/);
  assert.equal(`${frontDoor}\n${remote}`.match(/\{\{ENTER_SECRET\}\}/g)?.length, 2, "the secret is written in two places only");

  // The VM tool fills in one secret for the front door and the web app, made
  // at each start, and never hands it to the agent computer.
  assert.ok(frontDoorSwift.includes('replacingOccurrences(of: "{{ENTER_SECRET}}", with: enterSecret)'));
  assert.match(stack, /FrontDoor\.files\(\s+sources, enterSecret: enterSecret,/);
  assert.match(stack, /"LOCAL_ENTER_SECRET": enterSecret,/);
  const computer = stack.slice(stack.indexOf("let computerSpec"), stack.indexOf("let webSpec"));
  assert.ok(computer.length > 0 && !computer.includes("enterSecret") && !computer.includes("ENTER"), "not the agent computer's");
  const main = readFileSync("local/mac/vm/Sources/agentos-vm/Main.swift", "utf8");
  assert.match(main, /let enterSecret = randomHex\(32\)/);
  assert.match(main, /Stack\.dataStack\(secrets: secrets, remote: remoteEntrance, enterSecret: enterSecret\)/);
  assert.match(main, /bridgeSecret: bridgeSecret, enterSecret: enterSecret,/);

  // And the route asks for it before it signs anyone in.
  const route = readFileSync("src/app/api/local/enter/route.ts", "utf8");
  assert.ok(route.indexOf("localEnterAllowed(request.headers)") > 0);
  assert.ok(route.indexOf("localEnterAllowed(request.headers)") < route.indexOf("createUser"));
  assert.equal(readFileSync("src/lib/local/enter-gate.ts", "utf8").match(/LOCAL_ENTER_HEADER = "([^"]+)"/)?.[1], "x-agent-os-enter");
});

// Only the tunnel comes in at the remote entrance, and the tunnel runs on the
// Mac. From inside the VM an agent's command could ask the Mac to approve
// "Safari on iPhone" and wait for the person to click Allow.
test("the remote entrance answers only connections from the Mac, the pairing page included", () => {
  const server = remote.slice(remote.indexOf("server {"));
  // The first thing its server does, before the check and before any
  // location is chosen: close the connection with no answer.
  assert.match(
    server,
    new RegExp(
      `^server \\{\\s+listen ${swiftPort("remoteEntrance")};\\s+if \\(\\$front_door_from_mac = ""\\) \\{\\s+return 444;\\s+\\}\\s+access_by_lua_block`,
    ),
  );
  assert.ok(server.indexOf("return 444;") < server.indexOf("location"));
  // By the same rule as the Mac's entrance, so the two cannot drift apart.
  assert.equal(`${frontDoor}\n${remote}`.match(/^map \S+ \$front_door_from_mac \{/gm)?.length, 1);
  const fromMac = (from: string, to: string, text = filled(frontDoor)) =>
    nginxMap(text, "front_door_from_mac", { realip_remote_addr: from, server_addr: to }) !== "";
  assert.ok(fromMac(MAC, VM), "the tunnel, from the Mac");
  assert.deepEqual(NOT_THE_MAC.filter(([from, to]) => fromMac(from, to)).map(([, , what]) => what), []);
  assert.ok(!fromMac(MAC, VM, frontDoor), "with no addresses written in, nobody");
  // The tunnel reaches it at the VM's own address, from the Mac.
  const main = readFileSync("local/mac/vm/Sources/agentos-vm/Main.swift", "utf8");
  assert.match(main, /origin: "http:\/\/\\\(machine\.address\):\\\(Ports\.remoteEntrance\)"/);
});

// The stack's settings are the Supabase CLI's for a developer's machine. In
// the VM the sign-in service and the database share one network with the
// agent computer, so each gets this edition's own rules at every start.
test("the sign-in service mails no code and takes no sign-up, and the owner's sign-in needs neither", () => {
  const rules = readFileSync("local/mac/vm/Sources/agentos-vm/SignInRules.swift", "utf8");
  const stackFile = JSON.parse(readFileSync(`${RESOURCES}/stack.json`, "utf8")) as {
    containers: { name: string; image: string; environment: Record<string, string> }[];
  };
  const service = stackFile.containers.find((container) => container.image.includes("/gotrue:"));
  assert.ok(service, "the sign-in service in stack.json");
  // Stack.swift lays the rules over the container of that name, and refuses
  // to start a stack that has none.
  assert.equal(stack.match(/static let signIn = "([^"]+)"/)?.[1], service.name);
  assert.match(stack, /if spec\.name == signIn \{\s+spec\.environment = SignInRules\.environment\(spec\.environment\)\s+\}/);
  assert.match(stack, /for name in \[database, signIn\] where !containers\.contains\(where: \{ \$0\.name == name \}\) \{\s+throw VMError\(/);

  const settings = Object.fromEntries(
    [...(rules.match(/static let settings = \[([\s\S]*?)\n    \]/)?.[1] ?? "").matchAll(/"([A-Z_]+)": (noMail|"[^"]*"),/g)].map(
      ([, key, value]) => [key, value],
    ),
  );
  // Sending mail asks a database function that is not there, and fails:
  // then the service keeps no code either. (With mail only thrown away it
  // still kept one, six digits good for an hour, and counted no wrong guess:
  // a command in the same network signed in by trying them all, in 19 minutes.)
  assert.deepEqual(settings, {
    GOTRUE_HOOK_SEND_EMAIL_ENABLED: '"true"',
    GOTRUE_HOOK_SEND_EMAIL_URI: "noMail",
    GOTRUE_DISABLE_SIGNUP: '"true"',
    GOTRUE_MAILER_OTP_LENGTH: '"10"',
  });
  const noMail = rules.match(/static let noMail = "([^"]+)"/)?.[1];
  assert.match(noMail ?? "", /^pg-functions:\/\/postgres\/[a-z_]+\/[a-z_]+$/);
  // No migration makes that function, or mail would be "sent".
  const [, schema] = noMail!.match(/^pg-functions:\/\/postgres\/([a-z_]+)\//)!;
  assert.ok(!existsSync("supabase/migrations") || !readdirSync("supabase/migrations").some((file) => readFileSync(`supabase/migrations/${file}`, "utf8").includes(schema)), schema);
  // And no mail server is named: whatever the stack's file says of one is taken out.
  const removed = [...(rules.match(/static let removed = \[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([A-Z_]+)"/g)].map(([, key]) => key);
  for (const key of ["GOTRUE_SMTP_HOST", "GOTRUE_SMTP_PORT"]) {
    assert.ok(key in service.environment, `${key} is in stack.json`);
    assert.ok(removed.includes(key), `${key} is taken out`);
  }
  assert.match(rules, /var environment = stack\.filter \{ !removed\.contains\(\$0\.key\) \}\s+environment\.merge\(settings\) \{ _, ours in ours \}/);

  // The owner's sign-in asks the admin API only, which mails nothing and is
  // no sign-up: make the owner, make a one-time token, spend it.
  const route = readFileSync("src/app/api/local/enter/route.ts", "utf8");
  assert.match(route, /admin\.auth\.admin\.createUser\(\{ email, email_confirm: true \}\)/);
  assert.match(route, /admin\.auth\.admin\.generateLink\(\{ type: "magiclink", email \}\)/);
  assert.match(route, /supabase\.auth\.verifyOtp\(\{ token_hash: tokenHash, type \}\)/);
  assert.doesNotMatch(route, /signUp\(|signInWithOtp\(|resetPasswordForEmail\(|inviteUserByEmail\(/);
});

test("the database's scheduled jobs sign in nowhere", () => {
  // pg_cron ran each job over a connection to localhost with no password,
  // which the database no longer takes. In its own background workers a job
  // makes no connection. (Naming the socket in cron.host broke every job
  // made before, and any job not owned by `postgres`.)
  const rules = readFileSync("local/mac/vm/Sources/agentos-vm/DatabaseRules.swift", "utf8");
  const settings = rules.match(/static let settings = """\n([\s\S]*?)\n\s+"""/)?.[1] ?? "";
  const lines = settings.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  assert.deepEqual(lines, ["cron.use_background_workers = on"]);
  assert.equal(stack.match(/static let database = "([^"]+)"/)?.[1], "db");
});

test("the Mac's entrance answers only this Mac's own names, not a website's (DNS rebinding)", () => {
  const rule = frontDoor.match(/if \(\$host !~ "([^"]+)"\) \{\s+return 421;\s+\}/)?.[1];
  assert.ok(rule, "the host check in front-door.conf");
  assert.ok(frontDoor.indexOf(rule) < frontDoor.indexOf("include /home/kong/front-door-routes.conf;"));
  const answered = new RegExp(rule);
  // nginx's $host: the name without the port, in lower case.
  for (const host of ["127.0.0.1", "localhost", "192.168.64.7"]) assert.ok(answered.test(host), host);
  for (const host of ["evil.example", "127.0.0.1.nip.io", "localhost.evil.example", "mac-abc.agent-os.computer", ""]) {
    assert.ok(!answered.test(host), host || "(no name)");
  }
});

test("past the remote entrance, a request that may change something must come from this address's pages", () => {
  // Every Mac's address is under agent-os.computer, one site to a browser,
  // so another Mac's page could otherwise send this one's session.
  assert.match(check, /local READS = \{ GET = true, HEAD = true, OPTIONS = true \}/);
  assert.match(check, /local writes = not READS\[ngx\.req\.get_method\(\)\] or ngx\.var\.http_upgrade ~= nil\s+return writes and not same_origin\(\)/);
  // "null" (a page with no address, or one that sends none) is not this address.
  assert.match(check, /if not origin or origin == "null" then return origin == nil end/);
  assert.ok(check.indexOf("local function same_origin()") < check.indexOf("function _M.check()"));
});
