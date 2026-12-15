import {deepStrictEqual, strictEqual} from "assert";
import {createStream, streamArray} from "./testUtils.ts";
import {oleoduc, transformIntoJSON, writeData} from "../src/index.ts";

describe("transformIntoJSON", () => {
    it("can stream a json array", (done) => {
        const sourceStream = createStream();
        sourceStream.push({name: "andré"});
        sourceStream.push({name: "robert"});
        sourceStream.push(null);

        let json = "";
        sourceStream
            .pipe(transformIntoJSON())
            .on("data", (d) => {
                return (json += d);
            })
            .on("end", () => {
                deepStrictEqual(JSON.parse(json), [{name: "andré"}, {name: "robert"}]);
                done();
            });
    });

    it("can stream an empty json array", (done) => {
        const sourceStream = createStream();
        sourceStream.push(null);

        let json = "";
        sourceStream
            .pipe(transformIntoJSON())
            .on("data", (d) => {
                return (json += d);
            })
            .on("end", () => {
                deepStrictEqual(JSON.parse(json), []);
                done();
            });
    });

    it("can wrap and stream a json array", (done) => {
        const sourceStream = createStream();
        sourceStream.push({name: "andré"});
        sourceStream.push(null);

        let json = "";
        sourceStream
            .pipe(transformIntoJSON({arrayPropertyName: "results"}))
            .on("data", (d) => {
                return (json += d);
            })
            .on("end", () => {
                deepStrictEqual(JSON.parse(json), {results: [{name: "andré"}]});
                done();
            });
    });

    it("can wrap and stream an empty json array", (done) => {
        const sourceStream = createStream();
        sourceStream.push(null);

        let json = "";
        sourceStream
            .pipe(transformIntoJSON({arrayPropertyName: "results"}))
            .on("data", (d) => {
                return (json += d);
            })
            .on("end", () => {
                deepStrictEqual(JSON.parse(json), {results: []});
                done();
            });
    });

    it("can wrap and stream a json array into a object", (done) => {
        const sourceStream = createStream();
        sourceStream.push({name: "andré"});
        sourceStream.push(null);

        let json = "";
        sourceStream
            .pipe(transformIntoJSON({arrayWrapper: {preexisting: true}, arrayPropertyName: "results"}))
            .on("data", (d) => {
                return (json += d);
            })
            .on("end", () => {
                deepStrictEqual(JSON.parse(json), {preexisting: true, results: [{name: "andré"}]});
                done();
            });
    });

    it("can wrap and stream an empty json array into a object", (done) => {
        const sourceStream = createStream();
        sourceStream.push(null);

        let json = "";
        sourceStream
            .pipe(transformIntoJSON({arrayWrapper: {preexisting: true}, arrayPropertyName: "results"}))
            .on("data", (d) => {
                return (json += d);
            })
            .on("end", () => {
                deepStrictEqual(JSON.parse(json), {preexisting: true, results: []});
                done();
            });
    });

    async function toJSON(items: unknown[], options: Parameters<typeof transformIntoJSON>[0]) {
        let json = "";
        await oleoduc(
            streamArray(items),
            transformIntoJSON(options),
            writeData((chunk: Buffer) => {
                json += chunk.toString();
            }),
        );
        return JSON.parse(json);
    }

    it("should name the array items by default when wrapping it", async () => {
        deepStrictEqual(await toJSON([{a: 1}], {arrayWrapper: {total: 1}}), {total: 1, items: [{a: 1}]});
        deepStrictEqual(await toJSON([], {arrayWrapper: {total: 0}}), {total: 0, items: []});
    });

    it("should push bytes, not objects", async () => {
        const chunks: unknown[] = [];
        await oleoduc(
            streamArray([{a: 1}]),
            transformIntoJSON(),
            writeData((chunk: unknown) => {
                chunks.push(chunk);
            }),
        );

        strictEqual(chunks.length > 0 && chunks.every((chunk) => Buffer.isBuffer(chunk)), true);
    });

    it("should produce valid JSON when the arrayWrapper is empty", async () => {
        deepStrictEqual(await toJSON([{a: 1}], {arrayWrapper: {}}), {items: [{a: 1}]});
        deepStrictEqual(await toJSON([{a: 1}], {arrayWrapper: {}, arrayPropertyName: "results"}), {results: [{a: 1}]});
        deepStrictEqual(await toJSON([], {arrayWrapper: {}}), {items: []});
    });

    it("should not modify the arrayWrapper given in the options", async () => {
        const options = {arrayWrapper: {total: 1}};

        deepStrictEqual(await toJSON([], options), {total: 1, items: []});
        deepStrictEqual(options.arrayWrapper, {total: 1});

        let json = "";
        await oleoduc(
            streamArray([{a: 1}]),
            transformIntoJSON(options),
            writeData((chunk: Buffer) => {
                json += chunk.toString();
            }),
        );
        deepStrictEqual(json, '{"total":1,"items":[{"a":1}]}');
    });

    it("should serialize the arrayWrapper the same way whether the stream is empty or not", async () => {
        class Wrapper {
            total = 1;
            internal = "hidden";
            toJSON() {
                return {total: this.total};
            }
        }

        deepStrictEqual(await toJSON([], {arrayWrapper: new Wrapper() as unknown as Record<string, unknown>}), {
            total: 1,
            items: [],
        });
        deepStrictEqual(await toJSON([{a: 1}], {arrayWrapper: new Wrapper() as unknown as Record<string, unknown>}), {
            total: 1,
            items: [{a: 1}],
        });
    });
});
