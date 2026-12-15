import {pipeline} from "stream";
import {AnyStream} from "../types.ts";
import {hasCallerListener, internally} from "./internalListeners.ts";
import {prepareStages} from "./prepareStages.ts";

export type ErrorState = {
    // The holder has emitted the error pipeline destroyed it with
    errored: boolean;
    // ... and a listener of the caller was there to get it
    delivered: boolean;
    // The first thing that has happened in the chain is about the holder (its close, when it has not emitted an error):
    // its consumer has destroyed it
    closedFirst: boolean;
};

// Pipes the streams with stream.pipeline, which destroys them all when one fails. The holder is the stream the caller
// listens to: it tells whether it has got the error (a stream of the readable-stream package 2.x, such as
// transformData, drops the error it is destroyed with and emits close only).
export function pipeChain(
    streams: AnyStream[],
    holder: AnyStream,
    onSettled: (error: NodeJS.ErrnoException | null, state: ErrorState) => void,
) {
    const listenersBefore = new Set(holder.rawListeners("error"));
    // Stryker disable next-line BooleanLiteral,ObjectLiteral: the listeners below set them before they are read
    const state: ErrorState = {errored: false, delivered: false, closedFirst: false};
    // First, to see the listeners registered with once before they are called
    const onError = internally(() => {
        state.errored = true;
        state.delivered = hasCallerListener(holder, "error");
    });
    holder.prependListener("error", onError);

    // Before pipeline, which destroys the other streams as soon as one fails
    let started = false;
    const watching: Array<[AnyStream, string, () => void]> = [];
    for (const stream of streams) {
        for (const event of ["error", "close"]) {
            const listener = internally(() => {
                if (!started) {
                    started = true;
                    // An error of the holder itself sets errored: closedFirst is only read when it has not emitted any
                    state.closedFirst = stream === holder;
                }
            });
            watching.push([stream, event, listener]);
            stream.on(event, listener);
        }
    }

    pipeline(prepareStages(streams), (error: NodeJS.ErrnoException | null) => {
        onSettled(error, state);
        // Nothing of this chain is left to watch: do not pile up listeners on a stream used again, as process.stdout
        holder.off("error", onError);
        watching.forEach(([stream, event, listener]) => stream.off(event, listener));
    });
    // The listeners pipeline has registered on the holder are not the ones of the caller
    for (const listener of holder.rawListeners("error")) {
        if (!listenersBefore.has(listener)) {
            internally(listener);
        }
    }
}
