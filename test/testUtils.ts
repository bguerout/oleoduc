import {Readable} from "stream";
import {deepStrictEqual} from "assert";
// @ts-expect-error TS7016
import SlowStream from "slow-stream";

export function delay<T>(callback: () => T, delay: number): Promise<T> {
    return new Promise((resolve) => {
        return setTimeout(async () => {
            resolve(callback());
        }, delay);
    });
}

export function streamArray<T>(items: Array<T> = []): Readable {
    return new Readable({
        objectMode: true,
        read() {
            this.push(items.length > 0 ? items.shift() : null);
        },
    });
}

export function createStream() {
    return new Readable({
        objectMode: true,
        read() {},
    });
}

export function assertErrorMessage(e: unknown, message: string) {
    deepStrictEqual((e as Error).message, message);
}

export function createSlowStream(options: {maxWriteInterval?: number} = {}) {
    return new SlowStream(options);
}

// mocha fails the running test on an uncaught error: record it instead
export async function captureUncaught(run: () => Promise<void>) {
    const listeners = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException");
    const caught: string[] = [];
    process.on("uncaughtException", (e: Error) => caught.push(e.message));
    try {
        await run();
        await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
        process.removeAllListeners("uncaughtException");
        listeners.forEach((listener) => process.on("uncaughtException", listener));
    }
    return caught;
}
