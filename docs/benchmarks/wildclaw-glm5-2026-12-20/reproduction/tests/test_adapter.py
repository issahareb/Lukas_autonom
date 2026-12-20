import asyncio
import shlex
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lukas_harbor import LukasAgent, _Bruecke

assert (
    LukasAgent._read_events(
        ['data: {"modell":"local:z-ai/glm-5"}', 'data: {"content":"ok"}', 'data: {"done":true}']
    )
    == "ok"
)
for events in [
    ['data: {"content":"partial"}'],
    ['data: {"modell":"other"}', 'data: {"content":"ok"}', 'data: {"done":true}'],
]:
    try:
        LukasAgent._read_events(events)
    except RuntimeError:
        pass
    else:
        raise AssertionError()


class Mock:
    def __init__(self):
        self.files = {"a b": "old"}
        self.fail = True

    async def exec(self, cmd, timeout_sec):
        tokens = shlex.split(cmd)
        if tokens[0] == "mv":
            self.files[tokens[-1]] = self.files.pop(tokens[-2])
        elif tokens[0] == "rm":
            self.files.pop(tokens[-1], None)
        else:
            assert tokens[0] == "mkdir"
        return SimpleNamespace(return_code=0)

    async def upload_file(self, src, dest):
        self.files[dest] = Path(src).read_text()
        if self.fail:
            raise OSError()


b = object.__new__(_Bruecke)
b.env = Mock()
b._pfad = lambda p: p


def write():
    return asyncio.run(b._werkzeug("write_file", {"path": "a b", "content": "new"}))


try:
    write()
except OSError:
    pass
else:
    raise AssertionError()
assert b.env.files == {"a b": "old"}
b.env.fail = False
assert write().startswith("3 bytes") and b.env.files == {"a b": "new"}
print("PASS adapter model, SSE completion, atomic write and interrupted upload")

# Local stubs only. No listener or hosted API is needed.
from unittest.mock import Mock as Stub

def registration(slug, tools):
    agent = object.__new__(LukasAgent)
    agent._api = Stub(side_effect=[
        {"servers":[]}, {"id":1}, {}, {"tools":tools},
        {"servers":[{"url":"http://127.0.0.1:8765/mcp","slug":slug}]}
    ])
    agent._vorbereiten("unused",8765)
    assert agent.slug == "workspace"

registration("workspace",4)
for pair in [("other",4),("workspace",3)]:
    try:
        registration(*pair)
    except RuntimeError:
        pass
    else:
        raise AssertionError("incorrect MCP registration accepted")
print("PASS registered server identity and tool count")
