type Session = {
    on(event: "error", fn: (error: Error) => void): unknown;
    removeListener(event: "error", fn: (error: Error) => void): unknown;
    query(sql: string, values: string[]): Promise<unknown>;
    release(discard?: boolean): void;
};
export type ActionLease = {
    owner: string;
    assertLive(): void;
};
/** A single checked-out session per group of overlapping actions, never an
 * open transaction during external work. PostgreSQL releases the session
 * lock when the connection dies, including on SIGKILL. A process ID alone
 * cannot establish that the previous instance went away.
 */
export declare function createActionLease(processId: string, connect: () => Promise<Session>): {
    activeOwner(): string | null;
    run<T>(work: (lease: ActionLease) => Promise<T>): Promise<T>;
};
export {};
