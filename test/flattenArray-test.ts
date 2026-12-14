import {deepStrictEqual, ok} from "assert";
import {accumulateData, flattenArray, oleoduc, writeData} from "../src/index.ts";
import {createSlowStream, delay, streamArray} from "./testUtils.ts";

describe("flattenArray", () => {
    it("can flat map an array", (done) => {
        let result = "";
        const source = streamArray([["andré", "bruno"]]);

        source
            .pipe(flattenArray())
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

    it("can flat map an array inside a pipeline", (done) => {
        let result = "";
        const source = streamArray();
        source.push("andré");
        source.push("bruno");
        source.push(null);

        source
            .pipe(
                accumulateData(
                    (acc, data: string) => {
                        return [...acc, data.substring(0, 1)];
                    },
                    {accumulator: [] as string[]},
                ),
            )
            .pipe(flattenArray())
            .pipe(
                writeData((data: string) => {
                    result += data.toUpperCase();
                }),
            )
            .on("finish", () => {
                deepStrictEqual(result, "AB");
                done();
            });
    });

    it("should stop when down streams are busy", (done) => {
        let result = "";
        const source = streamArray();
        source.push(["andré", "bruno", "robert"]); //fill the buffer
        source.push(["john", "henri"]);
        source.push(null);

        source
            .pipe(flattenArray({objectMode: true, highWaterMark: 1}))
            .pipe(createSlowStream({maxWriteInterval: 10})) // Force up streams to be paused
            .pipe(
                writeData((data) => {
                    result += "_" + data;
                }),
            )
            .on("finish", () => {
                deepStrictEqual(result, "_andré_bruno_robert_john_henri");
                done();
            });
    });

    it("should push a chunk that is not an array as it is", async () => {
        const result: number[] = [];

        await oleoduc(
            streamArray([[1, 2], 3]),
            flattenArray(),
            writeData((data: number) => {
                result.push(data);
            }),
        );

        deepStrictEqual(result, [1, 2, 3]);
    });

    it("should not buffer more than its highWaterMark when the consumer is slow", async () => {
        const stream = flattenArray();
        let maxBuffered = 0;
        let count = 0;

        await oleoduc(
            streamArray([Array.from({length: 100}, (value, index) => index)]),
            stream,
            writeData(async () => {
                maxBuffered = Math.max(maxBuffered, stream.readableLength);
                count++;
                await delay(() => {}, 1);
            }),
        );

        deepStrictEqual(count, 100);
        ok(maxBuffered <= stream.readableHighWaterMark, `${maxBuffered} chunks buffered`);
    });
});
