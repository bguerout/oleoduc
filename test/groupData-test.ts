import {deepStrictEqual} from "assert";
import {Readable} from "stream";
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
        // A group rebuilt for each item costs size² / 2 copies. The time of one big group is compared to the
        // time of small groups on the same items, so that the test does not depend on the speed of the machine
        const count = 30000;
        const timeToGroup = async (size: number) => {
            let index = 0;
            const source = new Readable({
                objectMode: true,
                read() {
                    this.push(index < count ? index++ : null);
                },
            });
            const sizes: number[] = [];
            const start = Date.now();
            await oleoduc(
                source,
                groupData({size}),
                writeData((group: number[]) => {
                    sizes.push(group.length);
                }),
            );
            deepStrictEqual(
                sizes.reduce((acc, length) => acc + length, 0),
                count,
            );
            return Math.max(Date.now() - start, 1);
        };

        await timeToGroup(10); // warm up
        const smallGroups = await timeToGroup(10);
        const oneGroup = await timeToGroup(count);

        deepStrictEqual(
            oneGroup / smallGroups < 5,
            true,
            `${oneGroup} ms for one group, ${smallGroups} ms for groups of 10`,
        );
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
