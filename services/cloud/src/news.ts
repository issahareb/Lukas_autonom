// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * News by e-mail, for people who want it.
 *
 * NOBODY GETS ANYTHING WITHOUT TWO YESES: one in the app and one from the mailbox itself. What was
 * asked, word for word, and both moments are kept with the account, because whoever sends has to
 * prove it. Every letter carries a way out that works without signing in.
 *
 * Asked is only when Lukas has already been useful, and at most twice. A no is a no: afterwards the
 * question only stands in the settings.
 */
import { evidenceHash,observed } from "@workspace/lukas-core/agent/execution-evidence";
import { randomBytes } from "node:crypto";
import type pg from "pg";
import type { Config } from "./config";
import { Undeliverable, type Letter } from "./mail";
import { digest } from "./secrets";
import { languageOf, texts, type Language } from "./texts";

export type NewsState = "off" | "waiting" | "on";
type Consent = { account_id: string; email: string; language: string; state: NewsState; off_token: string };
export type NewsMail = { id: number; subject: string; text: string; subjectEn: string; textEn: string; state: "draft" | "sending" | "sent"; tested: boolean; reached: number; createdAt: Date };

/** So many questions at most, with this pause between them. */
const ASKED = 2, PAUSE = "30 days";
/** So long the way from the mailbox works. */
const CONFIRM = "7 days";
/** Letters per pass. The mail service allows only a few at the same moment, and a pass comes every ten seconds. */
export const BATCH = 20;
const line = (value: unknown, most: number) => (typeof value === "string" ? value.replace(/[\p{C}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");
const body = (value: unknown) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, "").trim().slice(0, 20_000) : "");
const token = () => randomBytes(24).toString("base64url");
const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);

/** Paragraphs and links, nothing else: no picture that reports who opened it. */
export const html = (text: string) =>
  `<div style="max-width:560px;margin:0 auto;font:16px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;color:#1c1d1a">${text.split(/\n{2,}/).map((part) =>
    `<p style="margin:0 0 16px">${escape(part).replaceAll("\n", "<br>").replace(/https:\/\/[^\s<]*[^\s<.,;:!?)]/g, (link) => `<a href="${link}" style="color:#3a5bc7">${link}</a>`)}</p>`).join("")}</div>`;

export class News {
  constructor(private readonly pool: pg.Pool, private readonly settings: Config["news"], private readonly send?: (letter: Letter) => Promise<void>) {}

  get enabled(): boolean { return !!this.settings && !!this.send; }
  private link(way: "confirm" | "off", code: string) { return `${this.settings!.address}/api/cloud/news/${way}?t=${code}`; }
  /** The address somebody has proven. Without one there is nothing to send to and nothing to ask. */
  private async address(account: string): Promise<string | undefined> {
    return (await this.pool.query<{ subject: string }>("SELECT subject FROM identities WHERE account_id=$1 AND provider='email' ORDER BY created_at LIMIT 1", [account])).rows[0]?.subject;
  }

  /** How it stands, and whether now is a good moment to ask. */
  async standing(account: string, language: Language) {
    const email = this.enabled ? await this.address(account) : undefined;
    if (!email) return { possible: false, ask: false, state: "off" as NewsState };
    const { rows: [row] } = await this.pool.query<{ state: NewsState | null; ask: boolean; email: string | null }>(
      `SELECT CASE WHEN n.state='waiting' AND n.confirm_until<now() THEN 'off' ELSE n.state END AS state, n.email,
         coalesce(n.asked,0)<$2 AND (n.account_id IS NULL OR n.answer='later' AND n.asked_at<now()-$3::interval)
           AND (EXISTS (SELECT 1 FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.account_id=a.id AND m.rating)
             OR a.created_at<now()-interval '1 day' AND (SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.account_id=a.id AND m.role='assistant')>=3) AS ask
       FROM accounts a LEFT JOIN news_consents n ON n.account_id=a.id WHERE a.id=$1`, [account, ASKED, PAUSE]);
    const state = row.state ?? "off";
    return { possible: true, ask: row.ask, state, email: state === "off" ? email : row.email!, question: texts(language).news.question };
  }

  /** "yes" only starts it: the mailbox has the last word. "later" is a closed card. */
  async answer(account: string, answer: unknown, language: Language): Promise<boolean> {
    if (answer !== "yes" && answer !== "no" && answer !== "later") return false;
    const email = this.enabled ? await this.address(account) : undefined;
    if (!email) return false;
    const code = token(), wording = Object.values(texts(language).news.question).join(" | ");
    const { rows: [kept] } = await this.pool.query<{ state: NewsState }>(
      `INSERT INTO news_consents AS n(account_id,email,language,answer,wording,state,confirm_digest,confirm_until,off_token,asked)
       VALUES($1,$2,$3,$4,$5,$6,$7,now()+$8::interval,$9,1)
       ON CONFLICT (account_id) DO UPDATE SET answer=excluded.answer, language=excluded.language, asked=n.asked+1, asked_at=now(),
         -- What was confirmed stays confirmed, unless it is a no. A card somebody closes changes nothing.
         email=CASE WHEN n.state='on' THEN n.email ELSE excluded.email END,
         wording=CASE WHEN n.state='on' OR excluded.answer<>'yes' THEN n.wording ELSE excluded.wording END,
         state=CASE WHEN excluded.answer='no' THEN 'off' WHEN n.state='on' OR excluded.answer='later' THEN n.state ELSE 'waiting' END,
         ended_at=CASE WHEN excluded.answer='no' AND n.state='on' THEN now() ELSE n.ended_at END,
         confirm_digest=CASE WHEN excluded.answer='yes' THEN excluded.confirm_digest WHEN excluded.answer='no' THEN NULL ELSE n.confirm_digest END,
         confirm_until=CASE WHEN excluded.answer='yes' THEN excluded.confirm_until ELSE n.confirm_until END
       RETURNING state`,
      [account, email, language, answer, answer === "yes" ? wording : "", answer === "yes" ? "waiting" : "off", answer === "yes" ? digest(code) : null, CONFIRM, token()]);
    if (answer === "yes" && kept.state === "waiting") {
      const say = texts(language).news, link = this.link("confirm", code);
      await this.send!({ to: email, subject: say.confirmSubject, text: say.confirm(link, this.settings!.imprint) });
    }
    return true;
  }

  /** The yes from the mailbox. A link that was used stays valid for a second look at the page. */
  async confirm(code: unknown): Promise<Language | undefined> {
    const { rows: [row] } = await this.pool.query<{ language: string }>(
      "UPDATE news_consents SET state='on', confirmed_at=coalesce(CASE WHEN state='on' THEN confirmed_at END,now()), ended_at=NULL WHERE confirm_digest=$1 AND (state='on' OR state='waiting' AND confirm_until>now()) RETURNING language",
      [digest(String(code ?? ""))]);
    return row && languageOf(row.language);
  }
  /** The way out from a letter. */
  async leave(code: unknown): Promise<Language | undefined> {
    const { rows: [row] } = await this.pool.query<{ language: string }>(
      "UPDATE news_consents SET answer='no', ended_at=CASE WHEN state='on' THEN now() ELSE ended_at END, state='off', confirm_digest=NULL WHERE off_token=$1 RETURNING language", [String(code ?? "")]);
    return row && languageOf(row.language);
  }

  // --- For the owner -----------------------------------------------------------------------------
  async list(): Promise<{ readers: number; mails: NewsMail[] }> {
    const [{ rows: [all] }, { rows }] = await Promise.all([
      this.pool.query<{ readers: number }>("SELECT count(*)::int AS readers FROM news_consents WHERE state='on'"),
      this.pool.query<NewsMail>(`SELECT ${COLUMNS} FROM news_mails m ORDER BY id DESC LIMIT 50`),
    ]);
    return { readers: all.readers, mails: rows };
  }
  /** A draft. Whoever changes it has to look at it again before it goes out. */
  async write(input: Record<string, unknown>, id?: number): Promise<NewsMail | undefined> {
    const values = [line(input.subject, 150), body(input.text), line(input.subjectEn, 150), body(input.textEn)];
    if (!values[0] || !values[1] || !values[2] !== !values[3]) return undefined;
    const { rows: [mail] } = id
      ? await this.pool.query<NewsMail>(`UPDATE news_mails m SET subject=$1, text=$2, subject_en=$3, text_en=$4, tested=false WHERE id=$5 AND state='draft' RETURNING ${COLUMNS}`, [...values, id])
      : await this.pool.query<NewsMail>(`INSERT INTO news_mails AS m(subject,text,subject_en,text_en) VALUES($1,$2,$3,$4) RETURNING ${COLUMNS}`, values);
    return mail;
  }
  async remove(id: number): Promise<boolean> { return !!(await this.pool.query("DELETE FROM news_mails WHERE id=$1 AND state='draft'", [id])).rowCount; }
  /** To the owner alone, in every language it was written in. */
  async test(id: number, account: string): Promise<boolean> {
    const to = await this.address(account), { rows: [mail] } = await this.pool.query<NewsMail>(`SELECT ${COLUMNS} FROM news_mails m WHERE id=$1`, [id]);
    if (!mail || !to || !this.enabled) return false;
    for (const language of ["de", ...(mail.subjectEn ? ["en"] : [])]) await this.send!(this.letter(mail, { email: to, language, off_token: "" }));
    // What was changed while the test was on its way has not been looked at.
    return !!(await this.pool.query("UPDATE news_mails SET tested=true WHERE id=$1 AND subject=$2 AND text=$3 AND subject_en=$4 AND text_en=$5", [id, mail.subject, mail.text, mail.subjectEn, mail.textEn])).rowCount;
  }
  /** Only what the owner has seen in their own mailbox goes out. The way itself is walked by `tick`. */
  async release(id: number): Promise<boolean> {
    return this.enabled && !!(await this.pool.query("UPDATE news_mails SET state='sending', next_at=now() WHERE id=$1 AND state='draft' AND tested", [id])).rowCount;
  }

  async tick(): Promise<number> {
    if (!this.enabled) return 0;
    // A worker still before the handoff cannot pass its CAS after losing this claim.
    await this.pool.query(`DELETE FROM news_sent WHERE stage='reserved' AND at<now()-interval '15 minutes'`);
    await this.pool.query(`UPDATE news_sent SET stage='uncertain' WHERE stage='running' AND at<now()-interval '15 minutes'`);
    const { rows: [mail] } = await this.pool.query<NewsMail>(
      `UPDATE news_mails m SET next_at=now()+interval '2 minutes' WHERE id=(SELECT id FROM news_mails WHERE state='sending' AND next_at<=now() ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING ${COLUMNS}`);
    if (!mail) return 0;
    let sent = 0;
    for (; sent < BATCH; sent++) {
      const { rows: [next] } = await this.pool.query<{ reader: Consent; execution_id:string;nonce:string }>(
        `INSERT INTO news_sent(mail_id,account_id,stage) SELECT $1, account_id,'reserved' FROM news_consents n WHERE state='on' AND NOT EXISTS (SELECT 1 FROM news_sent s WHERE s.mail_id=$1 AND s.account_id=n.account_id)
         ORDER BY confirmed_at, account_id LIMIT 1 ON CONFLICT DO NOTHING RETURNING execution_id,nonce,(SELECT row_to_json(n) FROM news_consents n WHERE n.account_id=news_sent.account_id) AS reader`, [mail.id]);
      if (!next) {
        // Nobody left, or another pass took the same reader at this moment. Then the letter is not finished yet.
        await this.pool.query(`UPDATE news_mails SET state='sent' WHERE id=$1 AND NOT EXISTS (SELECT FROM news_sent WHERE mail_id=$1 AND stage IN ('reserved','running'))
          AND NOT EXISTS (SELECT 1 FROM news_consents n WHERE state='on' AND NOT EXISTS (SELECT 1 FROM news_sent s WHERE s.mail_id=$1 AND s.account_id=n.account_id))`, [mail.id]);
        return sent;
      }
      const letter=this.letter(mail,next.reader),action=next.execution_id,attempt=next.nonce;
      const key=[mail.id,next.reader.account_id,action,attempt];
      const binding={action,attempt,tool:"newsletter",input:evidenceHash(letter),
        target:evidenceHash([next.reader.account_id,letter.to])};
      const started=await this.pool.query(`UPDATE news_sent s SET stage='running',at=now(),evidence=$5
        FROM news_consents c WHERE s.mail_id=$1 AND s.account_id=$2 AND s.execution_id=$3 AND s.nonce=$4
        AND s.stage='reserved' AND c.account_id=s.account_id AND c.email=$6 AND c.state='on' AND c.off_token=$7`,
        [...key,binding,letter.to,next.reader.off_token]);
      if(!started.rowCount)continue;
      let reference="",stage="uncertain";
      try {
        await this.send!({...letter,key:"news/"+mail.id+"/"+next.reader.account_id,
          messageId:"<"+action+"@news.lukas.invalid>",receipt:id=>{reference=id;}});
        if(reference)stage="accepted";
      }catch(error){
        if(error instanceof Undeliverable)stage="refused";
      }
      const saved=await this.pool.query(`UPDATE news_sent SET stage=$5,refused=($5='refused'),evidence=$6
        WHERE mail_id=$1 AND account_id=$2 AND execution_id=$3 AND nonce=$4 AND stage='running'`,
        [...key,stage,{...binding,...observed(binding,stage,stage,reference)}]);
      if(stage==="uncertain" || !saved.rowCount){
        // Keep the hold even when SMTP lost its final reply. Do not retry this address.
        await this.pool.query("UPDATE news_mails SET next_at=now()+interval '1 hour' WHERE id=$1",[mail.id]);
        return sent;
      }
    }
    await this.pool.query("UPDATE news_mails SET next_at=now() WHERE id=$1", [mail.id]);
    return sent;
  }

  private letter(mail: NewsMail, reader: Pick<Consent, "email" | "language" | "off_token">): Letter {
    const english = reader.language === "en" && !!mail.subjectEn, say = texts(english ? "en" : "de").news, off = this.link("off", reader.off_token);
    const text = `${english ? mail.textEn : mail.text}\n\n${say.footer(off, this.settings!.imprint)}`;
    return { from: this.settings!.from, to: reader.email, subject: english ? mail.subjectEn : mail.subject, text, html: html(text),
      headers: { "List-Unsubscribe": `<${off}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
  }
}
const COLUMNS = `m.id, m.subject, m.text, m.subject_en AS "subjectEn", m.text_en AS "textEn", m.state, m.tested, (SELECT count(*)::int FROM news_sent s WHERE s.mail_id=m.id AND s.stage='accepted') AS reached, m.created_at AS "createdAt"`;

/** The page behind a link. Opening it changes nothing: mail programs look at links before people do. */
export function newsPage(way: "confirm" | "off", code: string, language: Language, done: boolean | undefined): string {
  const say = texts(language).news.page, [title, text] = done === undefined ? [say[way].title, say[way].text] : done ? [say[way].done, say[way].after] : [say.gone, say.goneText];
  return `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f8f5;color:#1c1d1a;font:17px/1.5 -apple-system,Segoe UI,Roboto,sans-serif}main{max-width:26rem;padding:2rem}h1{font-size:1.7rem;line-height:1.2;margin:0 0 .6rem}p{margin:0 0 1.6rem;color:#55584f}button{font:600 1rem/1 inherit;padding:1rem 1.6rem;border:0;border-radius:99px;background:#1c1d1a;color:#fff;cursor:pointer}</style>
<main><h1>${title}</h1><p>${text}</p>${done === undefined ? `<form method="post" action="?t=${encodeURIComponent(code)}&amp;page=1"><button>${say[way].button}</button></form>` : ""}</main></html>`;
}
