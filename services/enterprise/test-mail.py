"""Integration with an empty, temporary PyMap server. No SMTP, no remote mailbox."""
import os
import json
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

with tempfile.TemporaryDirectory() as tmp:
    cert, key = str(Path(tmp) / 'cert.pem'), str(Path(tmp) / 'key.pem')
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
                    '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost',
                    '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'],
                   check=True, stderr=subprocess.DEVNULL)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    password = secrets.token_urlsafe(32)
    config = dict(host="127.0.0.1", port=port, starttls=True, user="owner",
                  password=password, drafts="Drafts", watch=True)
    child = subprocess.Popen([sys.executable, "-c",
        "import sys;from pymap.main import main;sys.argv.append(sys.stdin.readline().strip());main()",
        "--host", "127.0.0.1", "--port", str(port), "--cert", cert, "--key", key,
        "dict", "--demo-user", "owner", "--demo-password"], stdin=subprocess.PIPE, text=True)
    try:
        child.stdin.write(password + "\n")
        child.stdin.close()
        for attempt in range(60):
            if child.poll() is not None:
                raise RuntimeError("IMAP process exited")
            try:
                with socket.create_connection(('127.0.0.1', port), timeout=1):
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise TimeoutError("IMAP readiness")
        env = dict(os.environ, ENTERPRISE_MAILBOXES=json.dumps(dict(owner=config)),
                   NODE_EXTRA_CA_CERTS=cert, ENTERPRISE_TEST_IMAP="1")
        sys.exit(subprocess.run(["node", "services/enterprise/integration.mjs"], env=env).returncode)
    finally:
        if child.poll() is None:
            child.terminate()
            child.wait(timeout=10)
