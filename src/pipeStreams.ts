import {Readable, TransformOptions} from "stream";
import {parseArgs} from "./utils/parseArgs.ts";
import {wrapStreams} from "./utils/wrapStreams.ts";
import {isReadableStream} from "./utils/isReadableStream.ts";
import {decorateWithAsyncIterator} from "./utils/decorateWithAsyncIterator.ts";
import {pipeStreamsTogether} from "./utils/pipeStreamsTogether.ts";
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

    const first = streams[0];
    if (streams.length > 1 && isReadableStream(first) && !isWritableStream(first)) {
        const last = pipeReadableFirst(streams);
        if (isReadableStream(last)) {
            decorateWithAsyncIterator(last);
        }
        return last as PipeStreamsReturn<TLast>;
    }

    const {last, wrapper} = wrapStreams(streams, options);

    if (isReadableStream(last)) {
        decorateWithAsyncIterator(wrapper as Readable);
    }

    pipeStreamsTogether(streams, wrapper);

    return wrapper as PipeStreamsReturn<TLast>;
}
