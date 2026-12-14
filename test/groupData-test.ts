import {deepStrictEqual} from "assert";
import {Writable} from "stream";
import {createStream, streamArray} from "./testUtils.ts";
import {groupData, oleoduc, writeData} from "../src/index.ts";

describe("groupData", () => {
    it("can create group of data", (done) => {
        const results: string[][] = [];
        const source = createStream();
        source.push("abc");
        source.push("def");
        source.push("ghi");
        source.push(null);

        source
            .pipe(groupData())
            .pipe(
                writeData((group: string[]) => {
                    return results.push(group);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(results, [["abc"], ["def"], ["ghi"]]);
                done();
            });
    });

    it("can create group of data with custom size", (done) => {
        const results: string[][] = [];
        const source = createStream();
        source.push("abc");
        source.push("def");
        source.push("ghi");
        source.push(null);

        source
            .pipe(groupData({size: 2}))
            .pipe(
                writeData((group: string[]) => {
                    return results.push(group);
                }),
            )
            .on("finish", () => {
                deepStrictEqual(results, [["abc", "def"], ["ghi"]]);
                done();
            });
    });

    it("should not copy the group for each item", async () => {
        // A group rebuilt for each item costs size² / 2 copies: 450 million here
        const size = 30000;
        const groups: number[][] = [];
        const start = Date.now();

        await oleoduc(
            streamArray(Array.from({length: size}, (_, i) => i)),
            groupData({size}),
            new Writable({
                objectMode: true,
                write(group, _encoding, callback) {
                    groups.push(group);
                    callback();
                },
            }),
        );

        deepStrictEqual(groups.length, 1);
        deepStrictEqual(groups[0].length, size);
        deepStrictEqual(Date.now() - start < 200, true, `took ${Date.now() - start} ms`);
    });

    it("should push new arrays for each group", async () => {
        const groups: number[][] = [];

        await oleoduc(
            streamArray([1, 2, 3, 4, 5]),
            groupData({size: 2}),
            writeData((group: number[]) => {
                groups.push(group);
            }),
        );

        deepStrictEqual(groups, [[1, 2], [3, 4], [5]]);
        deepStrictEqual(groups[0] !== groups[1], true);
    });

    it("should not push an empty group when source is empty", (done) => {
        const results: string[][] = [];
        const source = createStream();
        source.push(null);

        source
            .pipe(groupData({size: 2}))
            .pipe(writeData((group: string[]) => results.push(group)))
            .on("finish", () => {
                deepStrictEqual(results, []);
                done();
            });
    });
});
