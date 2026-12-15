import {deepStrictEqual, fail} from "assert";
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
        const next = () => array.shift() as Readable;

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
});
