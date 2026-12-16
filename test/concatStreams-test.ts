import {deepStrictEqual, fail, rejects} from "assert";
import {concatStreams, oleoduc, writeData} from "../src/index.ts";
import {assertErrorMessage, delay, streamArray} from "./testUtils.ts";
import {Readable} from "stream";

describe("concatStreams", () => {
    it("can concat streams", (done) => {
        let result = "";
        const source1 = streamArray(["andré"]);
        const source2 = streamArray(["bruno"]);

        concatStreams(source1, source2)
            .pipe(writeData((data) => (result += data)))
            .on("finish", () => {
                deepStrictEqual(result, "andrébruno");
                done();
            });
    });

    it("can concat streams (next function)", (done) => {
        let result = "";
        const array = [streamArray(["andré"]), streamArray(["bruno"])];
        const next = () => array.shift() as unknown as Readable;

        concatStreams(next)
            .pipe(writeData((data) => (result += data)))
            .on("finish", () => {
                deepStrictEqual(result, "andrébruno");
                done();
            });
    });

    it("can concat streams (async next function)", (done) => {
        let result = "";
        const array = [streamArray(["andré"]), streamArray(["bruno"])];
        const next = () => Promise.resolve(array.shift() as Readable);

        concatStreams(next)
            .pipe(writeData((data) => (result += data)))
            .on("finish", () => {
                deepStrictEqual(result, "andrébruno");
                done();
            });
    });

    it("can concat streams (slow async next)", (done) => {
        let result = "";
        const array = [streamArray(["andré"]), streamArray(["bruno"])];
        const next = () => delay(() => array.shift() as Readable, 2);

        concatStreams(next)
            .pipe(writeData((data) => (result += data)))
            .on("finish", () => {
                deepStrictEqual(result, "andrébruno");
                done();
            });
    });

    it("can iterate over concatStreams", async () => {
        const source1 = streamArray(["andré"]);
        const source2 = streamArray(["bruno"]);

        const chunks = [];
        for await (const chunk of concatStreams(source1, source2)) {
            chunks.push(chunk);
        }

        deepStrictEqual(chunks, ["andré", "bruno"]);
    });

    it("can concat a single stream", async () => {
        const result: string[] = [];

        await oleoduc(
            concatStreams(streamArray(["a", "b"])),
            writeData((data: string) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, ["a", "b"]);
    });

    it("should propagate the error of a concatenated stream", async () => {
        const failing = new Readable({
            objectMode: true,
            read() {
                this.destroy(new Error("boom"));
            },
        });

        try {
            await oleoduc(
                concatStreams(streamArray(["a"]), failing),
                writeData(() => {}),
            );
            fail();
        } catch (e) {
            assertErrorMessage(e, "boom");
        }
    });

    it("should propagate the error of a next function that rejects", async () => {
        try {
            await oleoduc(
                concatStreams(() => Promise.reject(new Error("boom"))),
                writeData(() => {}),
            );
            fail();
        } catch (e) {
            assertErrorMessage(e, "boom");
        }
    });

    it("should propagate the error of a next function that throws", async () => {
        try {
            await oleoduc(
                concatStreams(() => {
                    throw new Error("boom");
                }),
                writeData(() => {}),
            );
            fail();
        } catch (e) {
            assertErrorMessage(e, "boom");
        }
    });

    it("should propagate the error of a next function that fails after a first stream", async () => {
        const result: string[] = [];
        const array = [streamArray(["andré"])];
        const next = () => {
            const stream = array.shift();
            return stream ? stream : Promise.reject(new Error("boom"));
        };

        try {
            await oleoduc(
                concatStreams(next),
                writeData((data: string) => {
                    result.push(data);
                }),
            );
            fail();
        } catch (e) {
            assertErrorMessage(e, "boom");
        }

        deepStrictEqual(result, ["andré"]);
    });

    it("should destroy the current stream and the ones not consumed yet when it is destroyed", async () => {
        const current = new Readable({objectMode: true, read() {}});
        const waiting = streamArray(["b"]);
        const concatenated = concatStreams(current, waiting) as unknown as Readable;

        concatenated.destroy();
        await delay(() => {}, 10);

        deepStrictEqual([current.destroyed, waiting.destroyed], [true, true]);
    });

    it("should not ask for the next stream once it is destroyed", async () => {
        const first = new Readable({objectMode: true, read() {}});
        let calls = 0;
        const concatenated = concatStreams(() => {
            calls++;
            return calls === 1 ? first : null;
        }) as unknown as Readable;

        await delay(() => {}, 10);
        concatenated.destroy();
        first.push(null);
        await delay(() => {}, 20);

        deepStrictEqual([calls, first.destroyed], [1, true]);
    });

    it("should destroy the stream a next function resolves with once it is destroyed", async () => {
        const late = new Readable({objectMode: true, read() {}});
        const concatenated = concatStreams(async () => {
            await delay(() => {}, 10);
            return late;
        }) as unknown as Readable;

        concatenated.destroy();
        await delay(() => {}, 30);

        deepStrictEqual([late.destroyed, late.readableFlowing], [true, null]);
    });

    it("should not emit the error of a stream once it is destroyed", async () => {
        const source = new Readable({objectMode: true, read() {}});
        const concatenated = concatStreams(source) as unknown as Readable;
        const errors: Error[] = [];
        concatenated.on("error", (e) => errors.push(e));

        await delay(() => {}, 10);
        concatenated.destroy();
        source.emit("error", new Error("boom"));

        deepStrictEqual(errors, []);
    });

    it("should leave the streams already consumed alone when it is destroyed", async () => {
        const consumed = new Readable({objectMode: true, autoDestroy: false, read() {}});
        consumed.push(null);
        const current = new Readable({objectMode: true, read() {}});
        const concatenated = concatStreams(consumed, current) as unknown as Readable;
        concatenated.resume();

        await delay(() => {}, 10);
        concatenated.destroy();

        deepStrictEqual([consumed.destroyed, current.destroyed], [false, true]);
    });

    it("should not fail when a next function resolves with no stream once it is destroyed", async () => {
        const concatenated = concatStreams(async () => {
            await delay(() => {}, 10);
            return null;
        }) as unknown as Readable;
        const errors: Error[] = [];
        concatenated.on("error", (e) => errors.push(e));

        concatenated.destroy();
        await delay(() => {}, 30);

        deepStrictEqual([concatenated.destroyed, errors], [true, []]);
    });

    it("should close once it is destroyed", async () => {
        const concatenated = concatStreams(streamArray(["a"])) as unknown as Readable;
        const close = new Promise((resolve) => concatenated.on("close", resolve));

        concatenated.destroy();

        await close;
    });

    it("should emit the error of a stream once in a chain", async () => {
        const bad = new Readable({objectMode: true, read() {}});
        const concatenated = concatStreams(bad, streamArray(["a"]));
        const errors: string[] = [];
        concatenated.on("error", (e: Error) => errors.push(e.message));
        setTimeout(() => bad.destroy(new Error("inner")), 5);

        await rejects(
            oleoduc(
                concatenated,
                writeData(() => {}),
            ),
            /inner/,
        );

        deepStrictEqual(errors, ["inner"]);
    });
});
