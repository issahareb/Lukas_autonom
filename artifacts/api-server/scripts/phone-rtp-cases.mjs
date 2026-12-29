// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";

export function checkPhoneTiming({ PhoneRtpClock, mediaCounter, PhoneConversation }) {
  for (const bad of [null, undefined, "", " ", "12 ", "0x12", "1.5", "+1", "-1", true, [1], 1.5, -1, Infinity, NaN, 2 ** 32, "4294967296"]) {
    assert.equal(mediaCounter(bad, 0xffffffff), null);
  }
  for (const valid of [0, "0", "001", "4294967295", 0xffffffff]) assert.equal(mediaCounter(valid, 0xffffffff), Number(valid));
  assert.equal(mediaCounter(2 ** 53, Infinity), null);
  const c = new PhoneRtpClock();
  assert.equal(c.milliseconds("inbound", 0xffffff60, 1, 200), 200);
  assert.equal(c.milliseconds("outbound", 2500000000, 2, 206), 206);
  assert.equal(c.milliseconds("inbound", 0, 3, 224), 220);
  assert.equal(c.milliseconds("outbound", 2500000160, 4, 225), 226);
  assert.equal(c.milliseconds("inbound", 0xffffffb0, 2, 226), 210);
  assert.equal(c.milliseconds("inbound", 16, 3, 5000), 222);
  assert.equal(c.milliseconds("inbound", 160, 5, 240), 240);
  assert.equal(c.milliseconds("inbound", 320, 6, 1260), 260);
  assert.equal(c.milliseconds("inbound", 480, 7, 1281), 1281);
  assert.equal(c.milliseconds("inbound", 96000, 8, 1300), 1300);
  assert.equal(c.milliseconds("outbound", 2500000320, 9, 250), 246);
  // 32 simultaneous pairs, independent origins, 20 ms frames, jitter and wrap.
  for (let call = 0; call < 32; call++) {
    const clock = new PhoneRtpClock();
    for (let frame = 0; frame < 2000; frame++) {
      for (const [index, track] of ["inbound", "outbound"].entries()) {
        const origin = index ? 2500000000 + call * 17 : 0xffffffff - call * 160;
        const ms = 100 + call * 3 + frame * 20 + index * 6;
        const jitter = frame ? (frame * 13 + index) % 17 - 8 : 0;
        assert.equal(clock.milliseconds(track, (origin + frame * 160) >>> 0,
          frame * 2 + index, ms + jitter), ms);
      }
    }
  }
  const start = Date.now;
  let now = 100000;
  Date.now = () => now;
  try {
    for (const [phrase, expected] of [
      ["Der gewünschte Gesprächspartner ist zurzeit nicht zu erreichen. Bitte hinterlassen Sie eine Nachricht.", true],
      ["Ihre Verbindung wird zur Mobilbox weitergeleitet.", true],
      ["Dies ist die Mailbox von Max.", true],
      ["Hier ist die Mailbox von Max.", true],
      ["Sie sind mit der Mailbox verbunden.", true],
      ["Hier ist der Anrufbeantworter von Max.", true],
      ["Bitte hinterlassen Sie nach dem Signalton eine Nachricht.", true],
      ["Ich erkläre Ihnen, wie Sie die Ansage ändern. Hier ist die Mailbox von Max, das wäre ein Beispiel.", false],
      ["Hallo, ich habe deine Nachricht auf der Mailbox gehört.", false],
      ["Hallo, hier ist Max.", false],
      ["Ihr Anruf wird nun an die Sprachbox umgeleitet.", true],
      ["Zum Beispiel, dies ist die Mailbox von Max.", false],
      ["Der Teilnehmer ist nicht zu erreichen, bitte warten.", false],
      ["Die Verbindung zur Mobilbox ist gestört.", false],
    ]) {
      const reasons = [];
      const phone = new PhoneConversation(reason => reasons.push(reason));
      for (const char of phrase) phone.observe("user", char);
      assert.deepEqual(reasons, expected ? ["mailbox"] : [], phrase);
      phone.close();
    }
    for (const [outgoing, delay, gap, expected] of [[false,0,0,false],[true,59999,5000,true],[true,60000,5000,false],[true,59999,5001,false]]) {
      const reasons = [];
      const phone = new PhoneConversation(reason => reasons.push(reason), outgoing);
      now += delay - gap;
      phone.observe("user", "Dies ist die Mai");
      phone.observe("assistant", "Guten Tag!");
      now += gap;
      phone.observe("user", "lbox von Max.");
      assert.deepEqual(reasons, expected ? ["mailbox"] : []);
      phone.close();
    }
  } finally { Date.now = start; }
}
