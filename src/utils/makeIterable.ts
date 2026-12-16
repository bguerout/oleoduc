import {Readable} from "stream";

// The iterator of Readable, with a listener of error, the way the caller would have one: an error the loop gets is not
// thrown too. It also tells the cause of a stream that emits its error just after closing, as parallel-transform does:
// the iterator takes the close for a premature one, the error that follows is the cause.
// A stream of the readable-stream package 2.x (parallel-transform) has no iterator of its own.
async function* iterate(stream: Readable) {
    let failure: Error | undefined;
    const remember = (error: Error) => {
        failure = error;
    };
    stream.on("error", remember);
    try {
        yield* Readable.prototype[Symbol.asyncIterator].call(stream);
    } catch (error) {
        throw failure ?? error;
    } finally {
        stream.off("error", remember);
    }
}

export function makeIterable(stream: Readable) {
    const target = stream as Readable & {[Symbol.asyncIterator]?: () => AsyncIterableIterator<unknown>};
    target[Symbol.asyncIterator] = () => iterate(stream);
}
