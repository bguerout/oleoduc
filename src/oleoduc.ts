import {TransformOptions} from "stream";
import {parseArgs} from "./utils/parseArgs.ts";
import {AnyStream, PipeableStreams} from "./types.ts";
import {wrapStreams} from "./utils/wrapStreams.ts";
import {pipeStreamsTogether} from "./utils/pipeStreamsTogether.ts";

export type OleoducOptions = TransformOptions;

export function oleoduc(
    ...args: PipeableStreams<NodeJS.ReadableStream, NodeJS.WritableStream, OleoducOptions>
): Promise<void> {
    const {params: streams, options} = parseArgs<AnyStream, OleoducOptions>(args);

    // Stryker disable next-line ConditionalExpression,BlockStatement: wrapStreams throws the same error
    if (streams.length === 0) {
        throw new Error("You must provide at least one stream");
    }

    const {wrapper, last} = wrapStreams(streams, options);
    pipeStreamsTogether(streams, wrapper);

    return new Promise((resolve, reject) => {
        wrapper.on("error", (e) => reject(e));
        // A stream created with emitClose: false, or one of the readable-stream package 2.x (parallel-transform),
        // never closes once it has finished
        last.on("finish", resolve);
        last.on("close", resolve);
    });
}
