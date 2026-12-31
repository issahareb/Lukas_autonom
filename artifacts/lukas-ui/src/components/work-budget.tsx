// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { apiMessage } from "@/lib/api-message";
import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Error as ErrorValue } from "@/components/page";
import { api } from "@/lib/lukas-api";
import { useLanguage } from "@/lib/i18n";
import "./work-budget.css";

/*
 * The monthly allowance for work that Lukas starts alone. The suggested
 * amount is only a label. Nothing is approved before the operator picks an
 * amount and saves it.
 */
export type Price = { inputUsd: number; outputUsd: number };
export type WorkBudgetAnswer = {
  status: "missing" | "exhausted" | "unavailable" | "local" | "available";
  separateAccount: boolean;
  /** "none": no AI is connected. "tokens": only models on the own machine, which cost no money. */
  counts?: "none" | "money" | "tokens";
  monthlyTokens?: number | null;
  suggestedTokens?: number;
  spentTokens?: number;
  heldTokens?: number;
  todayTokens?: number;
  monthlyUsd: number | null;
  dailyUsd: number | null;
  suggestedUsd: number;
  spentUsd: number;
  heldUsd: number;
  todayUsd: number;
  remainingUsd: number;
  limitedBy: "month" | "day" | null;
  resetsAt: string;
  waitingJobs: number;
  pricesChecked: string;
  models: Array<Price & { id: string; basis: "operator" | "catalog" | "list" | "fallback" }>;
  rates: Record<string, Price>;
};
const PATH = "/lukas/work-budget";
export const BUDGET_CHANGED = "lukas:work-budget";
const AMOUNTS = [5, 10, 20, 50];
const MILLION = 1_000_000;
const TOKEN_AMOUNTS = [5, 20, 50, 100];
const DOCS = "https://github.com/issahareb/Lukas_autonom/blob/main/docs/engineering/BUDGET.md";

/** Accept both decimal separators. Anything ambiguous is invalid. */
export function readAmount(text: string): number | null {
  const clean = text.trim();
  if (!/^\d{1,6}(?:[.,]\d{1,2})?$/.test(clean)) return null;
  return Number(clean.replace(",", "."));
}

export function useMoney() {
  const { locale } = useLanguage();
  return useCallback((value: number) => value.toLocaleString(locale, {
    style: "currency", currency: "USD", minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2,
  }), [locale]);
}

export function useTokens() {
  const { t, locale } = useLanguage();
  return useCallback((value: number) => value >= MILLION
    ? t("{n} million tokens", { n: (value / MILLION).toLocaleString(locale, { maximumFractionDigits: 1 }) })
    : t("{n} tokens", { n: value.toLocaleString(locale) }), [locale, t]);
}

/** Whether there is anything to budget: an AI must be connected, and it must not be free anyway. */
export const budgetMatters = (data: WorkBudgetAnswer | null | undefined) => data?.counts !== "none" && data?.status !== "local";

export function useWorkBudget() {
  const { t } = useLanguage();
  const [data, setData] = useState<WorkBudgetAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [round, setRound] = useState(0);
  const reload = useCallback(() => setRound(n => n + 1), []);
  useEffect(() => {
    let current = true;
    api<WorkBudgetAnswer>(PATH).then(value => { if (current) setData(value); })
      .catch(e => { if (current) setError(e instanceof Error ? apiMessage(e.message, t) : t("Error")); });
    return () => { current = false; };
  }, [round]);
  const save = async (body: { monthlyUsd: number | null; dailyUsd?: number | null; monthlyTokens?: number | null; rates?: Record<string, Price> }): Promise<boolean> => {
    setSaving(true); setError(null);
    try {
      setData(await api<WorkBudgetAnswer>(PATH, { method: "PUT", body }));
      window.dispatchEvent(new Event(BUDGET_CHANGED));
      return true;
    }
    catch (e) { setError(e instanceof Error ? apiMessage(e.message, t) : t("Saving failed")); return false; }
    finally { setSaving(false); }
  };
  return { data, error, saving, save, reload };
}

/** The same choice for models on the own machine, in millions of tokens. */
export function TokenChoice({ value, onChange, suggested }: { value: string | null; onChange: (value: string) => void; suggested: number }) {
  const { t } = useLanguage();
  return <AmountChoice value={value} onChange={onChange} suggested={suggested / MILLION} amounts={TOKEN_AMOUNTS}
    write={n => t("{n} million tokens", { n })} name={t("Tokens per month")} field={t("Million tokens per month")} />;
}
export const readTokens = (text: string) => { const n = readAmount(text); return n === null ? null : Math.round(n * MILLION); };

/** Amounts as radio buttons with a free field. `null` means that nothing is chosen yet. */
export function AmountChoice({ value, onChange, suggested, amounts = AMOUNTS, write, name, field }: {
  value: string | null; onChange: (value: string) => void; suggested: number;
  amounts?: number[]; write?: (amount: number) => string; name?: string; field?: string;
}) {
  const { t } = useLanguage();
  const money = useMoney();
  const custom = value !== null && !amounts.includes(Number(value));
  const options = [...amounts.map(amount => ({ key: String(amount), label: (write ?? money)(amount), hint: amount === suggested ? t("Suggestion") : "" })),
    { key: "", label: t("Custom amount"), hint: "" }];
  return (
    <div className="work-budget-choice">
      <div role="radiogroup" aria-label={name ?? t("Monthly amount")} className="work-budget-amounts">
        {options.map(option => {
          const active = option.key === "" ? custom : value === option.key;
          return (
            <button key={option.key || "custom"} type="button" role="radio" aria-checked={active} className="work-budget-amount" data-frei={option.key === "" || undefined} onClick={() => onChange(option.key)}>
              <i aria-hidden="true" />
              <span>{option.label}</span>
              {option.hint && <small>{option.hint}</small>}
            </button>
          );
        })}
      </div>
      {custom && (
        <label className="work-budget-field">
          <span>{field ?? t("Amount per month in US dollars")}</span>
          <Input autoFocus inputMode="decimal" maxLength={9} value={value} onChange={e => onChange(e.target.value)} aria-invalid={value !== "" && readAmount(value) === null} />
        </label>
      )}
    </div>
  );
}

function Meter({ data }: { data: WorkBudgetAnswer }) {
  const { t, locale } = useLanguage();
  const money = useMoney();
  const total = data.monthlyUsd ?? 0;
  const used = data.spentUsd + data.heldUsd;
  const share = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  const date = new Date(data.resetsAt).toLocaleDateString(locale, { day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <div className="work-budget-meter">
      <p className="work-budget-figure"><strong>{money(data.spentUsd)}</strong> {t("of {amount} used this month", { amount: money(total) })}</p>
      <div className="work-budget-bar" role="meter" aria-label={t("Used monthly budget")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)}>
        <span className="work-budget-bar-spent" style={{ width: `${total > 0 ? Math.min(100, (data.spentUsd / total) * 100) : 0}%` }} />
        <span className="work-budget-bar-held" style={{ width: `${Math.max(0, share - (total > 0 ? Math.min(100, (data.spentUsd / total) * 100) : 0))}%` }} />
      </div>
      <ul className="work-budget-facts">
        {data.heldUsd > 0 && <li>{t("{amount} reserved for requests whose final cost is still unknown", { amount: money(data.heldUsd) })}</li>}
        <li>{data.dailyUsd === null ? t("Today: {amount}", { amount: money(data.todayUsd) }) : t("Today: {amount} of {limit}", { amount: money(data.todayUsd), limit: money(data.dailyUsd) })}</li>
        <li>{t("Starts again on {date}", { date })}</li>
      </ul>
    </div>
  );
}

const BASIS = { operator: "Your price", catalog: "Provider catalogue", list: "Price list", fallback: "Unknown, counted high" } as const;

/** Models without a known price are counted high. The operator can enter the real one. */
function Prices({ data, saving, onSave }: { data: WorkBudgetAnswer; saving: boolean; onSave: (rates: Record<string, Price>) => void }) {
  const { t, locale } = useLanguage();
  const money = useMoney();
  const [editing, setEditing] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [output, setOutput] = useState("");
  // An unfinished deployment can answer without prices. Never take the page down for that.
  const models = data.models ?? [], rates = data.rates ?? {};
  const unknown = models.filter(model => model.basis === "fallback");
  const without = (id: string) => Object.fromEntries(Object.entries(rates).filter(([key]) => key !== id));
  const name = (id: string) => id.slice(id.indexOf(":") + 1);
  const values = [readAmount(input), readAmount(output)];
  return (
    <>
      {unknown.length > 0 && (
        <p className="work-budget-note">{t("I have no price for {models}. Until you enter one, I count it as an expensive model, so the budget ends early rather than late.", { models: unknown.map(model => name(model.id)).join(", ") })}</p>
      )}
      <details className="work-budget-prices">
        <summary>{t("How the cost is calculated")}</summary>
        <p>{t("Before each request I reserve the highest possible price. Afterwards I count the tokens reported by the provider at the list price. Your provider's invoice remains authoritative.")}</p>
        <ul>
          {models.map(model => (
            <li key={model.id}>
              <div className="work-budget-model">
                <span className="work-budget-model-name">{name(model.id)}</span>
                <span>{model.inputUsd === 0 && model.outputUsd === 0 ? t("free") : t("{input} in · {output} out per million tokens", { input: money(model.inputUsd), output: money(model.outputUsd) })}</span>
                <span className="text-muted-foreground">{t(BASIS[model.basis])}</span>
                <button type="button" className="work-budget-link" aria-expanded={editing === model.id} aria-label={`${t("Change price")}: ${name(model.id)}`} onClick={() => { setEditing(editing === model.id ? null : model.id); setInput(""); setOutput(""); }}>
                  {t("Change price")}
                </button>
              </div>
              {editing === model.id && (
                <div className="work-budget-edit">
                  <label><span>{t("Input per million tokens")}</span><Input inputMode="decimal" maxLength={9} value={input} onChange={e => setInput(e.target.value)} /></label>
                  <label><span>{t("Output per million tokens")}</span><Input inputMode="decimal" maxLength={9} value={output} onChange={e => setOutput(e.target.value)} /></label>
                  <Button size="sm" disabled={saving || values.includes(null)} onClick={() => { onSave({ ...rates, [model.id]: { inputUsd: values[0]!, outputUsd: values[1]! } }); setEditing(null); }}>{t("Save price")}</Button>
                  {model.id.startsWith("local:") && (
                    <Button size="sm" variant="outline" disabled={saving} onClick={() => { onSave({ ...rates, [model.id]: { inputUsd: 0, outputUsd: 0 } }); setEditing(null); }}>{t("Runs on my own computer, costs nothing")}</Button>
                  )}
                  {model.basis === "operator" && (
                    <Button size="sm" variant="ghost" disabled={saving} onClick={() => { onSave(without(model.id)); setEditing(null); }}>{t("Remove my price")}</Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">{t("Price list checked on {date}.", { date: new Date(data.pricesChecked).toLocaleDateString(locale, { timeZone: "UTC" }) })}</p>
      </details>
    </>
  );
}

/** Work on the own machine costs no money. It is limited in tokens, so the computer does not work all day. */
function TokenBudget({ data, saving, save }: { data: WorkBudgetAnswer; saving: boolean; save: ReturnType<typeof useWorkBudget>["save"] }) {
  const { t, locale } = useLanguage();
  const tokens = useTokens(), money = useMoney();
  const [amount, setAmount] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const total = data.monthlyTokens ?? null, spent = data.spentTokens ?? 0, held = data.heldTokens ?? 0;
  const chosen = amount ?? (total === null ? null : String(total / MILLION));
  const monthly = chosen === null ? null : readTokens(chosen);
  const store = async (value: number | null) => {
    setSaved(false);
    if (await save({ monthlyUsd: null, dailyUsd: null, monthlyTokens: value })) { setAmount(null); setSaved(true); }
  };
  const share = total ? Math.min(100, ((spent + held) / total) * 100) : 0;
  const date = new Date(data.resetsAt).toLocaleDateString(locale, { day: "numeric", month: "long", timeZone: "UTC" });
  return <>
    {data.status !== "available" && <div className="work-budget-alert" role="status"><p>
      {data.status === "exhausted" ? t("The tokens are used up. Work continues next month or once you allow more.") : t("Nothing is set yet. Until then Lukas does not start work on his own.")}
      {data.waitingJobs > 0 && " " + (data.waitingJobs === 1 ? t("One scheduled task is due and waiting.") : t("{n} scheduled tasks are due and waiting.", { n: data.waitingJobs }))}
    </p></div>}
    {total ? <div className="work-budget-meter">
      <p className="work-budget-figure"><strong>{tokens(spent)}</strong> {t("of {amount} used this month", { amount: tokens(total) })}</p>
      <div className="work-budget-bar" role="meter" aria-label={t("Used monthly budget")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share)}>
        <span className="work-budget-bar-spent" style={{ width: `${Math.min(100, (spent / total) * 100)}%` }} />
        <span className="work-budget-bar-held" style={{ width: `${Math.max(0, share - Math.min(100, (spent / total) * 100))}%` }} />
      </div>
      <ul className="work-budget-facts">
        <li>{t("Today: {amount}", { amount: tokens(data.todayTokens ?? 0) })}</li>
        <li>{t("Starts again on {date}", { date })}</li>
      </ul>
    </div> : data.monthlyUsd ? <p className="work-budget-note">{t("An amount of {amount} per month still applies. Choose tokens to replace it.", { amount: money(data.monthlyUsd) })}</p> : null}
    <TokenChoice value={chosen} onChange={value => { setAmount(value); setSaved(false); }} suggested={data.suggestedTokens ?? 20 * MILLION} />
    <div className="work-budget-actions">
      <Button disabled={saving || !monthly || monthly === total} onClick={() => void store(monthly)}>
        {saving ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />}
        {!monthly ? t("Choose an amount") : t(monthly === total ? "{amount} per month allowed" : "Allow {amount} per month", { amount: tokens(monthly) })}
      </Button>
      {(total !== null || data.monthlyUsd !== null) && <Button variant="ghost" disabled={saving} onClick={() => void store(null)}>{t("Stop autonomous work")}</Button>}
      <span role="status" className="text-sm text-[color:var(--ok)]">{saved ? t("Saved") : ""}</span>
    </div>
  </>;
}

/** Card in the settings. It only appears when there is something to limit. */
export function WorkBudgetSetting() {
  const { t } = useLanguage();
  const money = useMoney();
  const { data, error, saving, save } = useWorkBudget();
  const [amount, setAmount] = useState<string | null>(null);
  const [daily, setDaily] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const heading = <p className="font-semibold flex items-center gap-2"><Wallet size={16} aria-hidden="true" /> {t("Budget for autonomous work")}</p>;
  if (!data) return (
    <div>{heading}{error ? <ErrorValue text={error} /> : <p className="text-sm text-muted-foreground"><Loader2 size={14} className="mr-2 inline animate-spin" />{t("Loading …")}</p>}</div>
  );
  if (!budgetMatters(data) && !data.separateAccount) return <span hidden className="work-budget-empty" />;
  const chosen = amount ?? (data.monthlyUsd === null ? null : String(data.monthlyUsd));
  const dailyText = daily ?? (data.dailyUsd === null ? "" : String(data.dailyUsd));
  const monthly = chosen === null ? null : readAmount(chosen);
  const day = dailyText.trim() === "" ? null : readAmount(dailyText);
  const invalidDay = dailyText.trim() !== "" && (day === null || day === 0);
  const changed = monthly !== data.monthlyUsd || day !== data.dailyUsd;
  const store = async (body: Parameters<typeof save>[0]) => {
    setSaved(false);
    if (await save(body)) { setAmount(null); setDaily(null); setSaved(true); }
  };
  const waiting = data.waitingJobs === 1 ? t("One scheduled task is due and waiting.") : data.waitingJobs > 1 ? t("{n} scheduled tasks are due and waiting.", { n: data.waitingJobs }) : "";

  return (
    <div>
      {heading}
      <p className="mb-4 text-sm text-muted-foreground">
        {data.counts === "tokens"
          ? t("How much your own model may work per month when Lukas starts without you: scheduled tasks, goals and his own reviews. It costs no money. Chat works independently.")
          : t("What Lukas may spend on AI per month when he works without you: scheduled tasks, goals and his own reviews. Purchases and transfers are not part of it. Chat works independently.")}
      </p>
      {data.separateAccount ? (
        <div className="work-budget-alert" role="status">
          <p>{t("A separate spending account is configured on this server. It applies instead of a monthly amount.")}</p>
          <a className="work-budget-link" href={DOCS} target="_blank" rel="noopener noreferrer">{t("About the spending account")}</a>
        </div>
      ) : data.counts === "tokens" ? <TokenBudget data={data} saving={saving} save={save} /> : (
        <>
          {(data.status === "missing" || data.status === "exhausted" || data.status === "unavailable") && (
            <div className="work-budget-alert" role="status">
              <p>
                {data.status === "missing" ? t("No amount is set. Lukas does no paid work on his own until you choose one.")
                  : data.status === "unavailable" ? t("The budget cannot be read right now. Autonomous work is paused.")
                  : data.limitedBy === "day" ? t("The daily limit is reached. Work continues tomorrow.")
                  : t("The budget is used up. Work continues next month or once you raise the amount.")}
                {waiting && " " + waiting}
              </p>
            </div>
          )}
          {data.monthlyUsd ? <Meter data={data} /> : null}
          <AmountChoice value={chosen} onChange={value => { setAmount(value); setSaved(false); }} suggested={data.suggestedUsd} />
          <label className="work-budget-field">
            <span>{t("Daily limit in US dollars (optional)")}</span>
            <Input inputMode="decimal" maxLength={9} value={dailyText} placeholder={t("No daily limit")} aria-invalid={invalidDay}
              onChange={e => { setDaily(e.target.value); setSaved(false); }} />
          </label>
          <div className="work-budget-actions">
            <Button disabled={saving || !monthly || invalidDay || !changed} onClick={() => void store({ monthlyUsd: monthly, dailyUsd: day })}>
              {saving ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />}
              {!monthly ? t("Choose an amount") : t(changed ? "Allow {amount} per month" : "{amount} per month allowed", { amount: money(monthly) })}
            </Button>
            {data.monthlyUsd !== null && <Button variant="ghost" disabled={saving} onClick={() => void store({ monthlyUsd: null, dailyUsd: null })}>{t("Stop autonomous spending")}</Button>}
            <span role="status" className="text-sm text-[color:var(--ok)]">{saved ? t("Saved") : ""}</span>
          </div>
          <Prices data={data} saving={saving} onSave={rates => void store({ monthlyUsd: data.monthlyUsd, dailyUsd: data.dailyUsd, rates })} />
        </>
      )}
      {error && <ErrorValue text={error} />}
    </div>
  );
}
