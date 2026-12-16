import {Readable, TransformOptions} from "stream";
import {parseArgs} from "./utils/parseArgs.ts";
import {wrapStreams} from "./utils/wrapStreams.ts";
import {isReadableStream} from "./utils/isReadableStream.ts";
import {makeIterable} from "./utils/makeIterable.ts";
import {isWritableStream} from "./utils/isWriteableStream.ts";
import {pipeReadableFirst} from "./utils/pipeReadableFirst.ts";
import {AnyStream, PipeableStreams} from "./types.ts";

export type PipeStreamsOptions = TransformOptions;

// eslint-disable-next-line @typescript-eslint/no-unused-vars
type PipeStreamsReturn<TLast extends AnyStream> = TLast extends Readable
    ? NodeJS.ReadWriteStream & Readable
    : TLast extends NodeJS.ReadableStream
      ? NodeJS.ReadWriteStream
      : NodeJS.WritableStream;

export function pipeStreams<TLast extends NodeJS.ReadWriteStream | NodeJS.WritableStream = NodeJS.ReadWriteStream>(
    ...args: PipeableStreams<NodeJS.ReadableStream | NodeJS.ReadWriteStream, TLast, PipeStreamsOptions>
): PipeStreamsReturn<TLast> {
    const {params: streams, options} = parseArgs<AnyStream, PipeStreamsOptions>(args);

    if (streams.length > 1 && !isWritableStream(streams[0])) {
        const last = pipeReadableFirst(streams);
        if (isReadableStream(last)) {
            makeIterable(last);
        }
        return last as PipeStreamsReturn<TLast>;
    }

    const wrapper = wrapStreams(streams, options);
    // The wrapper of a chain is a core stream, with its own iterator: the only stream of a chain is returned as it is
    if (streams.length === 1 && isReadableStream(wrapper)) {
        makeIterable(wrapper);
    }
    return wrapper as PipeStreamsReturn<TLast>;
}
