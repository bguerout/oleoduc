import {PassThrough, Readable, Transform} from "stream";
import {deepStrictEqual, fail, rejects, strictEqual} from "assert";
import {assertErrorMessage, createStream, streamArray} from "./testUtils.ts";
import {pipeStreams, transformData} from "../src/index.ts";

function endlessStream() {
    let i = 0;
    return new Readable({
        objectMode: true,
        read() {
            this.push(i++);
        },
    });
}

async function captureUncaught(run: () => Promise<void>) {
    // mocha fails the running test on an uncaught error: record it instead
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

describe("makeIterable", () => {
    it("should give an iterator to a chain whose last stream is not a core stream", async () => {
        const chain = pipeStreams(
            streamArray(["a", "b"]),
            transformData((data: string) => data.toUpperCase()),
        );
        const chunks = [];
        for await (const chunk of chain) {
            chunks.push(chunk);
        }

        deepStrictEqual(chunks, ["A", "B"]);
    });

    it("should give an iterator to the only stream, and to it alone", async () => {
        const only = transformData((data: string) => data);
        only.end("a");
        const chain = pipeStreams(new PassThrough({objectMode: true}), new PassThrough({objectMode: true}));

        const chunks = [];
        for await (const chunk of pipeStreams(only)) {
            chunks.push(chunk);
        }

        deepStrictEqual([chunks, Object.prototype.hasOwnProperty.call(chain, Symbol.asyncIterator)], [["a"], false]);
    });

    it("should iterate over a binary pipeStreams without splitting its content", async () => {
        const readable = new Readable({read() {}});
        readable.push("abc");
        readable.push("def");
        readable.push(null);

        const chunks: Buffer[] = [];
        for await (const chunk of pipeStreams(readable, new PassThrough(), {objectMode: false})) {
            chunks.push(Buffer.from(chunk));
        }

        deepStrictEqual(Buffer.concat(chunks).toString(), "abcdef");
        deepStrictEqual(chunks.length <= 2, true);
    });

    [
        ["a core stream", () => new PassThrough({objectMode: true})],
        ["a stream of readable-stream 2.x", () => transformData((data: string) => data)],
    ].forEach(([name, createLast]) => {
        it(`should not throw the error a loop catches, with ${name} given last`, async () => {
            const caught = await captureUncaught(async () => {
                const readable = createStream();
                const chain = pipeStreams(
                    readable,
                    new Transform({
                        objectMode: true,
                        transform: (chunk, encoding, callback) => callback(new Error("This is a stream error")),
                    }),
                    (createLast as () => Transform)(),
                );
                readable.push("a");

                await rejects(
                    (async () => {
                        for await (const chunk of chain) {
                            fail(String(chunk));
                        }
                    })(),
                    /This is a stream error/,
                );
            });

            deepStrictEqual(caught, []);
        });
    });

    it("should not throw the error a loop catches, with a chain whose first stream is writable", async () => {
        const caught = await captureUncaught(async () => {
            const first = new PassThrough({objectMode: true});
            const chain = pipeStreams(
                first,
                new Transform({
                    objectMode: true,
                    transform: (chunk, encoding, callback) => callback(new Error("This is a stream error")),
                }),
                new PassThrough({objectMode: true}),
            );
            first.write("a");

            await rejects(
                (async () => {
                    for await (const chunk of chain) {
                        fail(String(chunk));
                    }
                })(),
                /This is a stream error/,
            );
        });

        deepStrictEqual(caught, []);
    });

    it("should honor the error of a stream of the chain", async () => {
        const readable = createStream();
        const failingStream = pipeStreams(
            readable,
            transformData(() => {
                throw new Error("This is a stream error");
            }),
        );
        readable.push("a");
        readable.push("b");

        try {
            await failingStream[Symbol.asyncIterator]().next();
            fail();
        } catch (e) {
            assertErrorMessage(e, "This is a stream error");
        }
    });

    it("should honor the error of a stream before the last one", async () => {
        const readable = createStream();
        const failingStream = pipeStreams(
            readable,
            new Transform({
                objectMode: true,
                transform: (chunk, encoding, callback) => callback(new Error("This is a stream error")),
            }),
            transformData((data: string) => data),
        );
        readable.push("a");

        try {
            for await (const chunk of failingStream) {
                fail(String(chunk));
            }
            fail();
        } catch (e) {
            assertErrorMessage(e, "This is a stream error");
        }
    });

    it("should reject with a premature close when the chain is destroyed without error", async () => {
        const chain = pipeStreams(
            createStream(),
            transformData((data: string) => data),
        );
        setTimeout(() => chain.destroy(), 10);

        await rejects(
            (async () => {
                for await (const chunk of chain) {
                    fail(String(chunk));
                }
            })(),
            {code: "ERR_STREAM_PREMATURE_CLOSE"},
        );
    });

    it("should not leave a listener on the chain once the loop is left", async () => {
        const chain = pipeStreams(
            endlessStream(),
            transformData((data: number) => data),
        );
        const before = chain.listenerCount("error");

        for await (const chunk of chain) {
            if ((chunk as unknown) === 1) {
                break;
            }
        }

        strictEqual(chain.listenerCount("error"), before);
    });

    it("should end the iteration over a chain that has already ended", async () => {
        const chain = pipeStreams(
            streamArray(["a"]),
            transformData((data: string) => data),
        );
        chain.resume();
        await new Promise((resolve) => chain.on("end", resolve));

        const chunks = [];
        for await (const chunk of chain) {
            chunks.push(chunk);
        }

        deepStrictEqual(chunks, []);
    });

    it("should destroy the whole chain, its source included, when the loop is left with break", async () => {
        const source = endlessStream();
        const chain = pipeStreams(
            source,
            transformData((data: number) => data),
        );
        // transformData (parallel-transform) emits close when destroyed, without setting destroyed
        let closed = false;
        chain.on("close", () => (closed = true));

        for await (const chunk of chain) {
            if ((chunk as unknown) === 2) {
                break;
            }
        }
        await new Promise((resolve) => setImmediate(resolve));

        deepStrictEqual([closed, source.destroyed], [true, true]);
    });

    it("should destroy the whole chain when the loop is left with break and its first stream is writable", async () => {
        const first = new PassThrough({objectMode: true});
        const chain = pipeStreams(first, new PassThrough({objectMode: true}));
        const feeding = setInterval(() => first.write("a"), 1);

        try {
            for await (const chunk of chain) {
                strictEqual(chunk, "a");
                break;
            }
            await new Promise((resolve) => setImmediate(resolve));
        } finally {
            clearInterval(feeding);
        }

        strictEqual(first.destroyed, true);
    });

    it("should keep the chain open when the loop is left through an iterable without return", async () => {
        const chain = pipeStreams(
            streamArray([1, 2, 3, 4]),
            transformData((data: number) => data),
        );
        // The way to keep reading after a break, given in MIGRATION.md
        const iterator = chain[Symbol.asyncIterator]();
        const keepOpen = {[Symbol.asyncIterator]: () => ({next: () => iterator.next()})};

        const first = [];
        for await (const chunk of keepOpen) {
            first.push(chunk);
            if ((chunk as unknown) === 2) {
                break;
            }
        }
        const rest = [];
        for await (const chunk of keepOpen) {
            rest.push(chunk);
        }

        deepStrictEqual(
            [first, rest],
            [
                [1, 2],
                [3, 4],
            ],
        );
    });
});
