import {deepStrictEqual, ok} from "assert";
import {Readable} from "stream";
import {mergeStreams, writeData} from "../src/index.ts";
import {streamArray} from "./testUtils.ts";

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
});
