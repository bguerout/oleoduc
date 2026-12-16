import {deepStrictEqual, notStrictEqual, strictEqual} from "assert";
import {PassThrough, Readable, Stream} from "stream";
import {prepareStages} from "../src/utils/prepareStages.ts";

describe("prepareStages", () => {
    it("should give the streams of the core as they are, except the last one when it needs a shield", () => {
        const first = new PassThrough();
        const middle = new PassThrough();
        const last = new PassThrough();

        const stages = prepareStages([first, middle, last]);

        deepStrictEqual(
            stages.map((stage, i) => stage === [first, middle, last][i]),
            [true, true, true],
        );
    });

    it("should give a readable stream as it is", () => {
        const first = new Readable({read() {}});

        strictEqual(prepareStages([first, new PassThrough()])[0], first);
    });

    it("should give the functions as they are", () => {
        const stage = async function* () {};

        strictEqual(prepareStages([new PassThrough(), stage, new PassThrough()])[1], stage);
    });

    it("should shield process.stdout only when it is the last stage", () => {
        const [first, last] = prepareStages([process.stdout, process.stdout]);

        strictEqual(first, process.stdout);
        notStrictEqual(last, process.stdout);
    });

    it("should adapt the streams of the old API, whatever their place", () => {
        const stages = prepareStages([new Stream(), new Stream(), new Stream()]);

        deepStrictEqual(
            stages.map((stage) => stage instanceof PassThrough || stage instanceof Stream),
            [true, true, true],
        );
        stages.forEach((stage) =>
            notStrictEqual((stage as unknown as {_readableState?: unknown})._readableState, undefined),
        );
    });
});
