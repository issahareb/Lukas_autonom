# SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only
"""Run with Playwright and Chromium. No network or Docker needed."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_BIN"))
    for width, locale in [(390, "de-DE"), (1280, "en-US")]:
        page = browser.new_page(viewport={"width": width, "height": 844}, locale=locale)
        page.goto((Path(__file__).resolve().parents[1] / "docs/operations/install.html").as_uri())
        command = page.locator("#command")
        assert "LANG=" + locale[:2] in command.inner_text()
        assert "LUKAS_BIND=127.0.0.1" in command.inner_text()
        assert not page.locator("#host").is_visible()
        page.click("#lang")
        assert "LANG=" + locale[:2] not in command.inner_text()
        page.select_option("#access", "ssh")
        assert "SSH" in page.inner_text("#status")
        for port in ["0", "01", "65536", "80;id", ""]:
            page.fill("#port", port)
            assert page.is_disabled("#copy") and not command.inner_text()
        page.fill("#port", "65535")
        page.select_option("#access", "https")
        for host in ["", "a..de", "a.de;id", "a.de/path", "$(id).de", "-a.de", "a-.de", "https://a.de"]:
            page.fill("#host", host)
            assert not command.inner_text()
        page.fill("#host", "Lukas.example.org")
        assert command.inner_text().endswith("LUKAS_PORT=65535 LUKAS_DOMAIN=lukas.example.org bash install.sh")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        page.fill("#port", "443")
        assert not command.inner_text()
        page.select_option("#access", "local")
        assert "DOMAIN" not in command.inner_text()
        assert "127.0.0.1:443" in page.inner_text("#status")
        page.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.copied=t}}})")
        page.click("#copy")
        assert page.evaluate("window.copied") == command.inner_text()
        page.evaluate("() => {navigator.clipboard.writeText=async()=>{throw Error()}}")
        page.click("#copy")
        assert page.evaluate("getSelection().toString()") == command.inner_text()
        page.close()
    browser.close()
