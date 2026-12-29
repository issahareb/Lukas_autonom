export type UsageSource = "unteragent" | "chat" | "autonomie" | "reflexion" | "moltbook" | "studio" | "ausgabe" | "telefon" | "sprache" | "portfolio" | "sonstige" | "unzugeordnet";
export declare function trackUsageWrite(job: Promise<unknown>): void;
export declare function drainUsageWrites(): Promise<void>;
export type { UsageSource as VerbrauchsQuelle };
export { trackUsageWrite as verbrauchSchreiben };
export { drainUsageWrites as verbrauchLeeren };
