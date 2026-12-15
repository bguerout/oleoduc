import {deepStrictEqual, fail, ok, rejects} from "assert";
import {Readable} from "stream";
import {mergeStreams, oleoduc, writeData} from "../src/index.ts";
import {assertErrorMessage, delay, streamArray} from "./testUtils.ts";

function later(items: string[], ms: number) {
    const stream = new Readable({objectMode: true, read() {}});
    setTimeout(() => {
        items.forEach((item) => stream.push(item));
        stream.push(null);
    }, ms);
    return stream;
}

describe("mergeStreams", () => {
    it("can merge streams", (done) => {
        let result = "";
        const source1 = streamArray(["andré"]);
        const source2 = streamArray(["bruno"]);

        mergeStreams(source1, source2)
            .pipe(
                writeData((data) => {
                    result += data;
                }),
            )
            .on("finish", () => {
                deepStrictEqual(result, "andrébruno");
                done();
            });
    });

    it("can iterate over a merged stream", async () => {
        const source1 = streamArray(["andré"]);
        const source2 = streamArray(["bruno"]);

        const chunks = [];
        for await (const chunk of mergeStreams(source1, source2)) {
            chunks.push(chunk);
        }

        deepStrictEqual(chunks, ["andré", "bruno"]);
    });

    it("should iterate over a binary merged stream without splitting its content", async () => {
        const binary = (content: string) => {
            const stream = new Readable({read() {}});
            stream.push(content);
            stream.push(null);
            return stream;
        };

        const chunks: Buffer[] = [];
        for await (const chunk of mergeStreams(binary("abc"), binary("def"), {objectMode: false})) {
            chunks.push(Buffer.from(chunk));
        }

        deepStrictEqual(Buffer.concat(chunks).toString().length, 6);
        ok(chunks.length <= 2, `${chunks.length} chunks for 6 bytes`);
    });

    it("should wait for every stream to end", async () => {
        const result: string[] = [];

        await oleoduc(
            mergeStreams(streamArray(["a"]), later(["b"], 20)),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["a", "b"]);
    });

    it("can merge streams given as functions", async () => {
        const result: string[] = [];
        const lazy = (async () => streamArray(["b"])) as unknown as NodeJS.ReadableStream;

        await oleoduc(
            mergeStreams(streamArray(["a"]), lazy),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result.sort(), ["a", "b"]);
    });

    it("should propagate the error of a merged stream", async () => {
        const failing = new Readable({
            objectMode: true,
            read() {
                this.destroy(new Error("boom"));
            },
        });

        try {
            await oleoduc(
                mergeStreams(streamArray(["a"]), failing),
                writeData(() => {}),
            );
            fail();
        } catch (e) {
            assertErrorMessage(e, "boom");
        }
    });

    it("should not warn about too many listeners when merging many streams", async () => {
        const warnings: string[] = [];
        const onWarning = (warning: Error) => warnings.push(warning.name);
        process.on("warning", onWarning);

        try {
            const streams = Array.from({length: 20}, (value, index) => streamArray([index]));
            await oleoduc(
                mergeStreams(...streams),
                writeData(() => {}),
            );
            await delay(() => {}, 10);
        } finally {
            process.removeListener("warning", onWarning);
        }

        deepStrictEqual(warnings, []);
    });

    it("should leave the native iterator to the merged stream", () => {
        const merged = mergeStreams(streamArray(["a"]), streamArray(["b"]));

        ok(!Object.prototype.hasOwnProperty.call(merged, Symbol.asyncIterator));
    });

    it("can merge no stream", async () => {
        const result: string[] = [];

        await oleoduc(
            mergeStreams(),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, []);
    });

    it("should propagate the error of a stream function that fails", async () => {
        const failing = (async () => {
            throw new Error("boom");
        }) as unknown as NodeJS.ReadableStream;

        try {
            await oleoduc(
                mergeStreams(streamArray(["a"]), failing),
                writeData(() => {}),
            );
            fail();
        } catch (e) {
            assertErrorMessage(e, "boom");
        }
    });

    it("should destroy the streams it merges when it is destroyed", async () => {
        const first = streamArray(["a"]);
        const second = new Readable({objectMode: true, read() {}});
        const merged = mergeStreams(first, second) as Readable;

        merged.destroy();
        await delay(() => {}, 10);

        deepStrictEqual([first.destroyed, second.destroyed], [true, true]);
    });

    it("should destroy the stream of a function that resolves once it is destroyed", async () => {
        const late = new Readable({objectMode: true, read() {}});
        const merged = mergeStreams((async () => {
            await delay(() => {}, 10);
            return late;
        }) as unknown as NodeJS.ReadableStream) as Readable;

        merged.destroy();
        await delay(() => {}, 30);

        deepStrictEqual([late.destroyed, late.readableFlowing], [true, null]);
    });

    it("should not emit the error of a stream once it is destroyed", async () => {
        const source = new Readable({objectMode: true, read() {}});
        const merged = mergeStreams(source) as Readable;
        const errors: Error[] = [];
        merged.on("error", (e) => errors.push(e));

        merged.destroy();
        source.emit("error", new Error("boom"));

        deepStrictEqual(errors, []);
    });

    it("should not end once it is destroyed", async () => {
        const source = new Readable({objectMode: true, read() {}});
        const merged = mergeStreams(source) as Readable;
        const events: string[] = [];
        merged.on("end", () => events.push("end"));
        merged.on("finish", () => events.push("finish"));

        merged.destroy();
        source.push(null);
        merged.resume();
        await delay(() => {}, 20);

        deepStrictEqual(events, []);
    });

    it("should close once it is destroyed", async () => {
        const merged = mergeStreams(streamArray(["a"])) as Readable;
        const close = new Promise((resolve) => merged.on("close", resolve));

        merged.destroy();

        await close;
    });

    it("should emit the error of a stream once in a chain", async () => {
        const bad = new Readable({objectMode: true, read() {}});
        const merged = mergeStreams(streamArray(["a"]), bad);
        const errors: string[] = [];
        merged.on("error", (e: Error) => errors.push(e.message));
        setTimeout(() => bad.destroy(new Error("inner")), 5);

        await rejects(
            oleoduc(
                merged,
                writeData(() => {}),
            ),
            /inner/,
        );

        deepStrictEqual(errors, ["inner"]);
    });
});
