import {deepStrictEqual, strictEqual, fail} from "assert";
import {accumulateData, writeData} from "../src/index.ts";
import {createStream} from "./testUtils.ts";

describe("accumulateData", () => {
    it("can accumulateData by grouping them (flush)", (done) => {
        const result: string[] = [];
        const source = createStream();
        source.push("John");
        source.push("Doe");
        source.push("Robert");
        source.push("Hue");
        source.push(null);

        source
            .pipe(
                accumulateData(
                    (acc, data: string, flush) => {
                        acc = [...acc, data];

                        if (acc.length < 2) {
                            return acc;
                        }

                        flush(acc.join(" "));
                        return []; // Reset accumulator
                    },
                    {accumulator: [] as string[]},
                ),
            )
            .pipe(writeData((data: string) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, ["John Doe", "Robert Hue"]);
                done();
            });
    });

    it("can accumulateData into a single chunk (no flush)", (done) => {
        const result: string[] = [];
        const source = createStream();
        source.push("j");
        source.push("o");
        source.push("h");
        source.push("n");
        source.push(null);

        source
            .pipe(accumulateData((acc, data) => acc + data, {accumulator: ""}))
            .pipe(writeData((data: string) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, ["john"]);
                done();
            });
    });

    it("should catch error in accumulateData", (done) => {
        const result = [];
        const source = createStream();
        source.push("a");
        source.push(null);

        const accumulator = accumulateData(() => {
            throw new Error("Unable to hande data");
        });
        accumulator.on("error", (e) => {
            strictEqual(e.message, "Unable to hande data");
            done();
        });

        source
            .pipe(accumulator)
            .pipe(writeData((data: string) => result.push(data)))
            .on("finish", () => {
                fail();
                done();
            });
    });

    it("should push remaining accumulator when last chunk has flushed", (done) => {
        const result: string[][] = [];
        const source = createStream();
        source.push("a1");
        source.push("a2");
        source.push("b1");
        source.push(null);

        source
            .pipe(
                accumulateData(
                    (acc, data: string, flush) => {
                        if (acc.length > 0 && acc[0][0] !== data[0]) {
                            flush(acc); // Key has changed, flush the previous group
                            return [data]; // and start a new one with the current chunk
                        }
                        return [...acc, data];
                    },
                    {accumulator: [] as string[]},
                ),
            )
            .pipe(writeData((data: string[]) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, [["a1", "a2"], ["b1"]]);
                done();
            });
    });

    it("should not push anything when source is empty", (done) => {
        const result: string[][] = [];
        const source = createStream();
        source.push(null);

        source
            .pipe(accumulateData((acc, data: string) => [...acc, data], {accumulator: [] as string[]}))
            .pipe(writeData((data: string[]) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, []);
                done();
            });
    });

    it("should not push accumulator twice when it has been flushed as is", (done) => {
        const result: number[] = [];
        const source = createStream();
        source.push(1);
        source.push(2);
        source.push(3);
        source.push(null);

        source
            .pipe(
                accumulateData(
                    (acc, data: number, flush) => {
                        const total = acc + data;
                        flush(total); // Running total
                        return total;
                    },
                    {accumulator: 0},
                ),
            )
            .pipe(writeData((data: number) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, [1, 3, 6]);
                done();
            });
    });

    it("can accumulateData with an async callback", (done) => {
        const result: string[] = [];
        const source = createStream();
        source.push("j");
        source.push("o");
        source.push("h");
        source.push("n");
        source.push(null);

        source
            .pipe(accumulateData(async (acc: string, data: string) => acc + data, {accumulator: ""}))
            .pipe(writeData((data: string) => result.push(data)))
            .on("finish", () => {
                deepStrictEqual(result, ["john"]);
                done();
            });
    });

    it("should catch async error in accumulateData", (done) => {
        const source = createStream();
        source.push("a");
        source.push(null);

        const accumulator = accumulateData(async (acc: string, data: string) => {
            throw new Error(`Unable to handle ${data}`);
        });
        accumulator.on("error", (e) => {
            strictEqual(e.message, "Unable to handle a");
            done();
        });

        source.pipe(accumulator).pipe(writeData(() => fail()));
    });
});
