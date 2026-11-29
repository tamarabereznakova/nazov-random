"""
A minimal, Piston-compatible code runner for the coding module.

    POST /api/v2/execute   {"language": "python", "files": [{"content": "..."}],
                            "stdin": "...", "run_timeout": 5000}
    GET  /api/v2/runtimes

It answers in Piston's shape ({"run": {"stdout", "stderr", "code", "signal",
"status"}}), so the app can talk to a real Piston instead by changing
CODE_RUNNER_URL. Real Piston needs a privileged container (it sandboxes with
isolate and cgroups); this one does not, and relies on the container instead:
docker-compose.yml runs it as nobody, on a network with no internet access,
with a read-only filesystem, no capabilities and memory/CPU/process limits.
Each program additionally runs in its own process with rlimits on CPU time,
memory, file size and open files, a hard wall-clock timeout, and an empty
environment.

Standard library only, so the stock python image runs it as is.
"""

import json
import os
import resource
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "2000"))
MAX_CODE = 20_000
MAX_STDIN = 20_000
MAX_OUTPUT = 16_000
MAX_TIMEOUT_MS = 10_000
MEMORY_BYTES = 256 * 1024 * 1024
# a few programs at once; more wait their turn
SLOTS = threading.BoundedSemaphore(4)
VERSION = "{}.{}.{}".format(*sys.version_info[:3])


def limit_child():
    """Runs in the child just before the program: its own resource limits."""
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_BYTES, MEMORY_BYTES))
    resource.setrlimit(resource.RLIMIT_FSIZE, (1024 * 1024, 1024 * 1024))
    resource.setrlimit(resource.RLIMIT_NOFILE, (32, 32))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.setsid()


def run_python(code, stdin, timeout_ms):
    with tempfile.TemporaryDirectory(prefix="run-") as workdir:
        path = os.path.join(workdir, "main.py")
        with open(path, "w", encoding="utf-8") as f:
            f.write(code)

        cpu_seconds = max(1, timeout_ms // 1000 + 1)

        def limits():
            limit_child()
            resource.setrlimit(resource.RLIMIT_CPU, (cpu_seconds, cpu_seconds))

        try:
            done = subprocess.run(
                [sys.executable, "-I", "-B", path],
                input=stdin.encode("utf-8"),
                capture_output=True,
                timeout=timeout_ms / 1000,
                cwd=workdir,
                env={"PYTHONIOENCODING": "utf-8", "PATH": "/usr/bin:/bin"},
                preexec_fn=limits,
            )
        except subprocess.TimeoutExpired as expired:
            return {
                "stdout": (expired.stdout or b"").decode("utf-8", "replace")[:MAX_OUTPUT],
                "stderr": "Time limit exceeded",
                "code": None,
                "signal": "SIGKILL",
                "status": "TO",
            }

        killed = done.returncode < 0
        # tracebacks name the file the learner knows, not a temp path
        stderr = done.stderr.decode("utf-8", "replace").replace(path, "main.py")
        return {
            "stdout": done.stdout.decode("utf-8", "replace")[:MAX_OUTPUT],
            "stderr": stderr[-MAX_OUTPUT:],
            "code": None if killed else done.returncode,
            "signal": "SIGKILL" if killed else None,
            # CPU limit reached: SIGXCPU/SIGKILL — report it as a timeout
            "status": "TO" if killed else ("RE" if done.returncode != 0 else None),
        }


class Handler(BaseHTTPRequestHandler):
    server_version = "help-study-runner/1"

    def reply(self, status, body):
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.rstrip("/") == "/api/v2/runtimes":
            return self.reply(200, [{"language": "python", "version": VERSION, "aliases": ["py", "python3"]}])
        if self.path.rstrip("/") in ("", "/health"):
            return self.reply(200, {"ok": True})
        self.reply(404, {"message": "Not found"})

    def do_POST(self):
        if self.path.rstrip("/") != "/api/v2/execute":
            return self.reply(404, {"message": "Not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_CODE + MAX_STDIN + 4096:
                return self.reply(413, {"message": "Request too large"})
            body = json.loads(self.rfile.read(length))
            if body.get("language") not in ("python", "py", "python3"):
                return self.reply(400, {"message": "Only python is installed"})
            files = body.get("files") or []
            code = files[0].get("content", "") if files else ""
            stdin = body.get("stdin", "") or ""
            timeout_ms = min(int(body.get("run_timeout", 3000)), MAX_TIMEOUT_MS)
            if not isinstance(code, str) or not isinstance(stdin, str):
                return self.reply(400, {"message": "Bad request"})
            if len(code) > MAX_CODE or len(stdin) > MAX_STDIN:
                return self.reply(413, {"message": "Program or input too long"})
        except (ValueError, TypeError, AttributeError, IndexError):
            return self.reply(400, {"message": "Bad request"})

        with SLOTS:
            run = run_python(code, stdin, timeout_ms)
        run["output"] = run["stdout"] + run["stderr"]
        self.reply(200, {"language": "python", "version": VERSION, "run": run})

    def log_message(self, fmt, *args):
        sys.stderr.write("[runner] " + (fmt % args) + "\n")


if __name__ == "__main__":
    print(f"[runner] python {VERSION} listening on :{PORT}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
