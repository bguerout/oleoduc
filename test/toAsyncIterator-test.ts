import {EventEmitter} from "events";
import {PassThrough, Readable} from "stream";
import {deepStrictEqual, fail} from "assert";
import {assertErrorMessage, createStream, streamArray} from "./testUtils.ts";
import {toAsyncIterator} from "../src/utils/toAsyncIterator.ts";
import {pipeStreams, transformData} from "../src/index.ts";

describe("toAsyncIterator", () => {
    it("can convert a readable stream into an iterator", async () => {
        const readable = createStream();
        readable.push("a");
        readable.push("b");
        readable.push("c");
        readable.push(null);

        const chunks = [];
        for await (const chunk of toAsyncIterator(readable)) {
            chunks.push(chunk);
        }

        deepStrictEqual(chunks, ["a", "b", "c"]);
    });

    it("should yield the chunks of a binary stream as they are, not byte by byte", async () => {
        const readable = new Readable({read() {}});
        readable.push("abcdef");
        readable.push(null);

        const chunks: string[] = [];
        for await (const chunk of toAsyncIterator(readable)) {
            chunks.push(chunk.toString());
        }

        deepStrictEqual(chunks, ["abcdef"]);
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

    it("iterator should honor error", async () => {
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
            const iterator = toAsyncIterator(failingStream);
            await iterator.next();
            fail();
        } catch (e) {
            assertErrorMessage(e, "This is a stream error");
        }

        readable.push(null);
    });

    it("can iterate over a stream of the old API", async () => {
        const old = Object.assign(new EventEmitter(), {pause: () => {}, resume: () => {}});
        setTimeout(() => {
            old.emit("data", "a");
            old.emit("data", "b");
            old.emit("end");
        }, 10);

        const chunks: string[] = [];
        for await (const chunk of toAsyncIterator(old as unknown as NodeJS.ReadableStream)) {
            chunks.push(String(chunk));
        }

        deepStrictEqual(chunks.join(""), "ab");
    });

    it("should end the iteration over a stream that has already ended", async () => {
        const readable = createStream();
        readable.push("a");
        readable.push(null);
        readable.resume();
        await new Promise((resolve) => readable.on("end", resolve));

        const chunks = [];
        for await (const chunk of toAsyncIterator(readable)) {
            chunks.push(chunk);
        }

        deepStrictEqual(chunks, []);
    });

    it("should end the iteration over a pipeStreams that has already ended", async () => {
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

    it("should not listen to a stream that has already ended", async () => {
        const readable = createStream();
        readable.push(null);
        readable.resume();
        await new Promise((resolve) => readable.on("end", resolve));
        const errorListeners = readable.listenerCount("error");
        const endListeners = readable.listenerCount("end");

        for await (const chunk of toAsyncIterator(readable)) {
            fail(String(chunk));
        }

        deepStrictEqual(
            [readable.listenerCount("error"), readable.listenerCount("end")],
            [errorListeners, endListeners],
        );
    });

    function endlessStream(options: {autoDestroy?: boolean} = {}) {
        let i = 0;
        return new Readable({
            objectMode: true,
            ...options,
            read() {
                this.push(i++);
            },
        });
    }

    it("should destroy the stream when the loop is left with break", async () => {
        const readable = endlessStream();

        for await (const chunk of toAsyncIterator(readable)) {
            if ((chunk as unknown) === 2) {
                break;
            }
        }

        deepStrictEqual(readable.destroyed, true);
    });

    it("should destroy the stream when the loop throws", async () => {
        const readable = endlessStream();

        try {
            for await (const chunk of toAsyncIterator(readable)) {
                if ((chunk as unknown) === 2) {
                    throw new Error("loop failed");
                }
            }
            fail();
        } catch (e) {
            assertErrorMessage(e, "loop failed");
        }

        deepStrictEqual(readable.destroyed, true);
    });

    it("should destroy the stream returned by pipeStreams when the loop is left with break", async () => {
        const chain = pipeStreams(
            endlessStream(),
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

        deepStrictEqual(closed, true);
    });

    it("should not destroy a stream iterated to its end", async () => {
        const readable = new Readable({objectMode: true, autoDestroy: false, read() {}});
        readable.push("a");
        readable.push(null);

        const chunks = [];
        for await (const chunk of toAsyncIterator(readable)) {
            chunks.push(chunk);
        }

        deepStrictEqual(chunks, ["a"]);
        deepStrictEqual(readable.destroyed, false);
    });

    it("should keep the stream open when the loop is left through an iterable without return", async () => {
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

    it("should leave the loop with break over a stream without destroy", async () => {
        const readable = endlessStream();
        (readable as unknown as {destroy: undefined}).destroy = undefined;

        const chunks = [];
        for await (const chunk of toAsyncIterator(readable)) {
            chunks.push(chunk);
            if ((chunk as unknown) === 1) {
                break;
            }
        }

        deepStrictEqual(chunks, [0, 1]);
    });
});
