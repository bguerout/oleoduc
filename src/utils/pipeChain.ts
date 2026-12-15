import {pipeline} from "stream";
import {AnyStream} from "../types.ts";
import {hasCallerListener, internally} from "./internalListeners.ts";
import {prepareStages} from "./prepareStages.ts";

export type ErrorState = {
    // The holder has emitted the error pipeline destroyed it with
    errored: boolean;
    // ... and a listener of the caller was there to get it
    delivered: boolean;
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
    // Stryker disable next-line BooleanLiteral,ObjectLiteral: the listener below sets both before they are read
    const state: ErrorState = {errored: false, delivered: false};
    // First, to see the listeners registered with once before they are called
    holder.prependListener(
        "error",
        internally(() => {
            state.errored = true;
            state.delivered = hasCallerListener(holder, "error");
        }),
    );

    pipeline(prepareStages(streams), (error: NodeJS.ErrnoException | null) => onSettled(error, state));
    // The listeners pipeline has registered on the holder are not the ones of the caller
    for (const listener of holder.rawListeners("error")) {
        if (!listenersBefore.has(listener)) {
            internally(listener);
        }
    }
}
