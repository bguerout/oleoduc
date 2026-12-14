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

    it("should not warn about too many listeners when concatenating many streams", async () => {
        const warnings: string[] = [];
        const onWarning = (warning: Error) => warnings.push(warning.name);
        process.on("warning", onWarning);

        try {
            const streams = Array.from({length: 20}, (value, index) => streamArray([index]));
            await oleoduc(
                concatStreams(...streams),
                writeData(() => {}),
            );
            await delay(() => {}, 10);
        } finally {
            process.removeListener("warning", onWarning);
        }

        deepStrictEqual(warnings, []);
    });
});
