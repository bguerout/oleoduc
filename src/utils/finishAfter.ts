import {Readable, Writable} from "stream";

type WritableState = {_writableState?: {finished: boolean}};

// Calls back once the output has finished, or once it has been closed: it will never finish then
export function finishAfter(output: Readable | Writable, outputClosed: boolean, callback: () => void) {
    let called = false;
    const done = () => {
        if (!called) {
            called = true;
            callback();
        }
    };
    const outputState = (output as unknown as WritableState)._writableState;
    if (outputClosed || (outputState && outputState.finished)) {
        done();
    } else {
        output.once("finish", done);
        output.once("close", done);
    }
}
