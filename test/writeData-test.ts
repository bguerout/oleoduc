import {deepStrictEqual, fail, strictEqual} from "assert";
import {assertErrorMessage, createStream, delay, streamArray} from "./testUtils.ts";
import {oleoduc, writeData} from "../src/index.ts";
import {pipeline, Readable} from "stream";

describe("writeData", () => {
    it("should not wait for a slow write to start the next ones when parallel", async () => {
        const events: string[] = [];
        let releaseFirst = () => {};
        const firstReleased = new Promise<void>((resolve) => {
            releaseFirst = resolve;
            setTimeout(resolve, 200); // avoids a deadlock when writes are blocked by the first one
        });

        await oleoduc(
            streamArray([0, 1, 2, 3]),
            writeData(
                async (data: number) => {
                    events.push(`start-${data}`);
                    if (data === 0) {
                        await firstReleased;
                    } else if (data === 3) {
                        releaseFirst();
                    }
                    events.push(`end-${data}`);
                },
                {parallel: 2},
            ),
        );

        deepStrictEqual(events.indexOf("start-3") < events.indexOf("end-0"), true, events.join(","));
    });

    it("should never run more writes than parallel at the same time", async () => {
        let running = 0;
        let maxRunning = 0;

        await oleoduc(
            streamArray(Array.from({length: 50}, (_, i) => i)),
            writeData(
                async (data: number) => {
                    running++;
                    maxRunning = Math.max(maxRunning, running);
                    await new Promise((resolve) => setTimeout(resolve, data % 7 === 0 ? 20 : 1));
                    running--;
                },
                {parallel: 5},
            ),
        );

        strictEqual(maxRunning, 5);
        strictEqual(running, 0);
    });

    it("should finish only once every write is done", async () => {
        const done: number[] = [];

        await oleoduc(
            streamArray([30, 1, 10]),
            writeData(
                async (ms: number) => {
                    await new Promise((resolve) => setTimeout(resolve, ms));
                    done.push(ms);
                },
                {parallel: 3},
            ),
        );

        deepStrictEqual(done, [1, 10, 30]);
    });

    it("should writeData", (done) => {
        const source = createStream();
        source.push("andré");
        source.push(null);
        const acc: string[] = [];

        source
            .pipe(
                writeData((data: string) => {
                    acc.push(data);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(acc, ["andré"]);
                done();
            });
    });

    it("should writeData and handle synchronous error", (done) => {
        const source = createStream();
        source.push(1);
        source.push(null);

        source
            .pipe(
                writeData(
                    () => {
                        throw new Error("sync error");
                    },
                    {parallel: 1},
                ),
            )
            .on("error", (e) => {
                strictEqual(e.message, "sync error");
                done();
            })
            .on("finish", () => {
                fail();
                done();
            });
    });

    it("should writeData and handle asynchronous error (first chunk)", (done) => {
        const source = createStream();
        source.push("andré");
        source.push(null);

        source
            .pipe(
                writeData(() => {
                    return Promise.reject(new Error("first chunk"));
                }),
            )
            .on("error", (e) => {
                strictEqual(e.message, "first chunk");
                done();
            })
            .on("finish", () => {
                fail();
                done();
            });
    });

    it("should writeData and handle asynchronous error", (done) => {
        const source = createStream();
        source.push(1);
        source.push(2);
        source.push(3);
        source.push(null);
        const acc: number[] = [];

        source
            .pipe(
                writeData(
                    (data: number) => {
                        return new Promise<void>((resolve, reject) => {
                            if (data === 2) {
                                reject(new Error("async error"));
                            } else {
                                acc.push(data);
                                resolve();
                            }
                        });
                    },
                    {parallel: 1},
                ),
            )
            .on("error", (e) => {
                strictEqual(e.message, "async error");
                deepStrictEqual(acc, [1]);
                done();
            })
            .on("finish", () => {
                fail();
                done();
            });
    });
    it("should keep writing when each write ends before the next chunk comes (parallel)", async () => {
        const written: number[] = [];
        const source = createStream();
        const done = oleoduc(
            source,
            writeData(
                (data: number) => {
                    written.push(data);
                },
                {parallel: 3},
            ),
        );

        for (const value of [1, 2, 3]) {
            source.push(value);
            await delay(() => {}, 5);
        }
        source.push(null);
        await done;

        deepStrictEqual(written, [1, 2, 3]);
    });

    it("should emit a single error when several parallel writes fail", async () => {
        const errors: string[] = [];
        const stream = writeData(
            async (data: number) => {
                await delay(() => {}, data * 10);
                throw new Error(`error ${data}`);
            },
            {parallel: 3},
        );
        stream.on("error", (e: Error) => errors.push(e.message));

        try {
            await oleoduc(streamArray([1, 2, 3]), stream);
            fail();
        } catch (e) {
            assertErrorMessage(e, "error 1");
        }
        // Let the other writes end
        await delay(() => {}, 50);

        deepStrictEqual(errors, ["error 1"]);
    });

    it("should emit the error given to destroy, then close once", async () => {
        const writable = writeData(() => {}) as NodeJS.WritableStream & {destroy: (error?: Error) => void};
        const events: string[] = [];
        writable.on("error", (e: Error) => events.push(`error ${e.message}`));
        writable.on("close", () => events.push("close"));

        writable.destroy(new Error("destroyed"));
        await delay(() => {}, 20);

        deepStrictEqual(events, ["error destroyed", "close"]);
    });

    it("should close once without error when destroyed without error", async () => {
        const writable = writeData(() => {}) as NodeJS.WritableStream & {destroy: (error?: Error) => void};
        const events: string[] = [];
        writable.on("error", (e: Error) => events.push(`error ${e.message}`));
        writable.on("close", () => events.push("close"));

        writable.destroy();
        await delay(() => {}, 20);

        deepStrictEqual(events, ["close"]);
    });

    it("should emit the error given to destroy once destroy has returned, as a native stream does", async () => {
        const writable = writeData(() => {}) as NodeJS.WritableStream & {destroy: (error?: Error) => void};
        const events: string[] = [];
        writable.on("error", (e: Error) => events.push(`error ${e.message}`));
        writable.on("close", () => events.push("close"));

        writable.destroy(new Error("destroyed"));
        events.push("destroy returned");
        await delay(() => {}, 20);

        deepStrictEqual(events, ["destroy returned", "error destroyed", "close"]);
    });

    it("should emit a single error then close once when a write fails", async () => {
        const writable = writeData(() => {
            throw new Error("write failed");
        });
        const events: string[] = [];
        writable.on("error", (e: Error) => events.push(`error ${e.message}`));
        writable.on("close", () => events.push("close"));

        writable.write("a");
        await delay(() => {}, 20);

        deepStrictEqual(events, ["error write failed", "close"]);
    });

    it("should reject oleoduc when writeData is destroyed with an error", async () => {
        const source = createStream();
        const writable = writeData(() => {}) as NodeJS.WritableStream & {destroy: (error?: Error) => void};
        source.push("a");
        setTimeout(() => writable.destroy(new Error("destroyed")), 10);

        try {
            await oleoduc(source, writable);
            fail();
        } catch (e) {
            assertErrorMessage(e, "destroyed");
        }
    });

    it("should emit a single error when a write fails inside stream.pipeline", async () => {
        const writable = writeData(() => {
            throw new Error("write failed");
        });
        const errors: string[] = [];
        writable.on("error", (e: Error) => errors.push(e.message));

        // stream.pipeline destroys the stream with the error it has just emitted
        const failure = await new Promise((resolve) =>
            pipeline(streamArray([1, 2]) as Readable, writable as never, resolve),
        );
        await delay(() => {}, 20);

        assertErrorMessage(failure, "write failed");
        deepStrictEqual(errors, ["write failed"]);
    });

    async function captureUncaught(run: () => Promise<void>) {
        // mocha fails the running test on an uncaught error: record it instead
        const listeners = process.listeners("uncaughtException");
        process.removeAllListeners("uncaughtException");
        const caught: string[] = [];
        process.on("uncaughtException", (e: Error) => caught.push(e.message));
        try {
            await run();
        } finally {
            process.removeAllListeners("uncaughtException");
            listeners.forEach((listener) => process.on("uncaughtException", listener));
        }
        return caught;
    }

    it("should throw the error of a failing write nobody listens to", async () => {
        const caught = await captureUncaught(async () => {
            writeData(() => {
                throw new Error("write failed");
            }).write("a");
            await delay(() => {}, 20);
        });

        deepStrictEqual(caught, ["write failed"]);
    });

    it("should throw the error given to destroy when nobody listens to it", async () => {
        const caught = await captureUncaught(async () => {
            (writeData(() => {}) as NodeJS.WritableStream & {destroy: (error?: Error) => void}).destroy(
                new Error("destroyed"),
            );
            await delay(() => {}, 20);
        });

        deepStrictEqual(caught, ["destroyed"]);
    });
});
