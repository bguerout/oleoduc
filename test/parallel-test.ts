import {deepStrictEqual, fail, strictEqual} from "assert";
import {createStream, delay} from "./testUtils.ts";
import {filterData, transformData, writeData} from "../src/index.ts";

// Counts the tasks running at the same time: parallelism is checked without measuring any duration,
// which a slow runner or a GC pause would make fail
function trackConcurrency() {
    let running = 0;
    let max = 0;
    return {
        run<T>(task: () => T, ms: number) {
            running++;
            max = Math.max(max, running);
            return delay(() => {
                running--;
                return task();
            }, ms);
        },
        max: () => max,
    };
}

function createNumbers() {
    const source = createStream();
    [1, 2, 3, 4, 5, 6].forEach((number) => source.push(number));
    source.push(null);
    return source;
}

describe("parallel", () => {
    it("can run parallel task with order preserved", (done) => {
        const chunks: string[] = [];
        const source = createStream();
        source.push("andré");
        source.push("bruno");
        source.push("robert");
        source.push(null);

        source
            .pipe(
                transformData(
                    async (data: string) => {
                        return new Promise<string>((resolve) => {
                            resolve(data.substring(0, 1));
                        });
                    },
                    {parallel: 2},
                ),
            )
            .pipe(
                writeData(
                    (data: string) => {
                        return delay(() => chunks.push(data), 10);
                    },
                    {parallel: 5},
                ),
            )
            .on("finish", () => {
                deepStrictEqual(chunks, ["a", "b", "r"]);
                done();
            });
    });

    it("can transformData (parallel)", (done) => {
        const tasks = trackConcurrency();
        const acc: number[] = [];

        createNumbers()
            .pipe(transformData((number: number) => tasks.run(() => number, 10), {parallel: 2}))
            .pipe(writeData((number: number) => acc.push(number)))
            .on("error", () => {
                fail();
                done();
            })
            .on("finish", () => {
                deepStrictEqual(acc, [1, 2, 3, 4, 5, 6]);
                // Two tasks at once, never more
                strictEqual(tasks.max(), 2);
                done();
            });
    });

    it("can filterData (parallel)", (done) => {
        const tasks = trackConcurrency();
        const acc: number[] = [];

        createNumbers()
            .pipe(filterData((number: number) => tasks.run(() => number < 5, 10), {parallel: 2}))
            .pipe(writeData((number: number) => acc.push(number)))
            .on("error", () => {
                fail();
                done();
            })
            .on("finish", () => {
                deepStrictEqual(acc, [1, 2, 3, 4]);
                // Two tasks at once, never more
                strictEqual(tasks.max(), 2);
                done();
            });
    });

    it("can writeData (parallel)", (done) => {
        const tasks = trackConcurrency();
        const acc: number[] = [];

        createNumbers()
            .pipe(writeData((number: number) => tasks.run(() => acc.push(number), 10), {parallel: 2}))
            .on("finish", () => {
                deepStrictEqual(acc, [1, 2, 3, 4, 5, 6]);
                // Two tasks at once, never more
                strictEqual(tasks.max(), 2);
                done();
            });
    });
});
