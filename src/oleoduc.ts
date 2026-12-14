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
        // Stryker disable all: recent Node versions emit both events, Node 12 and previous only finish
        last.on("finish", resolve); // Needed by nodejs 12 and previous
        last.on("close", resolve);
        // Stryker restore all
    });
}
