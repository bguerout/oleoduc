"use strict";

const assert = require("assert");
const {Readable} = require("stream");

// The public API: a new export must be added here, a removed one is a breaking change.
const EXPECTED_EXPORTS = [
    "accumulateData",
    "compose",
    "concatStreams",
    "filterData",
    "flattenArray",
    "groupData",
    "mergeStreams",
    "oleoduc",
    "pipeStreams",
    "readLineByLine",
    "transformData",
    "transformIntoCSV",
    "transformIntoJSON",
    "transformStream",
    "writeData",
    "writeToStdout",
];

module.exports = async function check(api, format) {
    assert.deepStrictEqual(Object.keys(api).sort(), EXPECTED_EXPORTS, `${format}: unexpected exports`);
    assert.strictEqual(api.compose, api.pipeStreams, `${format}: compose must stay an alias of pipeStreams`);

    const written = [];
    await api.oleoduc(
        Readable.from([1, 2, 3, 4]),
        api.filterData((n) => n % 2 === 0),
        api.transformData((n) => n * 10),
        api.writeData((n) => {
            written.push(n);
        }),
    );
    assert.deepStrictEqual(written, [20, 40], `${format}: oleoduc pipeline`);

    const iterated = [];
    for await (const s of api.pipeStreams(
        Readable.from(["a", "b"]),
        api.transformData((s) => s.toUpperCase()),
    )) {
        iterated.push(s);
    }
    assert.deepStrictEqual(iterated, ["A", "B"], `${format}: pipeStreams iteration`);

    console.log(`${format}: ok`);
};
