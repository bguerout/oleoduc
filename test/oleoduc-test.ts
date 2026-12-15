import {deepStrictEqual, fail, strictEqual} from "assert";
import {PassThrough, Stream, Transform, pipeline} from "stream";
import {assertErrorMessage, createStream, delay, streamArray} from "./testUtils.ts";
import {pipeStreams, oleoduc, transformData, writeData} from "../src/index.ts";

describe("oleoduc", () => {
    it("can create oleoduc", async () => {
        const chunks: string[] = [];
        const source = createStream();
        source.push("andré");
        source.push("bruno");
        source.push("robert");
        source.push(null);

        await oleoduc(
            source,
            transformData((data: string) => {
                return delay(() => data.substring(0, 1), 2);
            }),
            writeData((data: string) => {
                return delay(() => chunks.push(data), 2);
            }),
        );

        deepStrictEqual(chunks, ["a", "b", "r"]);
    });

    it("can build oleoduc with first writeable and last readable (duplex)", async () => {
        const chunks: string[] = [];
        const source = createStream();
        source.push("andré");
        source.push("bruno");
        source.push("robert");
        source.push(null);

        try {
            await oleoduc(
                source,
                pipeStreams(
                    transformData((data: string) => data.substring(0, 1)),
                    transformData((data: string) => "_" + data),
                ),
                writeData((data: string) => chunks.push(data)),
            );
            deepStrictEqual(chunks, ["_a", "_b", "_r"]);
        } catch (e) {
            fail(e as Error);
        }
    });

    it("can use pipeStream inside oleoduc", async () => {
        const chunks: string[] = [];
        const source = createStream();
        const piped = pipeStreams(
            source,
            transformData((d: string) => d.substring(0, 1)),
        );

        source.push("first");
        source.push(null);

        await oleoduc(
            piped,
            writeData((data: string) => chunks.push(data)),
        )
            .then(() => {
                deepStrictEqual(chunks, ["f"]);
            })
            .catch((e) => {
                fail(e);
            });
    });

    it("should propagate emitted error", (done) => {
        const source = createStream();

        oleoduc(
            source,
            writeData(() => ({})),
        )
            .then(() => {
                fail();
                done();
            })
            .catch((e) => {
                deepStrictEqual(e, "emitted");
                done();
            });

        source.push("first");
        source.emit("error", "emitted");
    });

    it("should propagate thrown error", async () => {
        const source = createStream();
        source.push("first");
        source.push(null);

        await oleoduc(
            source,
            writeData(() => {
                throw new Error("write error");
            }),
        )
            .then(() => {
                fail();
            })
            .catch((e) => {
                deepStrictEqual(e.message, "write error");
            });
    });

    it("should fail when no stream are provided", async () => {
        try {
            // @ts-expect-error TS2345
            await oleoduc();
            fail();
        } catch (e) {
            assertErrorMessage(e, "You must provide at least one stream");
        }
    });

    it("should resolve once the last stream of a pipeStreams given last has processed every chunk", async () => {
        const processed: number[] = [];
        const last = new Transform({
            objectMode: true,
            transform: (chunk, encoding, callback) => {
                setTimeout(() => {
                    processed.push(chunk);
                    callback();
                }, 10);
            },
        });

        await oleoduc(streamArray([1, 2, 3]), pipeStreams(new PassThrough({objectMode: true}), last));

        deepStrictEqual(processed, [1, 2, 3]);
    });

    it("can read a stream of the old API", async () => {
        const legacy = new Stream();
        const result: string[] = [];
        const done = oleoduc(
            legacy as unknown as NodeJS.ReadableStream,
            writeData((data: string) => {
                result.push(data);
            }),
        );

        legacy.emit("data", "a");
        legacy.emit("end");
        await done;

        deepStrictEqual(result, ["a"]);
    });

    it("should resolve when the last stream is only readable", async function () {
        if (parseInt(process.versions.node) < 14) {
            this.skip(); // Node 13 and previous do not close a readable stream once it has ended
        }
        const source = streamArray(["a", "b"]);
        source.resume();

        await oleoduc(source);
    });

    it("should reject when the last stream of a chain starting with a writable fails", async () => {
        const first = new PassThrough({objectMode: true});
        const last = transformData(() => {
            throw new Error("boom");
        });
        const done = oleoduc(first, last);
        last.resume();
        first.end("a");

        try {
            await done;
            fail();
        } catch (e) {
            assertErrorMessage(e, "boom");
        }
    });

    it("should end the streams after one destroyed on error", async function () {
        if (parseInt(process.versions.node) < 14) {
            this.skip(); // Node 13 and previous do not destroy a stream on error
        }
        const last = writeData(() => {});
        let finished = false;
        last.on("finish", () => (finished = true));

        await oleoduc(
            streamArray(["a", "b", "c"]),
            new Transform({
                objectMode: true,
                transform: (chunk: string, encoding, callback) =>
                    chunk === "c" ? callback(new Error("boom")) : callback(null, chunk),
            }),
            last,
        ).catch((e) => assertErrorMessage(e, "boom"));
        await delay(() => {}, 20);

        strictEqual(finished, true);
    });

    it("should resolve once every write of a pipeStreams given last is done", async () => {
        const written: string[] = [];

        await oleoduc(
            streamArray(["a", "b", "c"]),
            pipeStreams(
                transformData((data: string) => data.toUpperCase()),
                writeData(async (data: string) => {
                    await delay(() => {}, 10);
                    written.push(data);
                }),
            ),
        );

        deepStrictEqual(written, ["A", "B", "C"]);
    });

    it("should let stream.pipeline wait for every write of a pipeStreams given last", async () => {
        const written: string[] = [];

        await new Promise((resolve, reject) =>
            pipeline(
                streamArray(["a", "b", "c"]),
                pipeStreams(
                    new PassThrough({objectMode: true}),
                    writeData(async (data: string) => {
                        await delay(() => {}, 10);
                        written.push(data);
                    }),
                ),
                (err) => (err ? reject(err) : resolve(undefined)),
            ),
        );

        deepStrictEqual(written, ["a", "b", "c"]);
    });
});
