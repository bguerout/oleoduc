import {deepStrictEqual, fail, notStrictEqual, ok, strictEqual, throws} from "assert";
import {PassThrough, Stream, Transform} from "stream";
import {createSlowStream, createStream, delay, streamArray} from "./testUtils.ts";
import {oleoduc, pipeStreams, flattenArray, transformData, writeData} from "../src/index.ts";

describe("pipeStreams", () => {
    it("can pipe streams", (done) => {
        const chunks: string[] = [];
        const source = createStream();
        source.push("first");
        source.push(null);

        pipeStreams(
            source,
            transformData((data: string) => data.substring(0, 1)),
            writeData((data: string) => {
                chunks.push(data);
            }),
        )
            .on("finish", () => {
                deepStrictEqual(chunks, ["f"]);
                done();
            })
            .on("error", () => {
                fail();
                done();
            });
    });

    it("can iterate over a piped stream", async () => {
        const chunks: string[] = [];
        const source = createStream();
        source.push("andré");
        source.push("bruno");
        source.push("robert");
        source.push(null);

        const stream = pipeStreams(
            source,
            transformData((data: string) => data.substring(0, 1)),
        );

        for await (const chunk of stream) {
            chunks.push(chunk.toString());
        }

        deepStrictEqual(chunks, ["a", "b", "r"]);
    });

    it("can pipe a pipe stream", (done) => {
        const chunks: string[] = [];
        const source = createStream();
        source.push("andré");
        source.push("bruno");
        source.push("robert");
        source.push(null);

        pipeStreams(source)
            .pipe(transformData((data: string) => data.substring(0, 1)))
            .pipe(
                writeData((data: string) => {
                    chunks.push(data);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(chunks, ["a", "b", "r"]);
                done();
            });
    });

    it("can build pipe with first writeable and last readable (duplex)", (done) => {
        const chunks: string[] = [];
        const source = createStream();
        source.push("andré");
        source.push("bruno");
        source.push("robert");
        source.push(null);

        source
            .pipe(
                pipeStreams(
                    transformData((data: string) => data.substring(0, 1)),
                    transformData((data) => "_" + data),
                ),
            )
            .pipe(
                writeData((data: string) => {
                    chunks.push(data);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(chunks, ["_a", "_b", "_r"]);
                done();
            });
    });

    it("can pipe inside a pipe", (done) => {
        const chunks: string[] = [];
        const source = createStream();
        const nested = pipeStreams(
            source,
            transformData((d: string) => d.substring(0, 1)),
        );

        source.push("first");
        source.push(null);

        pipeStreams(
            nested,
            writeData((data: string) => {
                chunks.push(data);
            }),
        )
            .on("finish", () => {
                deepStrictEqual(chunks, ["f"]);
                done();
            })
            .on("error", (e) => {
                fail(e);
                done();
            });
    });

    it("can handle back pressure", (done) => {
        let result = "";
        const source = createStream();
        source.push(["andré", "bruno", "robert"]);
        source.push(null);

        pipeStreams(
            source,
            flattenArray({highWaterMark: 1}),
            createSlowStream({maxWriteInterval: 10}),
            writeData((data: string) => {
                result += data;
            }),
        ).on("finish", () => {
            deepStrictEqual(result, "andrébrunorobert");
            done();
        });
    });

    it("can handle back pressure with nested pipe", (done) => {
        let result = "";
        const source = createStream();
        source.push(["andré", "bruno", "robert"]);
        source.push(null);

        pipeStreams(
            source,
            pipeStreams(flattenArray({highWaterMark: 1}), createSlowStream({maxWriteInterval: 10})),
            writeData((data: string) => {
                result += data;
            }),
        ).on("finish", () => {
            deepStrictEqual(result, "andrébrunorobert");
            done();
        });
    });

    it("should propagate emitted error", (done) => {
        const source = createStream();

        pipeStreams(
            source,
            writeData(() => {}),
        )
            .on("finish", () => {
                fail();
                done();
            })
            .on("error", (e) => {
                deepStrictEqual(e, "emitted");
                done();
            });

        source.push("first");
        source.emit("error", "emitted");
    });

    it("should propagate thrown error", (done) => {
        const source = createStream();
        source.push("first");
        source.push(null);

        pipeStreams(
            source,
            writeData(() => {
                throw new Error("write error");
            }),
        )
            .on("finish", () => {
                fail();
                done();
            })
            .on("error", (e) => {
                deepStrictEqual(e.message, "write error");
                done();
            });
    });

    it("should throw when no stream is given", () => {
        throws(() => (pipeStreams as (...args: unknown[]) => unknown)(), /You must provide at least one stream/);
    });

    it("should return the stream itself when it is the only one", () => {
        const stream = new PassThrough();

        strictEqual(pipeStreams(stream), stream);
    });

    it("should return the last stream when the first one is only readable", () => {
        const last = writeData(() => {});

        strictEqual(pipeStreams(streamArray([]), last), last);
    });

    it("should return the first stream when the last one is only writable", () => {
        const first = new PassThrough({objectMode: true});

        strictEqual(
            pipeStreams(
                first,
                writeData(() => {}),
            ),
            first,
        );
    });

    it("should not make a chain ending with a writable iterable", () => {
        const chain = pipeStreams(
            streamArray([]),
            writeData(() => {}),
        );

        strictEqual(Symbol.asyncIterator in chain, false);
    });

    it("should keep the binary mode given in options", () => {
        type States = {_readableState: {objectMode: boolean}; _writableState: {objectMode: boolean}};
        const chain = pipeStreams(new PassThrough(), new PassThrough(), {objectMode: false}) as unknown as States;

        strictEqual(chain._readableState.objectMode, false);
        strictEqual(chain._writableState.objectMode, false);
    });

    it("should emit finish once the last stream has finished", async () => {
        const last = new Transform({
            objectMode: true,
            transform: (chunk, encoding, callback) => {
                setTimeout(() => callback(null, chunk), 10);
            },
        });
        let lastFinished = false;
        const lastFinish = new Promise((resolve) => {
            last.on("finish", () => {
                lastFinished = true;
                resolve(undefined);
            });
        });
        const chain = pipeStreams(new PassThrough({objectMode: true}), last);
        const finishes: boolean[] = [];
        chain.on("finish", () => finishes.push(lastFinished));

        chain.resume();
        chain.write("a");
        chain.end("b");
        await lastFinish;

        ok(finishes.indexOf(true) !== -1, `finish emitted while last stream finished: ${finishes}`);
    });

    it("should not buffer more than its highWaterMark when the consumer is slow", async () => {
        const chain = pipeStreams(new PassThrough({objectMode: true}), new PassThrough({objectMode: true}));
        let maxBuffered = 0;
        const done = oleoduc(
            chain,
            writeData(async () => {
                maxBuffered = Math.max(maxBuffered, chain.readableLength);
                await delay(() => {}, 1);
            }),
        );

        for (let i = 0; i < 100; i++) {
            chain.write(String(i));
        }
        chain.end();
        await done;

        ok(maxBuffered <= chain.readableHighWaterMark, `${maxBuffered} chunks buffered`);
    });

    it("should wrap a stream of the old API into a new stream", () => {
        const last = writeData(() => {});

        notStrictEqual(pipeStreams(new Stream() as unknown as NodeJS.ReadableStream, last), last);
    });
});
