import {Readable} from "stream";

/**
 * Adapted from
 *  - https://iximiuz.com/en/posts/nodejs-readable-streams-distilled/
 *  - https://www.derpturkey.com/nodejs-async-generators-for-streaming/
 * @param stream
 * @returns {AsyncGenerator<*, void, *>}
 */
export async function* toAsyncIterator(stream: NodeJS.ReadableStream) {
    if (typeof stream.read !== "function") {
        //FIXME seems not used
        stream = new Readable().wrap(stream);
    }

    if (hasEnded(stream)) {
        // Listening to a stream that never emits "end" again would leak its listeners
        return;
    }

    let ended = false;
    const onEnded = new Promise<void>((res, rej) => {
        stream.once("error", rej);
        stream.once("end", () => {
            ended = true;
            res();
        });
    });

    try {
        while (!ended) {
            // Without size, a binary stream returns all its buffered data and an object stream a single object
            const chunk = stream.read();
            if (chunk !== null) {
                yield chunk;
                continue;
            }

            const onReadable = new Promise((res) => stream.once("readable", res));
            await Promise.race([onEnded, onReadable]);
        }
    } finally {
        // Left before its end (break, return, an error), as the native iterator of a stream does
        const destroy = (stream as Readable).destroy;
        if (!ended && typeof destroy === "function") {
            destroy.call(stream);
        }
    }
}

type EndState = {readableEnded?: boolean; _readableState?: {endEmitted?: boolean}};

// A stream that has already ended never emits "end" again
function hasEnded(stream: NodeJS.ReadableStream) {
    const state = stream as unknown as EndState;
    // readableEnded is missing on a stream of the readable-stream package 2.x, as the ones of parallel-transform
    return Boolean(state.readableEnded || (state._readableState && state._readableState.endEmitted));
}
