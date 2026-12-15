import {deepStrictEqual, strictEqual, fail, ok} from "assert";
import {Transform} from "stream";
import {accumulateData, oleoduc, writeData} from "../src/index.ts";
import {assertErrorMessage, createStream, delay, streamArray} from "./testUtils.ts";

describe("accumulateData", () => {
    it("can accumulateData by grouping them (flush)", (done) => {
        const result: string[] = [];
        const source = createStream();
        source.push("John");
        source.push("Doe");
        source.push("Robert");
        source.push("Hue");
        source.push(null);

        source
            .pipe(
                accumulateData(
                    (acc, data: string, flush) => {
                        acc = [...acc, data];

                        if (acc.length < 2) {
                            return acc;
                        }

                        flush(acc.join(" "));
                        return []; // Reset accumulator
                    },
                    {accumulator: [] as string[]},
                ),
            )
            .pipe(writeData((data: string) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, ["John Doe", "Robert Hue"]);
                done();
            });
    });

    it("can accumulateData into a single chunk (no flush)", (done) => {
        const result: string[] = [];
        const source = createStream();
        source.push("j");
        source.push("o");
        source.push("h");
        source.push("n");
        source.push(null);

        source
            .pipe(accumulateData((acc, data) => acc + data, {accumulator: ""}))
            .pipe(writeData((data: string) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, ["john"]);
                done();
            });
    });

    it("should catch error in accumulateData", (done) => {
        const result = [];
        const source = createStream();
        source.push("a");
        source.push(null);

        const accumulator = accumulateData(() => {
            throw new Error("Unable to hande data");
        });
        accumulator.on("error", (e) => {
            strictEqual(e.message, "Unable to hande data");
            done();
        });

        source
            .pipe(accumulator)
            .pipe(writeData((data: string) => result.push(data)))
            .on("finish", () => {
                fail();
                done();
            });
    });

    it("can push remaining accumulator when last chunk has flushed (finalize)", (done) => {
        const result: string[][] = [];
        const source = createStream();
        source.push("a1");
        source.push("a2");
        source.push("b1");
        source.push(null);

        source
            .pipe(
                accumulateData(
                    (acc, data: string, flush) => {
                        if (acc.length > 0 && acc[0][0] !== data[0]) {
                            flush(acc); // Key has changed, flush the previous group
                            return [data]; // and start a new one with the current chunk
                        }
                        return [...acc, data];
                    },
                    {
                        accumulator: [] as string[],
                        finalize: (acc: string[]) => (acc.length > 0 ? acc : undefined),
                    },
                ),
            )
            .pipe(writeData((data: string[]) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, [["a1", "a2"], ["b1"]]);
                done();
            });
    });

    it("should push initial accumulator when source is empty (like reduce)", (done) => {
        const result: string[][] = [];
        const source = createStream();
        source.push(null);

        source
            .pipe(accumulateData((acc, data: string) => [...acc, data], {accumulator: [] as string[]}))
            .pipe(writeData((data: string[]) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, [[]]);
                done();
            });
    });

    it("should not push accumulator twice when it has been flushed as is", (done) => {
        const result: number[] = [];
        const source = createStream();
        source.push(1);
        source.push(2);
        source.push(3);
        source.push(null);

        source
            .pipe(
                accumulateData(
                    (acc, data: number, flush) => {
                        const total = acc + data;
                        flush(total); // Running total
                        return total;
                    },
                    {accumulator: 0},
                ),
            )
            .pipe(writeData((data: number) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, [1, 3, 6]);
                done();
            });
    });

    it("can accumulateData with an async callback", (done) => {
        const result: string[] = [];
        const source = createStream();
        source.push("j");
        source.push("o");
        source.push("h");
        source.push("n");
        source.push(null);

        source
            .pipe(accumulateData(async (acc: string, data: string) => acc + data, {accumulator: ""}))
            .pipe(writeData((data: string) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, ["john"]);
                done();
            });
    });

    it("should catch async error in accumulateData", (done) => {
        const source = createStream();
        source.push("a");
        source.push(null);

        const accumulator = accumulateData(async (acc: string, data: string) => {
            throw new Error(`Unable to handle ${data}`);
        });
        accumulator.on("error", (e) => {
            strictEqual(e.message, "Unable to handle a");
            done();
        });

        source.pipe(accumulator).pipe(writeData(() => fail()));
    });

    it("should honor backpressure when flushing several times for one chunk", async () => {
        const result: string[] = [];
        let maxBuffered = 0;
        const source = createStream();
        source.push("chunk");
        source.push(null);

        const accumulator = accumulateData(async (acc, data: string, flush) => {
            for (let i = 0; i < 100; i++) {
                await flush(`${data}-${i}`);
            }
            return acc;
        }) as Transform;

        await oleoduc(
            source,
            accumulator,
            writeData(async (data: string) => {
                maxBuffered = Math.max(maxBuffered, accumulator.readableLength);
                await delay(() => result.push(data), 1);
            }),
        );

        strictEqual(result.length, 100);
        ok(
            maxBuffered <= accumulator.readableHighWaterMark,
            `${maxBuffered} chunks buffered, highWaterMark is ${accumulator.readableHighWaterMark}`,
        );
    });

    it("should push every flushed data when flush is not awaited", async () => {
        const result: number[] = [];
        const source = createStream();
        source.push("chunk");
        source.push(null);

        await oleoduc(
            source,
            accumulateData((acc, data: string, flush) => {
                for (let i = 0; i < 100; i++) {
                    flush(i);
                }
                return acc;
            }),
            writeData(async (data: number) => {
                await delay(() => result.push(data), 1);
            }),
        );

        deepStrictEqual(
            result,
            Array.from({length: 100}, (v, i) => i),
        );
    });

    it("should resolve every flush awaited at the same time", async () => {
        const result: number[] = [];
        const source = createStream();
        source.push("chunk");
        source.push(null);

        await oleoduc(
            source,
            accumulateData(async (acc, data: string, flush) => {
                await Promise.all(Array.from({length: 100}, (v, i) => flush(i)));
                return acc;
            }),
            writeData(async (data: number) => {
                await delay(() => result.push(data), 1);
            }),
        );

        deepStrictEqual(
            result,
            Array.from({length: 100}, (v, i) => i),
        );
    });

    it("should not leave flush pending when stream is destroyed", async () => {
        let finished = false;
        const accumulator = accumulateData(async (acc, data: string, flush) => {
            for (let i = 0; i < 100; i++) {
                await flush(i);
            }
            finished = true;
            return acc;
        });

        accumulator.write("chunk"); // Nobody reads: the readable buffer fills up
        await delay(() => (accumulator as Transform).destroy(), 10);
        await delay(() => null, 10);

        ok(finished, "accumulate callback is still waiting for flush");
    });

    it("should push remaining accumulator when last chunk did not flush, even if equal to a flushed value", async () => {
        const result: number[] = [];

        await oleoduc(
            streamArray([1, 2, 3]),
            accumulateData(
                (acc, data: number, flush) => {
                    if (data === 1) {
                        flush(5);
                        return 5;
                    }
                    return acc;
                },
                {accumulator: 0},
            ),
            writeData((data: number) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, [5, 5]);
    });

    it("should push remaining segment when equal to a segment flushed on a previous chunk", async () => {
        const result: string[] = [];

        await oleoduc(
            streamArray(["x|", "x"]),
            accumulateData(
                (acc, data: string, flush) => {
                    const segments = (acc + data).split("|");
                    const rest = segments.pop() as string;
                    segments.forEach((segment) => flush(segment));
                    return rest;
                },
                {accumulator: ""},
            ),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["x", "x"]);
    });

    it("should ignore stream methods given as options", async () => {
        const result: unknown[] = [];

        await oleoduc(
            streamArray([1, 2]),
            accumulateData(
                (acc, data: number, flush) => {
                    flush(data);
                    return acc;
                },
                {
                    transform: (chunk, encoding, callback) => callback(null, "hijacked"),
                },
            ),
            writeData((data: unknown) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, [1, 2]);
    });

    it("should not push accumulator used as a state when last chunk has flushed (counter)", async () => {
        const result: unknown[] = [];

        await oleoduc(
            streamArray(["a", "b", "c"]),
            accumulateData(
                (index: number, data: string, flush) => {
                    flush({data, index});
                    return index + 1;
                },
                {accumulator: 0},
            ),
            writeData((data: unknown) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, [
            {data: "a", index: 0},
            {data: "b", index: 1},
            {data: "c", index: 2},
        ]);
    });

    it("should not push accumulator used as a state when last chunk has flushed (set)", async () => {
        const result: unknown[] = [];

        await oleoduc(
            streamArray(["a", "b", "a", "c"]),
            accumulateData(
                (seen: Set<string>, data: string, flush) => {
                    if (!seen.has(data)) {
                        seen.add(data);
                        flush(data);
                    }
                    return seen;
                },
                {accumulator: new Set<string>()},
            ),
            writeData((data: unknown) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["a", "b", "c"]);
    });

    it("should not push accumulator twice when a copy has been flushed", async () => {
        const result: number[][] = [];

        await oleoduc(
            streamArray([1, 2, 3]),
            accumulateData(
                (acc: number[], data: number, flush) => {
                    acc.push(data);
                    flush([...acc]);
                    return acc;
                },
                {accumulator: [] as number[]},
            ),
            writeData((data: number[]) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, [[1], [1, 2], [1, 2, 3]]);
    });

    it("should push an empty remainder when source is not empty", async () => {
        const result: number[][] = [];

        await oleoduc(
            streamArray([1, 3, 5]),
            accumulateData(
                (acc: number[], data: number) => {
                    return data % 2 === 0 ? [...acc, data] : acc;
                },
                {accumulator: [] as number[]},
            ),
            writeData((data: number[]) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, [[]]);
    });

    it("can finalize accumulator with an async function", async () => {
        const result: string[] = [];

        await oleoduc(
            streamArray(["j", "o", "h", "n"]),
            accumulateData((acc: string, data: string) => acc + data, {
                accumulator: "",
                finalize: async (acc: string) => acc.toUpperCase(),
            }),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["JOHN"]);
    });

    it("should not push anything when finalize returns undefined", async () => {
        const result: string[] = [];

        await oleoduc(
            streamArray(["j", "o"]),
            accumulateData((acc: string, data: string) => acc + data, {
                accumulator: "",
                finalize: () => undefined,
            }),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, []);
    });

    it("should catch error in finalize", async () => {
        try {
            await oleoduc(
                streamArray([1]),
                accumulateData((acc: number, data: number) => acc + data, {
                    accumulator: 0,
                    finalize: () => {
                        throw new Error("finalize error");
                    },
                }),
                writeData(() => {}),
            );
            fail();
        } catch (e) {
            assertErrorMessage(e, "finalize error");
        }
    });

    it("should honor the stream options", () => {
        const stream = accumulateData((acc) => acc, {highWaterMark: 3}) as Transform;

        strictEqual(stream.readableHighWaterMark, 3);
        strictEqual(stream.writableHighWaterMark, 3);
    });

    it("should ignore every stream method given as options", async () => {
        const called: string[] = [];
        const record = (name: string) => () => {
            called.push(name);
        };
        const result: unknown[] = [];
        const stream = accumulateData(
            (acc, data: number, flush) => {
                flush(data);
                return acc;
            },
            {
                flush: record("flush"),
                read: record("read"),
                write: record("write"),
                writev: record("writev"),
                final: record("final"),
                destroy: record("destroy"),
                construct: record("construct"),
            },
        ) as Transform;
        const done = oleoduc(
            stream,
            writeData((data: unknown) => {
                result.push(data);
            }),
        );

        // Writes done at once are buffered: the stream would write them with writev
        stream.write(1);
        stream.write(2);
        stream.write(3);
        stream.end();
        await done;
        await delay(() => {}, 10);

        deepStrictEqual(result, [1, 2, 3]);
        deepStrictEqual(called, []);
    });

    it("should keep transforming when its buffer is full", async () => {
        const result: number[] = [];

        await oleoduc(
            streamArray(Array.from({length: 50}, (value, index) => index)),
            accumulateData((acc, data: number, flush) => {
                flush(data);
                return acc;
            }),
            writeData(async (data: number) => {
                await delay(() => {}, 1);
                result.push(data);
            }),
        );

        strictEqual(result.length, 50);
    });
});
