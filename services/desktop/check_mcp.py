# SPDX-License-Identifier: AGPL-3.0-only
"""Optional local interoperability check. Requires the Python MCP 1.x SDK."""
import asyncio
import json
import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from bridge import Bridge
from session import Session
from test_desktop import fake_editor


async def check():
    session, editor = Session(), fake_editor()
    with Bridge(session) as server:
        async with httpx.AsyncClient(trust_env=False, timeout=4) as http:
            async with streamable_http_client(server.url, http_client=http) as (read, write, _):
                async with ClientSession(read, write) as client:
                    meta = await client.initialize()
                    tools = await client.list_tools()
                    assert {t.name for t in tools.tools} == {"desktop_propose_note", "desktop_note_status"}
                    result = await client.call_tool("desktop_propose_note", {"text": "Test ✓"})
                    data = json.loads(result.content[0].text)
                    assert data["state"] == "pending"
                    editor.insert.assert_not_called()
                    session.execute_once(session.current(), editor, 41)
                    status = await client.call_tool("desktop_note_status", {"ticket": data["ticket"]})
                    assert json.loads(status.content[0].text) == {"state": "verified"}
                    editor.insert.assert_called_once_with(41, "Test ✓")
                    print("MCP", meta.protocolVersion, "OK: initialize, list, propose, simulated approval, status")


if __name__ == "__main__":
    asyncio.run(check())
