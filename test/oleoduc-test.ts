import assert, {deepStrictEqual, fail, ok, strictEqual} from "assert";
import {PassThrough, Readable, Stream, Transform, Writable, pipeline} from "stream";
import {createServer, get} from "http";
import {AddressInfo} from "net";
import {assertErrorMessage, captureUncaught, createSlowStream, createStream, delay, streamArray} from "./testUtils.ts";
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

    describe("with streams of the old API", () => {
        // Streams that only emit events, as the ones of the `through` package or of slow-stream: no state, no finish
        class LegacyWritable extends Stream {
            written: unknown[] = [];
            ended = false;
            destroyed = false;
            writable = true;
            constructor(private readonly closeEvents: string[]) {
                super();
            }
            write(chunk: unknown) {
                this.written.push(chunk);
                return true;
            }
            end() {
                this.ended = true;
                setImmediate(() => this.closeEvents.forEach((event) => this.emit(event)));
            }
            destroy() {
                this.destroyed = true;
            }
        }

        it("should pipe a stream of the old API in the middle of the chain", async () => {
            const written: string[] = [];

            await oleoduc(
                streamArray(["a", "b", "c"]),
                createSlowStream({maxWriteInterval: 5}),
                writeData((data: string) => {
                    written.push(data);
                }),
            );

            deepStrictEqual(written, ["a", "b", "c"]);
        });

        ["finish", "close"].forEach((event) => {
            it(`should resolve once a writable of the old API given last emits ${event}`, async () => {
                const last = new LegacyWritable([event]);

                await oleoduc(streamArray(["a", "b"]), last as unknown as NodeJS.WritableStream);

                deepStrictEqual([last.written, last.ended], [["a", "b"], true]);
            });
        });

        // Echoes what it is written as data, and stops accepting chunks while it is paused, as `through` does
        class LegacyEcho extends Stream {
            writable = true;
            readable = true;
            received = 0;
            private paused = false;
            constructor(private readonly endEvents: string[]) {
                super();
            }
            write(chunk: unknown) {
                this.received++;
                this.emit("data", chunk);
                return !this.paused;
            }
            pause() {
                this.paused = true;
            }
            resume() {
                this.paused = false;
                this.emit("drain");
            }
            end() {
                setImmediate(() => this.endEvents.forEach((event) => this.emit(event)));
            }
        }

        it("should not stall on a writable of the old API given last that echoes what it is written", async () => {
            const last = new LegacyEcho(["end", "finish", "close"]);
            const received: unknown[] = [];
            last.on("data", (chunk) => received.push(chunk));

            await oleoduc(
                streamArray(Array.from({length: 100}, (_, i) => i)),
                last as unknown as NodeJS.WritableStream,
            );

            strictEqual(received.length, 100);
        });

        it("should resolve when a stream of the old API in the middle only emits end once ended", async () => {
            const written: unknown[] = [];

            await oleoduc(
                streamArray(["a", "b"]),
                new LegacyEcho(["end"]) as unknown as NodeJS.ReadWriteStream,
                writeData((data: string) => {
                    written.push(data);
                }),
            );

            deepStrictEqual(written, ["a", "b"]);
        });

        it("should leave no listener on a stream of the old API once the chain is done", async () => {
            const counts = (stream: Stream) =>
                ["data", "end", "error", "close", "drain"].map((e) => stream.listenerCount(e));
            const middle = new LegacyEcho(["end", "finish", "close"]);
            const last = new LegacyWritable(["finish", "close"]);
            const before = [counts(middle), counts(last)];

            await oleoduc(
                streamArray(["a"]),
                middle as unknown as NodeJS.ReadWriteStream,
                last as unknown as NodeJS.WritableStream,
            );
            await delay(() => {}, 20);

            deepStrictEqual([counts(middle), counts(last)], before);
        });

        it("should leave the errors a writable of the old API emits once the chain is done to its own listeners", async () => {
            const last = new LegacyWritable(["finish"]);
            const errors: string[] = [];
            last.on("error", (e: Error) => errors.push(e.message));

            const caught = await captureUncaught(async () => {
                await oleoduc(streamArray(["a"]), last as unknown as NodeJS.WritableStream);
                last.emit("error", new Error("socket hang up"));
            });

            deepStrictEqual([errors, caught], [["socket hang up"], []]);
        });

        it("should wait for the drain of a writable of the old API that is full", async () => {
            const last = new LegacyWritable(["close"]);
            let accepted = 0;
            let waitingForDrain = false;
            let writtenWhileFull = 0;
            last.write = (chunk: unknown) => {
                if (waitingForDrain) {
                    writtenWhileFull++;
                }
                waitingForDrain = true;
                last.written.push(chunk);
                accepted++;
                setImmediate(() => {
                    waitingForDrain = false;
                    last.emit("drain");
                });
                return false;
            };

            await oleoduc(streamArray(["a", "b", "c"]), last as unknown as NodeJS.WritableStream);

            deepStrictEqual([last.written, accepted, writtenWhileFull], [["a", "b", "c"], 3, 0]);
        });

        it("should reject when a stream of the old API fails, and destroy the others", async () => {
            const legacy = new Stream();
            const last = writeData(() => {}) as Writable;

            const done = oleoduc(legacy as unknown as NodeJS.ReadableStream, last);
            legacy.emit("error", new Error("boom"));

            await assert.rejects(done, {message: "boom"});
            strictEqual(last.destroyed, true);
        });

        it("should destroy a stream of the old API when another stream fails", async () => {
            const legacy = new LegacyWritable(["close"]);

            await assert.rejects(
                oleoduc(
                    streamArray(["a"]),
                    transformData(() => {
                        throw new Error("boom");
                    }),
                    legacy as unknown as NodeJS.WritableStream,
                ),
                {message: "boom"},
            );

            strictEqual(legacy.destroyed, true);
        });

        it("should honor the pause of a stream of the old API when the chain is slower", async () => {
            let paused = false;
            let pauses = 0;
            const queue = Array.from({length: 40}, (_, i) => i);
            const flush = () => {
                while (!paused && queue.length > 0) {
                    legacy.emit("data", queue.shift());
                }
                if (queue.length === 0) {
                    legacy.emit("end");
                }
            };
            const legacy = Object.assign(new Stream(), {
                pause: () => {
                    paused = true;
                    pauses++;
                },
                resume: () => {
                    paused = false;
                    setImmediate(flush);
                },
            });
            const written: number[] = [];

            const done = oleoduc(
                legacy as unknown as NodeJS.ReadableStream,
                writeData(async (data: number) => {
                    await delay(() => {}, 1);
                    written.push(data);
                }),
            );
            flush();
            await done;

            // Paused only when the chain is full, not for every chunk
            deepStrictEqual([written.length, pauses > 0, pauses < 20], [40, true, true]);
        });

        it("should read a stream of the old API that has no resume, and emits later", async () => {
            const legacy = new Stream();
            const written: string[] = [];

            const done = oleoduc(
                legacy as unknown as NodeJS.ReadableStream,
                writeData((data: string) => {
                    written.push(data);
                }),
            );
            await delay(() => {}, 10);
            legacy.emit("data", "a");
            legacy.emit("end");
            await done;

            deepStrictEqual(written, ["a"]);
        });

        it("should buffer the data of a stream of the old API that cannot be paused", async () => {
            const legacy = new Stream();
            const written: number[] = [];

            const done = oleoduc(
                legacy as unknown as NodeJS.ReadableStream,
                writeData(async (data: number) => {
                    await delay(() => {}, 1);
                    written.push(data);
                }),
            );
            for (let i = 0; i < 40; i++) {
                legacy.emit("data", i);
            }
            legacy.emit("end");
            await done;

            strictEqual(written.length, 40);
        });

        it("should reject when a writable of the old API closes before the chain has ended it", async () => {
            const last = new LegacyWritable([]);
            last.write = (chunk: unknown) => {
                last.written.push(chunk);
                setImmediate(() => last.emit("close"));
                return true;
            };

            const source = createStream();
            source.push("a");

            await assert.rejects(oleoduc(source, last as unknown as NodeJS.WritableStream), {
                code: "ERR_STREAM_PREMATURE_CLOSE",
            });
        });

        it("should reject when a stream of the old API closes before its end", async () => {
            const legacy = new Stream();
            const done = oleoduc(
                legacy as unknown as NodeJS.ReadableStream,
                writeData(() => {}),
            );

            legacy.emit("data", "a");
            legacy.emit("close");

            await assert.rejects(done, {code: "ERR_STREAM_PREMATURE_CLOSE"});
        });
    });

    it("should resolve when the last stream is only readable", async () => {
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

    it("should destroy every stream once one of them fails, the source included", async () => {
        const source = createStream();
        source.push("a");
        const middle = new PassThrough({objectMode: true});
        const failing = new Transform({
            objectMode: true,
            transform: (chunk, encoding, callback) => callback(new Error("boom")),
        });
        const last = writeData(() => {}) as Writable;

        await assert.rejects(oleoduc(source, middle, failing, last), {message: "boom"});

        const streams: Array<Readable | Writable> = [source, middle, failing, last];
        deepStrictEqual(
            streams.map((s) => s.destroyed),
            [true, true, true, true],
        );
    });

    it("should give the error to the error listener of a stream after the one that fails", async () => {
        const errors: string[] = [];
        const last = new PassThrough({objectMode: true});
        last.on("error", (e) => errors.push(e.message));
        const source = new Readable({
            objectMode: true,
            read() {
                this.destroy(new Error("boom"));
            },
        });

        await assert.rejects(oleoduc(source, last), {message: "boom"});

        deepStrictEqual(errors, ["boom"]);
    });

    it("should destroy a transformData given last when the source fails", async () => {
        const source = createStream();
        const last = transformData((data: string) => data);
        let closed = false;
        last.on("close", () => (closed = true));

        const done = oleoduc(source, last);
        source.destroy(new Error("boom"));

        await assert.rejects(done, {message: "boom"});
        await delay(() => {}, 10);
        // parallel-transform has no destroyed property
        strictEqual(closed, true);
    });

    it("should reject once the signal is aborted and destroy the streams", async () => {
        const controller = new AbortController();
        const source = createStream();
        const last = writeData(() => {}) as Writable;

        const done = oleoduc(source, last, {signal: controller.signal});
        controller.abort();

        await assert.rejects(done, {name: "AbortError"});
        deepStrictEqual([source.destroyed, last.destroyed], [true, true]);
    });

    it("should reject once the signal is aborted when there is only one stream", async () => {
        const controller = new AbortController();
        const source = createStream();

        const done = oleoduc(source, {signal: controller.signal});
        controller.abort();

        await assert.rejects(done, {name: "AbortError"});
        strictEqual(source.destroyed, true);
    });

    it("should accept an async generator as a stage", async () => {
        const written: string[] = [];

        await oleoduc(
            streamArray(["a", "b"]),
            async function* (source: AsyncIterable<string>) {
                for await (const chunk of source) {
                    yield chunk.toUpperCase();
                }
            },
            writeData((data: string) => {
                written.push(data);
            }),
        );

        deepStrictEqual(written, ["A", "B"]);
    });

    it("should leave process.stdout usable when it is given last", async () => {
        await oleoduc(streamArray([]), process.stdout);
        await oleoduc(streamArray([]), process.stdout);

        strictEqual(process.stdout.destroyed, false);
        strictEqual(process.stdout.writableEnded, false);
    });

    ["stdout", "stderr"].forEach((name) => {
        it(`should write the chunks to process.${name} and leave it usable`, async () => {
            const stdio = process[name as "stdout" | "stderr"];
            const written: unknown[] = [];
            const original = stdio.write;
            stdio.write = ((chunk: unknown, callback: () => void) => {
                written.push(chunk);
                callback();
                return true;
            }) as typeof stdio.write;

            try {
                await oleoduc(streamArray(["a", "b"]), stdio);
            } finally {
                stdio.write = original;
            }

            deepStrictEqual(written, ["a", "b"]);
        });

        it(`should reject when process.${name} refuses a chunk`, async () => {
            await assert.rejects(oleoduc(streamArray([1]), process[name as "stdout" | "stderr"]), {
                code: "ERR_INVALID_ARG_TYPE",
            });
        });
    });

    it("should resolve once a single duplex stream has finished, without its output being read", async () => {
        const stream = new PassThrough({objectMode: true});
        const done = oleoduc(stream);

        stream.end("a");

        await done;
    });

    it("should resolve once a chain whose last stream is a duplex has finished, without its output being read", async () => {
        await oleoduc(pipeStreams(streamArray(["a"]), new PassThrough({objectMode: true})));
    });

    it("should reject at once when the signal is already aborted", async () => {
        const source = createStream();
        const controller = new AbortController();
        controller.abort();

        await assert.rejects(
            oleoduc(
                source,
                writeData(() => {}),
                {signal: controller.signal},
            ),
            {name: "AbortError"},
        );

        strictEqual(source.destroyed, true);
    });

    it("should reject at once when the signal given with a single stream is already aborted", async () => {
        const source = createStream();
        const controller = new AbortController();
        controller.abort();

        await assert.rejects(oleoduc(source, {signal: controller.signal}), {name: "AbortError"});
    });

    it("should accept an async function given last", async () => {
        const received: string[] = [];

        await oleoduc(streamArray(["a", "b"]), async (source: AsyncIterable<string>) => {
            for await (const chunk of source) {
                received.push(chunk);
            }
        });

        deepStrictEqual(received, ["a", "b"]);
    });

    it("should refuse stream options at compile time, and generators in pipeStreams", () => {
        async function* generator(source: AsyncIterable<unknown>) {
            yield* source;
        }
        const source = streamArray([]);
        const sink = writeData(() => {});
        const neverCalled = () => {
            // @ts-expect-error oleoduc() only takes {signal}
            oleoduc(source, sink, {highWaterMark: 1});
            // @ts-expect-error a generator is a stage of oleoduc() only
            pipeStreams(source, generator);
        };

        ok(neverCalled);
    });

    it("should reject when the last stream closes before its end", async () => {
        const last = new PassThrough({objectMode: true});

        const done = oleoduc(createStream(), last);
        last.destroy();

        await assert.rejects(done, {code: "ERR_STREAM_PREMATURE_CLOSE"});
    });

    it("should reject when the only stream closes before its end", async () => {
        const source = createStream();

        const done = oleoduc(source);
        source.destroy();

        await assert.rejects(done, {code: "ERR_STREAM_PREMATURE_CLOSE"});
    });

    [
        {description: "that has no writeHead", props: {headersSent: false}},
        {description: "that has no headersSent", props: {writeHead: () => {}}},
    ].forEach(({description, props}) => {
        it(`should destroy a last stream ${description} when the chain fails, as pipeline does`, async () => {
            const source = createStream();
            const last = Object.assign(new Writable({write: (chunk, encoding, callback) => callback()}), props);

            const done = oleoduc(source, last);
            source.destroy(new Error("boom"));

            await assert.rejects(done, {message: "boom"});
            strictEqual(last.destroyed, true);
        });
    });

    describe("with an http response given last", () => {
        async function serve(handler: Parameters<typeof createServer>[1]) {
            const server = createServer(handler);
            await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
            const {port} = server.address() as AddressInfo;
            const request = () =>
                new Promise<{status?: number; body: string; error?: Error}>((resolve) => {
                    get(`http://127.0.0.1:${port}`, (res) => {
                        let body = "";
                        res.on("data", (c) => (body += c));
                        res.on("end", () => resolve({status: res.statusCode, body}));
                        res.on("error", (error) => resolve({status: res.statusCode, body, error}));
                        res.on("aborted", () => resolve({status: res.statusCode, body, error: new Error("aborted")}));
                    }).on("error", (error) => resolve({body: "", error}));
                });
            return {request, close: () => server.close()};
        }

        it("should write the chunks and end the response", async () => {
            const {request, close} = await serve(async (_req, res) => {
                await oleoduc(streamArray(["a", "b"]), res);
            });

            const result = await request();
            close();

            deepStrictEqual([result.status, result.body], [200, "ab"]);
        });

        it("should leave the response to the caller when the chain fails before anything is sent", async () => {
            const {request, close} = await serve(async (_req, res) => {
                try {
                    await oleoduc(
                        streamArray(["a"]),
                        transformData(() => {
                            throw new Error("boom");
                        }),
                        res,
                    );
                } catch {
                    res.statusCode = 500;
                    res.end("failed");
                }
            });

            const result = await request();
            close();

            deepStrictEqual([result.status, result.body], [500, "failed"]);
        });

        it("should not destroy the response once it is ended", async () => {
            let destroyCalls = 0;
            const {request, close} = await serve(async (_req, res) => {
                const destroy = res.destroy.bind(res);
                res.destroy = (error) => {
                    destroyCalls++;
                    return destroy(error);
                };
                await oleoduc(streamArray(["a"]), res);
                await delay(() => {}, 20);
            });

            await request();
            await delay(() => {}, 50);
            close();

            strictEqual(destroyCalls, 0);
        });

        it("should reject when the response refuses a chunk", async () => {
            let error: unknown;
            const {request, close} = await serve(async (_req, res) => {
                error = await oleoduc(streamArray([1]), res).catch((e) => e);
                res.statusCode = 500;
                res.end();
            });

            await request();
            close();

            strictEqual((error as {code: string}).code, "ERR_INVALID_ARG_TYPE");
        });

        it("should reject when the client leaves before the end of the response", async () => {
            let outcome!: (error: unknown) => void;
            const error = new Promise((resolve) => (outcome = resolve));
            const server = createServer(async (_req, res) => {
                const source = createStream();
                source.push("a");
                outcome(await oleoduc(source, res).catch((e) => e));
            });
            await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
            const {port} = server.address() as AddressInfo;

            get(`http://127.0.0.1:${port}`, (res) => res.once("data", () => res.destroy())).on("error", () => {});
            const result = await error;
            server.close();

            strictEqual((result as {code: string}).code, "ERR_STREAM_PREMATURE_CLOSE");
        });

        it("should abort the response when the chain fails once a chunk is sent", async () => {
            // the source never ends: the failure comes from the signal
            const {request, close} = await serve(async (_req, res) => {
                const controller = new AbortController();
                const source = createStream();
                source.push("a");
                setTimeout(() => controller.abort(), 20);
                await oleoduc(source, res, {signal: controller.signal}).catch(() => {});
            });

            const result = await request();
            close();

            ok(result.error, "the client must see the response as incomplete");
        });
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
