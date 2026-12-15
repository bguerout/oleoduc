import {strictEqual} from "assert";
import {PassThrough, Readable, Writable} from "stream";
import {isReadableStream} from "../src/utils/isReadableStream.ts";

function readableLike(): Record<string, unknown> {
    return {read: () => {}, readable: true, pipe: () => {}, on: () => {}};
}

describe("isReadableStream", () => {
    it("should accept readable streams", () => {
        strictEqual(isReadableStream(new Readable({read() {}})), true);
        strictEqual(isReadableStream(new PassThrough()), true);
        strictEqual(isReadableStream(readableLike()), true);
    });

    it("should reject what is not an object", () => {
        strictEqual(isReadableStream(null), false);
        strictEqual(isReadableStream(undefined), false);
        strictEqual(isReadableStream(Object.assign(() => {}, readableLike())), false);
    });

    it("should reject a writable stream", () => {
        strictEqual(isReadableStream(new Writable({write: (chunk, encoding, callback) => callback()})), false);
    });

    ["read", "readable", "pipe", "on"].forEach((property) => {
        it(`should reject an object without ${property}`, () => {
            const stream = readableLike();
            delete stream[property];
            strictEqual(isReadableStream(stream), false);
        });
    });

    it("should reject an object whose readable property is not a boolean", () => {
        strictEqual(isReadableStream({...readableLike(), readable: "yes"}), false);
    });
});
