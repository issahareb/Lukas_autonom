export declare function calendarInstant(value: unknown, zone?: unknown): number;
/** A local iCalendar property has no offset. Resolve the actual offsets on
 * both sides of a clock change, including non-hour and half-hour transitions.
 * Generated files must express missing or repeated wall times unambiguously. */
export declare function calendarLocal(value: string, zone: string): number;
