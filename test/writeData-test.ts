import {deepStrictEqual, fail, strictEqual} from "assert";
import {createStream, streamArray} from "./testUtils.ts";
import {oleoduc, writeData} from "../src/index.ts";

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
});
