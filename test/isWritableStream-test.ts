import {strictEqual} from "assert";
import {PassThrough, Readable, Writable} from "stream";
import {isWritableStream} from "../src/utils/isWriteableStream.ts";

function writableLike(): Record<string, unknown> {
    return {write: () => {}, end: () => {}, writable: true};
}

describe("isWritableStream", () => {
    it("should accept writable streams", () => {
        strictEqual(isWritableStream(new Writable({write: (chunk, encoding, callback) => callback()})), true);
        strictEqual(isWritableStream(new PassThrough()), true);
        strictEqual(isWritableStream(writableLike()), true);
    });

    it("should reject what is not an object", () => {
        strictEqual(isWritableStream(null), false);
        strictEqual(isWritableStream(undefined), false);
        strictEqual(isWritableStream(Object.assign(() => {}, writableLike())), false);
    });

    it("should reject a readable stream", () => {
        strictEqual(isWritableStream(new Readable({read() {}})), false);
    });

    ["write", "end", "writable"].forEach((property) => {
        it(`should reject an object without ${property}`, () => {
            const stream = writableLike();
            delete stream[property];
            strictEqual(isWritableStream(stream), false);
        });
    });

    it("should reject an object whose writable property is not a boolean", () => {
        strictEqual(isWritableStream({...writableLike(), writable: "yes"}), false);
    });
});
