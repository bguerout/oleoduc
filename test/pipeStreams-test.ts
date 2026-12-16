import {deepStrictEqual, fail, notStrictEqual, ok, rejects, strictEqual, throws} from "assert";
import {PassThrough, Readable, Stream, Transform, Writable} from "stream";
import {createServer, get} from "http";
import {AddressInfo} from "net";
import {captureUncaught, createSlowStream, createStream, delay, streamArray} from "./testUtils.ts";
import {isReadableStream} from "../src/utils/isReadableStream.ts";
import {oleoduc, pipeStreams, flattenArray, transformData, writeData, accumulateData} from "../src/index.ts";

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

    it("should return a stream that is only writable when the last one is", () => {
        const first = new PassThrough({objectMode: true});
        const chain = pipeStreams(
            first,
            writeData(() => {}),
        );

        notStrictEqual(chain, first);
        strictEqual(isReadableStream(chain), false);
    });

    it("should finish once the last stream has finished when it is only writable", async () => {
        const written: string[] = [];
        const chain = pipeStreams(
            transformData((data: string) => data.toUpperCase()),
            writeData(async (data: string) => {
                await delay(() => {}, 10);
                written.push(data);
            }),
        );
        const finish = new Promise((resolve) => chain.on("finish", resolve));

        ["a", "b", "c"].forEach((data) => chain.write(data));
        chain.end();
        await finish;

        deepStrictEqual(written, ["A", "B", "C"]);
    });

    it("should emit finish then close when its last stream is only writable", async () => {
        const chain = pipeStreams(
            new PassThrough({objectMode: true}),
            writeData(() => {}),
        );
        const events: string[] = [];
        chain.on("finish", () => events.push("finish"));
        chain.on("close", () => events.push("close"));

        chain.end("a");
        await delay(() => {}, 20);

        deepStrictEqual(events, ["finish", "close"]);
    });

    it("should emit the error then close once when its last stream, only writable, is destroyed", async () => {
        const last = writeData(() => {});
        const chain = pipeStreams(new PassThrough({objectMode: true}), last);
        const events: (string | undefined)[] = [];
        chain.on("error", (e: NodeJS.ErrnoException) => events.push(e.code));
        chain.on("close", () => events.push("close"));

        (last as Writable).destroy();
        await delay(() => {}, 20);

        deepStrictEqual(events, ["ERR_STREAM_PREMATURE_CLOSE", "close"]);
    });

    it("should fail once when its last stream, only writable, is destroyed while it is ended", async () => {
        const last = writeData(() => {});
        const chain = pipeStreams(new PassThrough({objectMode: true}), last);
        const events: (string | undefined)[] = [];
        chain.on("error", (e: NodeJS.ErrnoException) => events.push(e.code));
        chain.on("close", () => events.push("close"));

        (last as Writable).destroy();
        chain.end("a");
        await delay(() => {}, 20);

        deepStrictEqual(events, ["ERR_STREAM_PREMATURE_CLOSE", "close"]);
    });

    function failOnB() {
        return new Transform({
            objectMode: true,
            transform: (chunk: string, encoding, callback) =>
                chunk === "b" ? callback(new Error("boom")) : callback(null, chunk),
        });
    }

    it("should emit a single error when its first stream fails and its last one is only writable", async () => {
        const chain = pipeStreams(
            failOnB(),
            writeData(() => {}),
        );
        let errors = 0;
        chain.on("error", () => errors++);

        ["a", "b", "c"].forEach((data) => chain.write(data));
        chain.end();
        await delay(() => {}, 50);

        strictEqual(errors, 1);
    });

    it("should emit a single error when its first stream fails and its last one is readable", async () => {
        const chain = pipeStreams(failOnB(), new PassThrough({objectMode: true}));
        let errors = 0;
        chain.on("error", () => errors++);

        chain.resume();
        ["a", "b", "c"].forEach((data) => chain.write(data));
        chain.end();
        await delay(() => {}, 50);

        strictEqual(errors, 1);
    });

    it("should close when its first stream fails and its last one is only writable", async () => {
        const chain = pipeStreams(
            transformData((data: string) => {
                if (data === "b") {
                    throw new Error("boom");
                }
                return data;
            }),
            writeData(() => {}),
        );
        const events: string[] = [];
        chain.on("error", () => events.push("error"));
        chain.on("close", () => events.push("close"));

        ["a", "b", "c"].forEach((data) => chain.write(data));
        chain.end();
        await delay(() => {}, 50);

        deepStrictEqual(events, ["error", "close"]);
    });

    ["stdout", "stderr"].forEach((name) => {
        it(`should finish once process.${name} has been written to, and leave it usable`, async () => {
            const stdio = process[name as "stdout" | "stderr"];
            const written: unknown[] = [];
            const original = stdio.write;
            stdio.write = ((chunk: unknown, callback: () => void) => {
                written.push(chunk);
                callback();
                return true;
            }) as typeof stdio.write;
            let ended: boolean;

            try {
                const chain = pipeStreams(new PassThrough({objectMode: true}), stdio);
                const finish = new Promise((resolve) => chain.on("finish", resolve));
                chain.end("a");
                await finish;
                ended = stdio.writableEnded;
            } finally {
                stdio.write = original;
            }

            deepStrictEqual([written, ended], [["a"], false]);
        });
    });

    it("should not finish once its first stream has failed when its last one is only writable", async () => {
        const chain = pipeStreams(
            failOnB(),
            writeData(() => {}),
        );
        const events: string[] = [];
        chain.on("error", () => events.push("error"));
        chain.on("finish", () => events.push("finish"));
        chain.on("close", () => events.push("close"));

        ["a", "b", "c"].forEach((data) => chain.write(data));
        chain.end();
        await delay(() => {}, 50);

        deepStrictEqual(events, ["error", "close"]);
    });

    it("should not finish once its first stream has failed when its last one is readable", async () => {
        const chain = pipeStreams(failOnB(), new PassThrough({objectMode: true}));
        const events: string[] = [];
        chain.on("error", () => events.push("error"));
        chain.on("finish", () => events.push("finish"));
        chain.on("close", () => events.push("close"));

        chain.resume();
        ["a", "b", "c"].forEach((data) => chain.write(data));
        chain.end();
        await delay(() => {}, 50);

        deepStrictEqual(events, ["error", "close"]);
    });

    it("should finish once its last stream, an http response, has finished, then close", async () => {
        const events: string[] = [];
        const server = createServer((request, response) => {
            response.on("finish", () => events.push("response:finish"));
            const chain = pipeStreams(new PassThrough(), response);
            chain.on("finish", () => events.push("finish"));
            chain.on("close", () => events.push("close"));
            chain.end("ok");
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const {port} = server.address() as AddressInfo;

        await new Promise((resolve) => get(`http://127.0.0.1:${port}`, (res) => res.resume().on("end", resolve)));
        await delay(() => {}, 20);
        server.close();

        deepStrictEqual(events.slice(0, 2), ["response:finish", "finish"]);
    });

    it("should emit the error of its last stream when it is only writable", async () => {
        const chain = pipeStreams(
            new PassThrough({objectMode: true}),
            writeData(() => {
                throw new Error("boom");
            }),
        );
        const error = new Promise<Error>((resolve) => chain.on("error", resolve));

        chain.write("a");

        strictEqual((await error).message, "boom");
    });

    it("should not stall when a chain that is only writable is nested in another one", async () => {
        let written = 0;

        await oleoduc(
            streamArray(Array.from({length: 100}, (_, i) => i)),
            pipeStreams(
                new PassThrough({objectMode: true}),
                pipeStreams(
                    transformData((data: number) => data),
                    writeData(() => {
                        written++;
                    }),
                ),
            ),
        );

        strictEqual(written, 100);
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
        await delay(() => {}, 20);

        deepStrictEqual(finishes, [true]);
    });

    it("should emit close once when the last stream closes", async () => {
        const last = new PassThrough({objectMode: true});
        const lastClose = new Promise((resolve) => last.on("close", resolve));
        const chain = pipeStreams(new PassThrough({objectMode: true}), last);
        let closes = 0;
        chain.on("close", () => closes++);

        chain.resume();
        chain.end("a");
        await new Promise((resolve) => chain.on("finish", resolve));
        await lastClose;
        await delay(() => {}, 20);

        strictEqual(closes, 1);
    });

    it("should finish when the last stream finishes without closing", async () => {
        const last = new PassThrough({objectMode: true, autoDestroy: false});
        const chain = pipeStreams(new PassThrough({objectMode: true}), last);
        const finish = new Promise((resolve) => chain.on("finish", resolve));

        chain.resume();
        chain.end("a");

        await finish;
    });

    it("should fail when the last stream has been destroyed before the end", async () => {
        const last = new PassThrough({objectMode: true});
        const chain = pipeStreams(new PassThrough({objectMode: true}), last);
        const events: (string | undefined)[] = [];
        chain.on("error", (e: NodeJS.ErrnoException) => events.push(e.code));
        chain.on("finish", () => events.push("finish"));

        chain.resume();
        chain.write("a");
        last.destroy();
        await delay(() => {}, 10);
        chain.end();
        await delay(() => {}, 10);

        deepStrictEqual(events, ["ERR_STREAM_PREMATURE_CLOSE"]);
    });

    it("should fail when the last stream is destroyed while the chain ends", async () => {
        const last = new Transform({
            objectMode: true,
            transform: (chunk, encoding, callback) => {
                setTimeout(() => callback(null, chunk), 50);
            },
        });
        const chain = pipeStreams(new PassThrough({objectMode: true}), last);
        const events: (string | undefined)[] = [];
        chain.on("error", (e: NodeJS.ErrnoException) => events.push(e.code));
        chain.on("finish", () => events.push("finish"));

        chain.resume();
        chain.end("a");
        await delay(() => {}, 10);
        last.destroy();
        await delay(() => {}, 20);

        deepStrictEqual(events, ["ERR_STREAM_PREMATURE_CLOSE"]);
    });

    it("should finish when the last stream has finished before the chain ends", async () => {
        let taken = false;
        const takeOne = new Transform({
            objectMode: true,
            transform(chunk, encoding, callback) {
                if (!taken) {
                    taken = true;
                    this.push(chunk);
                    this.push(null);
                }
                callback();
            },
        });
        const last = new PassThrough({objectMode: true, autoDestroy: false});
        const chain = pipeStreams(new PassThrough({objectMode: true}), takeOne, last);
        const finish = new Promise((resolve) => chain.on("finish", resolve));

        chain.resume();
        chain.write("a");
        chain.write("b");
        await new Promise((resolve) => last.on("finish", resolve));
        chain.end();

        await finish;
    });

    it("should close once when the last stream fails", async () => {
        const chain = pipeStreams(
            new PassThrough({objectMode: true}),
            transformData(() => {
                throw new Error("boom");
            }),
        );
        let closes = 0;
        chain.on("close", () => closes++);
        const error = new Promise((resolve) => chain.on("error", resolve));

        chain.resume();
        chain.write("a");
        await error;
        await delay(() => {}, 20);

        strictEqual(closes, 1);
    });

    it("should emit the error then close when the last stream is destroyed before its end", async () => {
        const last = new PassThrough({objectMode: true});
        const chain = pipeStreams(new PassThrough({objectMode: true}), last);
        const events: (string | undefined)[] = [];
        chain.on("error", (e: NodeJS.ErrnoException) => events.push(e.code));
        chain.on("close", () => events.push("close"));

        chain.resume();
        chain.write("a");
        last.destroy();
        await delay(() => {}, 20);

        deepStrictEqual(events, ["ERR_STREAM_PREMATURE_CLOSE", "close"]);
    });

    it("should emit close once when the last stream closes, with autoDestroy off", async () => {
        const last = new PassThrough({objectMode: true});
        const chain = pipeStreams(new PassThrough({objectMode: true}), last, {objectMode: true, autoDestroy: false});
        let closes = 0;
        chain.on("close", () => closes++);

        chain.resume();
        chain.end("a");
        await new Promise((resolve) => chain.on("finish", resolve));
        last.destroy();
        await delay(() => {}, 20);

        strictEqual(closes, 1);
    });

    it("should emit close once when its last stream is only writable", async () => {
        const first = new PassThrough({objectMode: true});
        const last = new Writable({objectMode: true, write: (chunk, encoding, callback) => callback()});
        const chain = pipeStreams(first, last);
        let closes = 0;
        chain.on("close", () => closes++);

        chain.end("a");
        await new Promise((resolve) => last.on("finish", resolve));
        await delay(() => {}, 20);
        await delay(() => {}, 20);

        strictEqual(closes, 1);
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

    it("should return its last stream when the first one is of the old API", () => {
        const last = writeData(() => {});

        strictEqual(pipeStreams(new Stream() as unknown as NodeJS.ReadableStream, last), last);
    });

    it("should emit finish and close when the last stream after a stream of the old API does", async () => {
        const legacy = new Stream();
        const last = new PassThrough({objectMode: true});
        const chain = pipeStreams(legacy as unknown as NodeJS.ReadableStream, last);
        const events: string[] = [];
        chain.on("finish", () => events.push("finish"));
        chain.on("close", () => events.push("close"));

        legacy.emit("data", "a");
        legacy.emit("end");
        last.resume();
        await new Promise((resolve) => last.on("finish", resolve));
        await delay(() => {}, 20);

        deepStrictEqual(events, ["finish", "close"]);
    });

    it("should close when a stream other than the last one fails", async () => {
        const chain = pipeStreams(
            transformData((data: number) => {
                if (data === 2) {
                    throw new Error("boom");
                }
                return data;
            }),
            new PassThrough({objectMode: true}),
        );
        const close = new Promise((resolve) => chain.on("close", resolve));
        chain.on("error", () => {});

        chain.resume();
        streamArray([1, 2, 3]).pipe(chain);

        await close;
    });

    it("should not close while its output has not been read", async () => {
        const last = new PassThrough({objectMode: true});
        const chain = pipeStreams(new PassThrough({objectMode: true}), last);
        let closes = 0;
        chain.on("close", () => closes++);

        chain.end("a");
        await new Promise((resolve) => last.on("end", resolve));
        await delay(() => {}, 20);

        strictEqual(closes, 0);
    });

    it("should destroy the stream it returns when another one fails", async () => {
        const last = new PassThrough({objectMode: true});
        const chain = pipeStreams(
            streamArray([1]),
            transformData(() => {
                throw new Error("boom");
            }),
            last,
        );

        await new Promise((resolve) => chain.on("error", resolve));
        await delay(() => {}, 10);

        strictEqual(last.destroyed, true);
    });

    it("should not end its destination when a stream fails", async () => {
        const chain = pipeStreams(
            new PassThrough({objectMode: true}),
            transformData((data: string) => {
                if (data === "e") {
                    throw new Error("boom");
                }
                return data;
            }),
        );
        const events: string[] = [];
        chain.on("error", () => events.push("error"));
        const destination = new Writable({objectMode: true, write: (chunk, encoding, callback) => callback()});
        destination.on("finish", () => events.push("finish"));

        chain.pipe(destination);
        ["a", "b", "c", "d"].forEach((data) => chain.write(data));
        chain.end("e");
        await delay(() => {}, 50);

        deepStrictEqual([events, destination.writableEnded], [["error"], false]);
    });

    it("should not end its destination when a stream in the middle of the chain fails", async () => {
        const chain = pipeStreams(
            new PassThrough({objectMode: true}),
            transformData((data: string) => {
                if (data === "e") {
                    throw new Error("boom");
                }
                return data;
            }),
            new PassThrough({objectMode: true}),
        );
        const events: string[] = [];
        chain.on("error", () => events.push("error"));
        const destination = new Writable({objectMode: true, write: (chunk, encoding, callback) => callback()});
        destination.on("finish", () => events.push("finish"));

        chain.pipe(destination);
        ["a", "b", "c", "d"].forEach((data) => chain.write(data));
        chain.end("e");
        await delay(() => {}, 50);

        deepStrictEqual([events, destination.writableEnded], [["error"], false]);
    });

    it("should not throw when a stream of the old API fails then closes", () => {
        const legacy = new Stream();
        pipeStreams(legacy as unknown as NodeJS.ReadableStream, new PassThrough({objectMode: true})).on(
            "error",
            () => {},
        );

        legacy.emit("error", new Error("boom"));
        legacy.emit("close");
    });

    it("should close once when a stream other than the last one fails after the chain has ended", async () => {
        const chain = pipeStreams(
            new PassThrough({objectMode: true}),
            transformData((data: string) => {
                if (data === "c") {
                    throw new Error("boom");
                }
                return data;
            }),
            new PassThrough({objectMode: true}),
        );
        let closes = 0;
        chain.on("close", () => closes++);
        chain.on("error", () => {});

        chain.resume();
        ["a", "b", "c"].forEach((data) => chain.write(data));
        chain.end("e");
        await delay(() => {}, 100);

        strictEqual(closes, 1);
    });

    it("should close after its error, and never end, when a stream other than the last one fails", async () => {
        const chain = pipeStreams(
            new PassThrough({objectMode: true}),
            transformData((data: string) => {
                if (data === "c") {
                    throw new Error("boom");
                }
                return data;
            }),
            new PassThrough({objectMode: true}),
        );
        const events: string[] = [];
        chain.on("error", () => events.push("error"));
        chain.on("end", () => events.push("end"));
        chain.on("close", () => events.push("close"));

        ["a", "b", "c"].forEach((data) => chain.write(data));
        chain.end();
        await delay(() => {}, 50);
        chain.resume();
        await delay(() => {}, 50);

        deepStrictEqual(events, ["error", "close"]);
    });

    function failOnC() {
        return new Transform({
            objectMode: true,
            transform: (chunk: string, encoding, callback) =>
                chunk === "c" ? callback(new Error("boom")) : callback(null, chunk),
        });
    }

    async function eventsOfChainFailingWith(failing: NodeJS.ReadWriteStream) {
        const chain = pipeStreams(new PassThrough({objectMode: true}), failing, new PassThrough({objectMode: true}));
        const events: string[] = [];
        chain.on("error", () => events.push("error"));
        chain.on("end", () => events.push("end"));
        chain.on("close", () => events.push("close"));
        chain.on("data", (data: string) => events.push(data));

        ["a", "b", "c", "d"].forEach((data) => chain.write(data));
        await delay(() => {}, 50);

        return events;
    }

    it("should close, and never end, when a stream destroyed on error fails", async () => {
        deepStrictEqual(await eventsOfChainFailingWith(failOnC()), ["a", "b", "error", "close"]);
    });

    it("should close, and never end, when accumulateData fails", async () => {
        const failing = accumulateData(async (acc: null, data: string, flush: (data: string) => Promise<void>) => {
            if (data === "c") {
                throw new Error("boom");
            }
            await flush(data);
            return acc;
        });

        deepStrictEqual(await eventsOfChainFailingWith(failing), ["a", "b", "error", "close"]);
    });

    describe("when nobody listens for error on a chain whose last stream is only writable (as in 0.9.x)", () => {
        function failingWriter() {
            return writeData(() => {
                throw new Error("write failed");
            });
        }

        it("should give the error of another stream to the listeners of the first stream", async () => {
            const first = new PassThrough({objectMode: true});
            const errors: string[] = [];
            first.on("error", (e: Error) => errors.push(`first ${e.message}`));

            pipeStreams(first, failingWriter()); // the returned chain is not kept
            first.write("a");
            await delay(() => {}, 20);

            deepStrictEqual(errors, ["first write failed"]);
        });

        it("should not give the error of the first stream twice to its listeners", async () => {
            const first = failOnB();
            const errors: string[] = [];
            first.on("error", (e: Error) => errors.push(`first ${e.message}`));

            pipeStreams(
                first,
                writeData(() => {}),
            );
            first.write("b");
            await delay(() => {}, 20);

            deepStrictEqual(errors, ["first boom"]);
        });

        it("should call a listener of the first stream registered with once only once", async () => {
            const first = new PassThrough({objectMode: true});
            const middle = new PassThrough({objectMode: true});
            const errors: string[] = [];
            first.once("error", (e: Error) => errors.push(`first ${e.message}`));
            first.on("error", () => {});

            pipeStreams(
                first,
                middle,
                writeData(() => {}),
            );
            middle.emit("error", new Error("one"));
            middle.emit("error", new Error("two"));
            await delay(() => {}, 20);

            deepStrictEqual(errors, ["first one"]);
        });

        it("should emit the error on the chain when it is listened to, and give it to the first stream", async () => {
            const first = new PassThrough({objectMode: true});
            const errors: string[] = [];
            first.on("error", (e: Error) => errors.push(`first ${e.message}`));

            const chain = pipeStreams(first, failingWriter());
            chain.on("error", (e: Error) => errors.push(`chain ${e.message}`));
            first.write("a");
            await delay(() => {}, 20);

            deepStrictEqual(errors.sort(), ["chain write failed", "first write failed"]);
        });

        it("should emit the error on the chain when nobody listens to the first stream either", async () => {
            const first = new PassThrough({objectMode: true});
            const chain = pipeStreams(first, failingWriter()) as unknown as {
                emit: (event: string, ...args: unknown[]) => boolean;
            };
            const emitted: string[] = [];
            const emit = chain.emit.bind(chain);
            // Without any listener, the error thrown by emit would stop the test: record it instead
            chain.emit = (event: string, ...args: unknown[]) => {
                if (event === "error") {
                    emitted.push((args[0] as Error).message);
                    return false;
                }
                return emit(event, ...args);
            };

            first.write("a");
            await delay(() => {}, 20);

            deepStrictEqual(emitted, ["write failed"]);
        });
    });

    function failingWritable() {
        return new Writable({
            objectMode: true,
            write(chunk, encoding, callback) {
                callback(new Error("write failed"));
            },
        });
    }

    it("should throw the error of a chain nobody listens to, even when its first stream is piped into", async () => {
        const caught = await captureUncaught(async () => {
            const source = new PassThrough({objectMode: true});
            const first = new PassThrough({objectMode: true});
            source.pipe(first);

            pipeStreams(first, failingWritable());
            source.write("a");
            await delay(() => {}, 20);
        });

        deepStrictEqual(caught, ["write failed"]);
    });

    it("should give the error to a listener of the first stream when it is piped into", async () => {
        const errors: string[] = [];
        const caught = await captureUncaught(async () => {
            const source = new PassThrough({objectMode: true});
            const first = new PassThrough({objectMode: true});
            first.on("error", (e: Error) => errors.push(`first ${e.message}`));
            source.pipe(first);

            pipeStreams(first, failingWritable());
            source.write("a");
            await delay(() => {}, 20);
        });

        deepStrictEqual([errors, caught], [["first write failed"], []]);
    });

    describe("when its first stream is only readable", () => {
        function failingSource() {
            const source = createStream();
            source.push("a");
            return source;
        }

        it("should destroy every stream, the source included, when a stream fails", async () => {
            const source = failingSource();
            const middle = new PassThrough({objectMode: true});
            const last = new PassThrough({objectMode: true});
            const chain = pipeStreams(
                source,
                middle,
                transformData(() => {
                    throw new Error("boom");
                }),
                last,
            );
            chain.on("error", () => {});

            await delay(() => {}, 20);

            deepStrictEqual([source.destroyed, middle.destroyed, last.destroyed], [true, true, true]);
        });

        it("should emit the error on its last stream when that one drops the error it is destroyed with", async () => {
            const source = createStream();
            const chain = pipeStreams(
                source,
                transformData((data: string) => data),
            );
            const error = new Promise<Error>((resolve) => chain.on("error", resolve));

            source.destroy(new Error("boom"));

            strictEqual((await error).message, "boom");
        });

        it("should give an error to a listener registered with once, and not throw", async () => {
            const errors: string[] = [];
            const caught = await captureUncaught(async () => {
                const source = createStream();
                const chain = pipeStreams(source, new PassThrough({objectMode: true}));
                chain.once("error", (e: Error) => errors.push(e.message));
                source.destroy(new Error("boom"));
                await delay(() => {}, 20);
            });

            deepStrictEqual([errors, caught], [["boom"], []]);
        });

        it("should give an error to a listener registered before the chain was built, and not throw", async () => {
            const errors: string[] = [];
            const caught = await captureUncaught(async () => {
                const source = createStream();
                const last = new PassThrough({objectMode: true});
                last.on("error", (e: Error) => errors.push(e.message));
                pipeStreams(source, last);
                source.destroy(new Error("boom"));
                await delay(() => {}, 20);
            });

            deepStrictEqual([errors, caught], [["boom"], []]);
        });

        it("should throw the error of a chain nobody listens to", async () => {
            const caught = await captureUncaught(async () => {
                const source = createStream();
                pipeStreams(source, new PassThrough({objectMode: true}));
                source.destroy(new Error("boom"));
                await delay(() => {}, 20);
            });

            deepStrictEqual(caught, ["boom"]);
        });

        it("should throw the error of a chain whose last stream drops it, when nobody listens to it", async () => {
            const caught = await captureUncaught(async () => {
                const source = createStream();
                pipeStreams(
                    source,
                    transformData((data: string) => data),
                );
                source.destroy(new Error("boom"));
                await delay(() => {}, 20);
            });

            deepStrictEqual(caught, ["boom"]);
        });

        it("should emit the error when the source is destroyed without error, with transformData given last", async () => {
            const source = createStream();
            const chain = pipeStreams(
                source,
                transformData((data: string) => data),
            );
            const codes: (string | undefined)[] = [];
            chain.on("error", (e: NodeJS.ErrnoException) => codes.push(e.code));

            source.destroy();
            await delay(() => {}, 20);

            deepStrictEqual(codes, ["ERR_STREAM_PREMATURE_CLOSE"]);
        });

        it("should not emit an error when its last stream, transformData, is destroyed by its consumer", async () => {
            const source = createStream();
            const chain = pipeStreams(
                source,
                transformData((data: string) => data),
            );
            const errors: Error[] = [];
            chain.on("error", (e: Error) => errors.push(e));

            chain.destroy();
            await delay(() => {}, 20);

            deepStrictEqual([source.destroyed, errors], [true, []]);
        });

        it("should leave no listener on process.stdout once the chain is done", async () => {
            const before = process.stdout.listenerCount("error");

            for (let i = 0; i < 12; i++) {
                pipeStreams(streamArray([]), process.stdout);
            }
            await delay(() => {}, 50);

            strictEqual(process.stdout.listenerCount("error"), before);
        });

        it("should destroy the source without error when its last stream is destroyed by its consumer", async () => {
            const source = createStream();
            const last = new PassThrough({objectMode: true});
            const errors: Error[] = [];
            const chain = pipeStreams(source, last);
            chain.on("error", (e) => errors.push(e));
            let caught: string[] = [];

            caught = await captureUncaught(async () => {
                chain.destroy();
                await delay(() => {}, 20);
            });

            deepStrictEqual([source.destroyed, errors, caught], [true, [], []]);
        });

        it("should destroy the source when the loop over the chain is left", async () => {
            const source = streamArray([1, 2, 3]);
            const caught = await captureUncaught(async () => {
                for await (const chunk of pipeStreams(source, new PassThrough({objectMode: true}))) {
                    ok(chunk);
                    break;
                }
                await delay(() => {}, 20);
            });

            deepStrictEqual([source.destroyed, caught], [true, []]);
        });

        it("should emit the error when the source is destroyed without error before its end", async () => {
            const source = createStream();
            const chain = pipeStreams(source, new PassThrough({objectMode: true}));
            const error = new Promise<NodeJS.ErrnoException>((resolve) => chain.on("error", resolve));

            source.destroy();

            strictEqual((await error).code, "ERR_STREAM_PREMATURE_CLOSE");
        });

        it("should return its last stream when it is of the old API, and write to it", async () => {
            const written: unknown[] = [];
            const legacy = Object.assign(new Stream(), {
                write: (chunk: unknown) => !!written.push(chunk),
                end: () => setImmediate(() => legacy.emit("close")),
            });

            const chain = pipeStreams(streamArray(["a", "b"]), legacy as unknown as NodeJS.WritableStream);
            await delay(() => {}, 20);

            deepStrictEqual([chain === (legacy as unknown), written], [true, ["a", "b"]]);
        });

        describe("with an http response given last", () => {
            async function serve(handler: Parameters<typeof createServer>[1]) {
                const server = createServer(handler);
                await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
                const {port} = server.address() as AddressInfo;
                const request = () =>
                    new Promise<{status?: number; body: string; aborted: boolean}>((resolve) => {
                        get(`http://127.0.0.1:${port}`, (res) => {
                            let body = "";
                            res.on("data", (c) => (body += c));
                            res.on("end", () => resolve({status: res.statusCode, body, aborted: false}));
                            res.on("aborted", () => resolve({status: res.statusCode, body, aborted: true}));
                        }).on("error", () => resolve({body: "", aborted: true}));
                    });
                return {request, close: () => server.close()};
            }

            it("should write the chunks and end the response", async () => {
                const {request, close} = await serve((_req, res) => {
                    pipeStreams(streamArray(["a", "b"]), res);
                });

                const result = await request();
                close();

                deepStrictEqual([result.status, result.body], [200, "ab"]);
            });

            it("should emit the error on the response and let the caller answer when nothing is sent yet", async () => {
                const {request, close} = await serve((_req, res) => {
                    pipeStreams(
                        streamArray(["a"]),
                        transformData(() => {
                            throw new Error("boom");
                        }),
                        res,
                    ).on("error", () => {
                        res.statusCode = 500;
                        res.end("failed");
                    });
                });

                const result = await request();
                close();

                deepStrictEqual([result.status, result.body], [500, "failed"]);
            });

            it("should abort the response when the chain fails once a chunk is sent", async () => {
                const {request, close} = await serve((_req, res) => {
                    const source = createStream();
                    source.push("a");
                    setTimeout(() => source.destroy(new Error("boom")), 20);
                    pipeStreams(source, res).on("error", () => {});
                });

                const result = await request();
                close();

                strictEqual(result.aborted, true);
            });

            it("should destroy the source when the client leaves", async () => {
                let source!: Readable;
                const served = new Promise<void>((resolve) => {
                    const server = createServer((_req, res) => {
                        source = createStream();
                        source.push("a");
                        source.on("close", () => {
                            server.close();
                            resolve();
                        });
                        pipeStreams(source, res).on("error", () => {});
                    });
                    server.listen(0, "127.0.0.1", () => {
                        const {port} = server.address() as AddressInfo;
                        get(`http://127.0.0.1:${port}`, (res) => res.once("data", () => res.destroy())).on(
                            "error",
                            () => {},
                        );
                    });
                });

                await served;

                strictEqual(source.destroyed, true);
            });
        });
    });

    describe("when its first stream is writable", () => {
        function slowWriter() {
            return new Writable({objectMode: true, write: (chunk, encoding, callback) => setTimeout(callback, 5)});
        }

        it("should destroy every stream, emit the error then close, when a stream fails and its last one is readable", async () => {
            const first = new PassThrough({objectMode: true});
            const middle = failOnB();
            const last = new PassThrough({objectMode: true});
            const chain = pipeStreams(first, middle, last);
            const events: string[] = [];
            chain.on("error", (e: Error) => events.push(`error ${e.message}`));
            chain.on("close", () => events.push("close"));

            ["a", "b"].forEach((data) => chain.write(data));
            await delay(() => {}, 30);

            deepStrictEqual(
                [first.destroyed, middle.destroyed, last.destroyed, chain.destroyed, events],
                [true, true, true, true, ["error boom", "close"]],
            );
        });

        it("should destroy every stream, emit the error then close, when a stream fails and its last one is only writable", async () => {
            const first = new PassThrough({objectMode: true});
            const middle = failOnB();
            const last = slowWriter();
            const chain = pipeStreams(first, middle, last);
            const events: string[] = [];
            chain.on("error", (e: Error) => events.push(`error ${e.message}`));
            chain.on("close", () => events.push("close"));

            ["a", "b"].forEach((data) => chain.write(data));
            await delay(() => {}, 30);

            deepStrictEqual(
                [first.destroyed, middle.destroyed, last.destroyed, (chain as Writable).destroyed, events],
                [true, true, true, true, ["error boom", "close"]],
            );
        });

        it("should refuse a write once a stream has failed", async () => {
            const chain = pipeStreams(failOnB(), new PassThrough({objectMode: true}));
            chain.on("error", () => {});
            chain.write("b");
            await delay(() => {}, 30);

            const error = await new Promise<NodeJS.ErrnoException | null | undefined>((resolve) =>
                chain.write("c", resolve),
            );

            strictEqual(error?.code, "ERR_STREAM_DESTROYED");
        });

        it("should destroy every stream, without error, when its last stream is readable and it is destroyed", async () => {
            const first = new PassThrough({objectMode: true});
            const middle = new PassThrough({objectMode: true});
            const last = new PassThrough({objectMode: true});
            const chain = pipeStreams(first, middle, last);
            const errors: Error[] = [];
            chain.on("error", (e: Error) => errors.push(e));

            chain.destroy();
            await delay(() => {}, 20);

            deepStrictEqual([first.destroyed, middle.destroyed, last.destroyed, errors], [true, true, true, []]);
        });

        it("should destroy every stream, without error, when its last stream is only writable and it is destroyed", async () => {
            const first = new PassThrough({objectMode: true});
            const middle = new PassThrough({objectMode: true});
            const last = slowWriter();
            const chain = pipeStreams(first, middle, last);
            const errors: Error[] = [];
            chain.on("error", (e: Error) => errors.push(e));

            (chain as Writable).destroy();
            await delay(() => {}, 20);

            deepStrictEqual([first.destroyed, middle.destroyed, last.destroyed, errors], [true, true, true, []]);
        });

        it("should fail when its last stream, readable, is destroyed before its end", async () => {
            const last = new PassThrough({objectMode: true});
            const chain = pipeStreams(new PassThrough({objectMode: true}), last);
            const codes: (string | undefined)[] = [];
            chain.on("error", (e: NodeJS.ErrnoException) => codes.push(e.code));

            last.destroy();
            await delay(() => {}, 20);

            deepStrictEqual(codes, ["ERR_STREAM_PREMATURE_CLOSE"]);
        });

        it("should fail when its last stream, only writable, is destroyed before its end", async () => {
            const last = slowWriter();
            const chain = pipeStreams(new PassThrough({objectMode: true}), last);
            const codes: (string | undefined)[] = [];
            chain.on("error", (e: NodeJS.ErrnoException) => codes.push(e.code));

            last.destroy();
            await delay(() => {}, 20);

            deepStrictEqual(codes, ["ERR_STREAM_PREMATURE_CLOSE"]);
        });

        it("should fail when its first stream is destroyed before its end", async () => {
            const first = new PassThrough({objectMode: true});
            const chain = pipeStreams(first, new PassThrough({objectMode: true}));
            const codes: (string | undefined)[] = [];
            chain.on("error", (e: NodeJS.ErrnoException) => codes.push(e.code));

            first.destroy();
            await delay(() => {}, 20);

            deepStrictEqual(codes, ["ERR_STREAM_PREMATURE_CLOSE"]);
        });

        it("should give the error to the listeners of the first stream and of the chain", async () => {
            const first = new PassThrough({objectMode: true});
            const errors: string[] = [];
            first.on("error", (e: Error) => errors.push(`first ${e.message}`));

            const chain = pipeStreams(first, failOnB(), new PassThrough({objectMode: true}));
            chain.on("error", (e: Error) => errors.push(`chain ${e.message}`));
            ["a", "b"].forEach((data) => chain.write(data));
            await delay(() => {}, 30);

            deepStrictEqual(errors.sort(), ["chain boom", "first boom"]);
        });

        it("should give the error to the listeners of a first stream that drops the error it is destroyed with", async () => {
            const first = transformData((data: string) => data);
            const errors: string[] = [];
            first.on("error", (e: Error) => errors.push(`first ${e.message}`));

            pipeStreams(first, failingWritable()); // the returned chain is not kept
            first.write("a");
            await delay(() => {}, 30);

            deepStrictEqual(errors, ["first write failed"]);
        });

        it("should destroy the streams of a chain nested in another one that is destroyed", async () => {
            const first = new PassThrough({objectMode: true});
            const last = new PassThrough({objectMode: true});

            await rejects(
                oleoduc(
                    streamArray(["a", "b"]),
                    pipeStreams(first, last),
                    writeData(() => {
                        throw new Error("boom");
                    }),
                ),
                /boom/,
            );
            await delay(() => {}, 10);

            deepStrictEqual([first.destroyed, last.destroyed], [true, true]);
        });

        it("should destroy the streams of a chain, only writable, nested in another one that is aborted", async () => {
            const first = new PassThrough({objectMode: true});
            const last = slowWriter();
            const controller = new AbortController();
            const done = oleoduc(createStream(), pipeStreams(first, last), {signal: controller.signal});

            await delay(() => controller.abort(), 10);
            await rejects(done, {name: "AbortError"});
            await delay(() => {}, 10);

            deepStrictEqual([first.destroyed, last.destroyed], [true, true]);
        });

        it("should end its last stream, a stream of the old API, and finish with it", async () => {
            const written: string[] = [];
            const legacy = new Stream() as unknown as NodeJS.WritableStream & {writable: boolean};
            legacy.writable = true;
            legacy.write = ((chunk: string) => written.push(chunk) > 0) as typeof legacy.write;
            legacy.end = (() => {
                legacy.emit("finish");
                return legacy;
            }) as typeof legacy.end;
            const chain = pipeStreams(new PassThrough({objectMode: true}), legacy);
            const finish = new Promise((resolve) => chain.on("finish", resolve));

            chain.write("a");
            chain.end("b");
            await finish;

            deepStrictEqual([written, isReadableStream(chain)], [["a", "b"], false]);
        });

        function legacyEcho() {
            type Echo = Stream & {
                readable: boolean;
                writable: boolean;
                write: (chunk: unknown) => boolean;
                end: () => void;
            };
            const echo = new Stream() as Echo;
            echo.readable = true;
            echo.writable = true;
            echo.write = (chunk) => echo.emit("data", chunk) || true;
            echo.end = () => {
                echo.emit("end");
                echo.emit("finish");
                echo.emit("close");
            };
            return echo as unknown as NodeJS.ReadWriteStream;
        }

        it("should give the chunks of its last stream, a duplex of the old API without pause nor resume", async () => {
            const chain = pipeStreams(new PassThrough({objectMode: true}), legacyEcho(), {
                objectMode: true,
                highWaterMark: 1,
            });
            const received: string[] = [];
            chain.on("data", (chunk: string) => received.push(chunk));
            const end = new Promise((resolve) => chain.on("end", resolve));

            ["a", "b", "c"].forEach((data) => chain.write(data));
            chain.end();
            await end;

            deepStrictEqual([received, isReadableStream(chain)], [["a", "b", "c"], true]);
        });

        it("should not destroy its first stream once the chain is finished, when its last one is only writable", async () => {
            const first = new PassThrough({objectMode: true, autoDestroy: false});
            const chain = pipeStreams(
                first,
                writeData(() => {}),
            );
            const finish = new Promise((resolve) => chain.on("finish", resolve));

            chain.end("a");
            await finish;
            await delay(() => {}, 20);

            strictEqual(first.destroyed, false);
        });

        it("should not destroy its first stream once the chain is finished, when its last one is readable", async () => {
            const first = new PassThrough({objectMode: true, autoDestroy: false});
            const chain = pipeStreams(first, new PassThrough({objectMode: true}));
            const close = new Promise((resolve) => chain.on("close", resolve));

            chain.resume();
            chain.end("a");
            await close;

            strictEqual(first.destroyed, false);
        });

        it("should not give its first stream an error when its consumer destroys it", async () => {
            const first = new PassThrough({objectMode: true});
            const errors: Error[] = [];
            first.on("error", (e: Error) => errors.push(e));

            (pipeStreams(first, new PassThrough({objectMode: true})) as unknown as Writable).destroy();
            await delay(() => {}, 20);

            deepStrictEqual(errors, []);
        });

        it("should close once its last stream, only writable, has closed, with autoDestroy off", async () => {
            const last = new Writable({objectMode: true, write: (chunk, encoding, callback) => callback()});
            const chain = pipeStreams(new PassThrough({objectMode: true}), last, {
                objectMode: true,
                autoDestroy: false,
            });
            let closes = 0;
            chain.on("close", () => closes++);

            chain.end("a");
            await new Promise((resolve) => chain.on("finish", resolve));
            last.destroy();
            await delay(() => {}, 20);

            strictEqual(closes, 1);
        });

        it("should emit the error then close once, with autoDestroy off and a last stream only writable that fails", async () => {
            const chain = pipeStreams(
                new PassThrough({objectMode: true}),
                new Writable({objectMode: true, write: (chunk, encoding, callback) => callback(new Error("boom"))}),
                {objectMode: true, autoDestroy: false},
            );
            const events: string[] = [];
            chain.on("error", () => events.push("error"));
            chain.on("close", () => events.push("close"));

            chain.write("b");
            await delay(() => {}, 30);

            deepStrictEqual(events, ["error", "close"]);
        });

        it("should emit the error then close once, with autoDestroy off and a last stream readable that fails", async () => {
            const chain = pipeStreams(new PassThrough({objectMode: true}), failOnB(), {
                objectMode: true,
                autoDestroy: false,
            });
            const events: string[] = [];
            chain.on("error", () => events.push("error"));
            chain.on("close", () => events.push("close"));

            chain.write("b");
            await delay(() => {}, 30);

            deepStrictEqual(events, ["error", "close"]);
        });
    });
});
