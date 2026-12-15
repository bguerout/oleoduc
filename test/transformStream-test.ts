import {deepStrictEqual, fail, ok, rejects, strictEqual} from "assert";
import {Readable} from "stream";
import {assertErrorMessage, createSlowStream, createStream, delay, streamArray} from "./testUtils.ts";
import {oleoduc, transformStream, writeData} from "../src/index.ts";

describe("transformStream", () => {
    it("should transform data into a stream", (done) => {
        const chunks: string[] = [];
        const source = streamArray(["andré", "bruno"]);

        source
            .pipe(
                transformStream((data: string) => {
                    const source = createStream();
                    source.push(data + "_transformed");
                    source.push(null);
                    return source;
                }),
            )
            .pipe(
                writeData((data: string) => {
                    chunks.push(data);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(chunks, ["andré_transformed", "bruno_transformed"]);
                done();
            });
    });

    it("should transform data into a stream (async)", (done) => {
        const chunks: string[] = [];
        const source = streamArray(["andré", "bruno"]);

        source
            .pipe(
                transformStream((data: string) => {
                    const source = createStream();

                    return delay(() => {
                        source.push(data + "_transformed");
                        source.push(null);
                        return source;
                    }, 20);
                }),
            )
            .pipe(
                writeData((data: string) => {
                    chunks.push(data);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(chunks, ["andré_transformed", "bruno_transformed"]);
                done();
            });
    });

    it("should transform data into a stream (backpressure)", (done) => {
        const chunks: string[] = [];
        const source = streamArray(["andré"]);

        source
            .pipe(
                transformStream(
                    async (data: string) => {
                        const source = createStream();
                        for (let i = 0; i < 5; i++) {
                            source.push(data + "_transformed");
                        }
                        source.push(null);
                        return source;
                    },
                    {objectMode: true, highWaterMark: 1},
                ),
            )
            .pipe(createSlowStream({maxWriteInterval: 10})) // Force up streams to be paused
            .pipe(
                writeData((data: string) => {
                    chunks.push(data);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(chunks, [
                    "andré_transformed",
                    "andré_transformed",
                    "andré_transformed",
                    "andré_transformed",
                    "andré_transformed",
                ]);
                done();
            });
    });

    it("should propagate the error of a stream returned by the callback", async () => {
        try {
            await oleoduc(
                streamArray(["a"]),
                transformStream(
                    () =>
                        new Readable({
                            objectMode: true,
                            read() {
                                this.destroy(new Error("boom"));
                            },
                        }),
                ),
                writeData(() => {}),
            );
            fail();
        } catch (e) {
            assertErrorMessage(e, "boom");
        }
    });

    it("should not buffer more than its highWaterMark when the consumer is slow", async () => {
        const stream = transformStream(() => streamArray(Array.from({length: 50}, (value, index) => index)));
        let maxBuffered = 0;
        let count = 0;

        await oleoduc(
            streamArray(["a", "b"]),
            stream,
            writeData(async () => {
                maxBuffered = Math.max(maxBuffered, stream.readableLength);
                count++;
                await delay(() => {}, 1);
            }),
        );

        deepStrictEqual(count, 100);
        ok(maxBuffered <= stream.readableHighWaterMark, `${maxBuffered} chunks buffered`);
    });

    it("should reject when resuming a returned stream throws", async () => {
        const returned = new Readable({objectMode: true, read() {}});
        returned.push("x");
        returned.push("y");
        returned.push(null);
        const resume = returned.resume.bind(returned);
        let calls = 0;
        returned.resume = () => {
            calls++;
            if (calls > 1) {
                throw new Error("boom");
            }
            return resume();
        };

        try {
            await oleoduc(
                streamArray(["a"]),
                transformStream(() => returned),
                writeData(async () => {
                    await delay(() => {}, 5);
                }),
            );
            fail();
        } catch (e) {
            assertErrorMessage(e, "boom");
        }
    });

    it("should keep transforming when its buffer is full as a returned stream ends", async () => {
        let count = 0;

        await oleoduc(
            streamArray([0, 1, 2, 3]),
            transformStream(() => streamArray(Array.from({length: 17}, (value, index) => index)), {highWaterMark: 1}),
            writeData(() => {
                count++;
            }),
        );

        deepStrictEqual(count, 68);
    });

    it("should destroy the stream its callback returned when it is destroyed", async () => {
        const returned = new Readable({objectMode: true, read() {}});
        const transform = transformStream(() => returned);

        transform.write("a");
        await delay(() => {}, 10);
        transform.destroy();
        await delay(() => {}, 10);

        strictEqual(returned.destroyed, true);
    });

    it("should destroy the stream its callback resolves with once it is destroyed", async () => {
        const late = new Readable({objectMode: true, read() {}});
        const transform = transformStream(async () => {
            await delay(() => {}, 10);
            return late;
        });

        transform.write("a");
        transform.destroy();
        await delay(() => {}, 30);

        deepStrictEqual([late.destroyed, late.readableFlowing], [true, null]);
    });

    it("should not emit the error of the returned stream once it is destroyed", async () => {
        const returned = new Readable({objectMode: true, read() {}});
        const transform = transformStream(() => returned);
        const errors: Error[] = [];
        transform.on("error", (e) => errors.push(e));

        transform.write("a");
        await delay(() => {}, 10);
        transform.destroy();
        returned.emit("error", new Error("boom"));

        deepStrictEqual(errors, []);
    });

    it("should emit the error of the returned stream once in a chain", async () => {
        const transform = transformStream(() => {
            const bad = new Readable({objectMode: true, read() {}});
            setTimeout(() => bad.destroy(new Error("inner")), 5);
            return bad;
        });
        const errors: string[] = [];
        transform.on("error", (e: Error) => errors.push(e.message));

        await rejects(
            oleoduc(
                streamArray(["a"]),
                transform,
                writeData(() => {}),
            ),
            /inner/,
        );

        deepStrictEqual(errors, ["inner"]);
    });
});
