// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Match announcements, never a bare mention of a mailbox or an unavailable person.
const greetings = [
  /\b(?:ihr anruf|ihr gespräch|ihre verbindung|sie) (?:wird|werden|wurde) (?:jetzt |nun |automatisch )?(?:zur |an die |auf die )(?:mail ?box|mobil ?box|sprach ?box|voice ?mail) (?:weitergeleitet|umgeleitet|weiterverbunden)\b/,
  /\b(?:willkommen (?:in|bei)|hier (?:ist|spricht)|(?:das|dies) ist|verbunden mit|sie sprechen mit|sie sind mit) (?:der |die |dem |den )?(?:automatische[nr]? |telekom |vodafone |o2 |a1 |magenta )?(?:mail ?box|mobil ?box|sprach ?box|voice ?mail|anruf ?beantworter)\b/,
  /\bsie haben (?:die |den )?(?:[\wäöüß]+ ){0,3}(?:mail ?box|mobil ?box|sprach ?box|voice ?mail|anruf ?beantworter) (?:von|erreicht|angewählt)\b/,
  /\b(?:sprechen sie|hinterlassen sie|hinterlass[e]?).{0,65}nach dem (?:signal ?|piep ?|pfeif ?)?ton\b/,
  /\bnach dem (?:signal ?|piep ?|pfeif ?)?ton\b.{0,70}\b(?:sprechen|nachricht|hinterlassen)\b/,
  /\b(?:nicht erreichbar|nicht zu erreichen|nicht ans telefon|nicht da|nicht entgegennehmen)\b.{0,55}\bhinterlass(?:e|en)?\b.{0,35}\bnachricht\b/,
  /\b(?:please (?:leave|record) (?:a |your )?message.{0,50}(?:tone|beep)|(?:after|at) the (?:tone|beep).{0,40}(?:record|leave).{0,20}message|your call has been forwarded to (?:an? )?(?:automated |automatic )?(?:voice ?mail|voice messaging system))\b/,
];

export class PhoneConversation {
  private incoming = "";
  private lastInput = 0;
  private role = "";
  private text = "";
  private farewell = false;
  private timer?: ReturnType<typeof setTimeout>;
  private readonly started = Date.now();
  private done = false;
  constructor(private end: (reason: "mailbox" | "verabschiedet") => void, private detectMailbox = true) {}
  observe(role: "user" | "assistant", delta: string) {
    if (this.done) return;
    if (role !== this.role) { this.text = ""; this.role = role; }
    this.text = (this.text + delta).slice(-1200);
    clearTimeout(this.timer);
    if (role === "user") {
      this.farewell = false;
      const now = Date.now();
      if (!this.detectMailbox || now - this.started >= 60000) return;
      // Input and output deltas can interleave while Lukas is greeting the recipient.
      if (now - this.lastInput > 5000) this.incoming = "";
      this.lastInput = now;
      this.incoming = (this.incoming + delta).slice(-600);
      const words = this.incoming.toLowerCase().replace(/[^a-z0-9äöüß]+/g, " ").trim();
      // Do not hang up while someone is quoting or explaining a greeting.
      if (/\b(?:zum beispiel|ich erkläre|die ansage lautet|die ansage ändern|wenn du hörst|ich zitiere|als beispiel|for example)\b/.test(words)) return;
      if (greetings.some(pattern => pattern.test(words))) {
        this.done = true; this.end("mailbox");
      }
      return;
    }
    if (/(?:^|[.!?]\s*|\s)(?:tschüss|tschüs|auf wiederhören|auf wiedersehen|bis dann|goodbye|bye bye)[.!\s]*$/i.test(this.text)) this.farewell = true;
    // Any further assistant words postpone hangup; any input speech cancels it.
    if (this.farewell) {
      this.timer = setTimeout(() => { this.done = true; this.end("verabschiedet"); }, 5000);
      this.timer.unref();
    }
  }
  cancel() { clearTimeout(this.timer); this.farewell = false; }
  close() { this.done = true; this.cancel(); }
}

// Preserve the existing module API for consumers.
export { PhoneConversation as TelefonGespraech };
