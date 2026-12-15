import {Readable, Writable} from "stream";

type FinishState = {_writableState?: {finished: boolean}; writableFinished?: boolean};

// A Writable keeps its state in _writableState, an http response has only writableFinished
export function hasFinished(stream: Readable | Writable) {
    const state = stream as unknown as FinishState;
    return state._writableState ? state._writableState.finished : state.writableFinished === true;
}

// Calls back once the output has finished, or once it has been closed: it will never finish then
export function finishAfter(output: Readable | Writable, outputClosed: boolean, callback: () => void) {
    let called = false;
    const done = () => {
        if (!called) {
            called = true;
            callback();
        }
    };
    if (outputClosed || hasFinished(output)) {
        done();
    } else {
        output.once("finish", done);
        output.once("close", done);
    }
}
