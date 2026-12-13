#!/usr/bin/env python3
"""Write the data stack's container settings for the VM from a running Docker stack.

The Docker edition (`local/up.sh`) starts the data stack with the Supabase CLI,
which decides each container's image, command and settings. The VM edition
starts the same containers itself, so it needs those decisions written down.
This reads them from the running containers (`docker inspect`) and writes
`Sources/agentos-vm/Resources/stack.json`.

Run it again when the Supabase CLI or its images change:

    local/up.sh                                   # the Docker stack must be running
    python3 local/mac/vm/tools/derive-stack.py

What it changes on the way:
- Container names become 127.0.0.1: in the VM every container shares one network.
- The web app's and the gateway's ports become the VM edition's own (3110 and
  55331), so it can run next to the Docker edition (3100 and 55321).
- Every secret becomes a placeholder (`{{JWT_SECRET}}`, ...). The CLI's values
  are public development defaults; the VM edition makes its own per machine.
- Tokens are signed with the one shared secret (HS256), so the key-set settings
  the CLI adds are dropped.
- The gateway (Kong) is not derived: its file is written by hand in
  `Resources/kong.yml`, without the CLI's demo keys.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

PROJECT = "agent-os-local"
# The Docker edition's addresses, and the VM edition's own. Different ports,
# so both can run on one Mac at once (Ports in Stack.swift, web.Dockerfile).
PORTS = {"127.0.0.1:55321": "127.0.0.1:55331", "127.0.0.1:3100": "127.0.0.1:3110"}
OUT = Path(__file__).resolve().parent.parent / "Sources/agentos-vm/Resources/stack.json"
SKIP_ENV = {"PATH", "HOSTNAME"}


def inspect(service: str) -> dict:
    raw = subprocess.run(
        ["docker", "inspect", f"supabase_{service}_{PROJECT}"], check=True, capture_output=True, text=True
    ).stdout
    return json.loads(raw)[0]


def env_of(container: dict) -> dict:
    return dict(e.split("=", 1) for e in container["Config"]["Env"])


db, auth, rest, storage = (inspect(s) for s in ("db", "auth", "rest", "storage"))
db_env, storage_env = env_of(db), env_of(storage)

# Values to turn into placeholders, longest first so one never eats part of another.
secrets = {
    db_env["JWT_SECRET"]: "{{JWT_SECRET}}",
    storage_env["ANON_KEY"]: "{{ANON_KEY}}",
    storage_env["SERVICE_KEY"]: "{{SERVICE_KEY}}",
    storage_env["S3_PROTOCOL_ACCESS_KEY_ID"]: "{{S3_KEY_ID}}",
    storage_env["S3_PROTOCOL_ACCESS_KEY_SECRET"]: "{{S3_KEY_SECRET}}",
}
password = db_env["POSTGRES_PASSWORD"]


def clean(text: str) -> str:
    for value, placeholder in sorted(secrets.items(), key=lambda kv: -len(kv[0])):
        text = text.replace(value, placeholder)
    # The database password, where it is a password: inside a connection address.
    text = re.sub(r"(://[A-Za-z0-9_]+:)" + re.escape(password) + "@", r"\1{{DB_PASSWORD}}@", text)
    for docker_address, vm_address in PORTS.items():
        text = text.replace(docker_address, vm_address)
    return re.sub(r"supabase_[a-z_]+_" + re.escape(PROJECT), "127.0.0.1", text)


def settings(container: dict, drop=(), override=None) -> dict:
    env = {k: clean(v) for k, v in env_of(container).items() if k not in SKIP_ENV and k not in drop}
    env.update(override or {})
    return dict(sorted(env.items()))


# The database's start script: the CLI writes three files, then starts Postgres.
# The key file's content is the CLI's fixed development key; make it a placeholder.
db_script = "\n".join(db["Config"]["Entrypoint"][2:])
db_script = re.sub(r"\n[0-9a-f]{64}\nEOF", "\n{{PGSODIUM_KEY}}\nEOF", clean(db_script), count=1)
if "{{PGSODIUM_KEY}}" not in db_script:
    sys.exit("the database start script changed: the key file was not found")
# The data folder is a disk of its own here, and a new disk has a `lost+found`
# folder that makes Postgres refuse to start in it.
db_script = "rmdir /var/lib/postgresql/data/lost+found 2>/dev/null\n" + db_script.lstrip("\n")

stack = {
    "comment": "Written by tools/derive-stack.py from a running Docker stack. Do not edit by hand.",
    "containers": [
        {
            "name": "db",
            "image": db["Config"]["Image"],
            "arguments": ["sh", "-c", db_script],
            "environment": settings(db, override={"POSTGRES_PASSWORD": "{{DB_PASSWORD}}"}),
            "disks": [{"name": "db", "path": "/var/lib/postgresql/data", "sizeGb": 64}],
            "memoryMb": 2048,
        },
        {
            "name": "auth",
            "image": auth["Config"]["Image"],
            # One shared secret signs every token, so no key set.
            "environment": settings(
                auth,
                drop={"GOTRUE_JWT_KEYS"},
                override={"GOTRUE_JWT_VALIDMETHODS": "HS256", "GOTRUE_JWT_VALID_METHODS": "HS256"},
            ),
            "memoryMb": 512,
        },
        {
            "name": "rest",
            "image": rest["Config"]["Image"],
            "environment": settings(rest, override={"PGRST_JWT_SECRET": "{{JWT_SECRET}}"}),
            "memoryMb": 512,
        },
        {
            "name": "storage",
            "image": storage["Config"]["Image"],
            "environment": settings(storage, drop={"JWT_JWKS"}),
            "disks": [{"name": "files", "path": "/mnt", "sizeGb": 256}],
            "memoryMb": 1024,
        },
    ],
}

leftover = [v for v in (*secrets, password + "@") if v in json.dumps(stack)]
if leftover:
    sys.exit(f"{len(leftover)} secret value(s) are still in the output")
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(stack, indent=2) + "\n")
print(f"wrote {OUT} ({len(stack['containers'])} containers)")
