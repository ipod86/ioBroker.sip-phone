/*
 * Small interfaces shared by the modules: timers and logger come from the adapter, so every timer ends with it.
 */

export interface Timers {
    setTimeout: (fn: () => void, ms: number) => unknown;
    clearTimeout: (timer: unknown) => void;
    setInterval: (fn: () => void, ms: number) => unknown;
    clearInterval: (timer: unknown) => void;
}

export interface Logger {
    debug(msg: string): void;
    info(msg: string): void;
    warn(msg: string): void;
    error(msg: string): void;
}

/** Error answer of a command (shared command catalog of ioBroker.assistant) */
export interface Failure {
    error: string;
    reason: string;
    [key: string]: unknown;
}
