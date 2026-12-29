/** Calendar facts only. Never copy user text into a privileged message.
 * Advance civil dates, not instants: a local day may have 23 or 25 hours. */
export declare function calendarContext(request: string, now?: Date, zone?: string): string;
