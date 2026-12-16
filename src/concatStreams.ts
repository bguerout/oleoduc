import {PassThrough, Readable, TransformOptions} from "stream";
import {parseArgs} from "./utils/parseArgs.ts";

type NextStreamCallback = () => Promise<NodeJS.ReadableStream | null> | NodeJS.ReadableStream | null;

class StreamArrayCursor<TStream extends NodeJS.ReadableStream> {
    private array: Array<TStream>;
    private cpt: number;

    constructor(array: Array<TStream>) {
        this.array = array;
        this.cpt = 0;
    }

    next() {
        return this.array[this.cpt++];
    }

    // The streams not asked for yet
    rest() {
        return this.array.slice(this.cpt);
    }
}

export function concatStreams(
    ...args:
        | [...streams: NodeJS.ReadableStream[]]
        | [...streams: NodeJS.ReadableStream[], options: TransformOptions]
        | [next: NextStreamCallback]
        | [next: NextStreamCallback, options: TransformOptions]
): NodeJS.ReadWriteStream {
    const {params, options} = parseArgs<NodeJS.ReadableStream | NextStreamCallback, TransformOptions>(args);
    const cursor = asCursor(params);
    let current: NodeJS.ReadableStream | null = null;
    const passThrough = new PassThrough({
        // Stryker disable next-line BooleanLiteral: parseArgs always sets objectMode, which replaces this default
        objectMode: true,
        ...options,
        destroy(error, callback) {
            // The streams it concatenates are of no use anymore, those not consumed yet included
            const waiting = cursor instanceof StreamArrayCursor ? cursor.rest() : [];
            [current, ...waiting].forEach((stream) => (stream as Readable | null)?.destroy());
            callback(error);
        },
    });
    // Stryker disable next-line CallExpression: streams are piped one at a time, their listeners never pile up
    passThrough.setMaxListeners(0);

    async function concat() {
        const stream = await cursor.next();
        // A next function that resolves once the stream is destroyed
        if (passThrough.destroyed) {
            // Stryker disable next-line OptionalChaining: the TypeError is given to destroy() of a stream already destroyed
            return (stream as Readable | null)?.destroy();
        }
        if (!stream) {
            return passThrough.end();
        }

        current = stream;
        // Destroyed with the error, as a stream does: pipeline would emit it a second time otherwise
        stream.on("error", (e: Error) => passThrough.destroy(e));
        stream.on("end", () => next());
        stream.pipe(passThrough, {end: false});
    }

    function next() {
        // A next function that throws or rejects fails the stream
        concat().catch((e: Error) => passThrough.destroy(e));
    }

    next();

    return passThrough;
}

function isFunction(streams: (NodeJS.ReadableStream | NextStreamCallback)[]) {
    // Stryker disable next-line ConditionalExpression: a function followed by streams is outside the typed API
    return streams.length === 1 && typeof streams[0] === "function";
}

function asCursor(value: (NodeJS.ReadableStream | NextStreamCallback)[]) {
    if (isFunction(value)) {
        const callbacks = value as NextStreamCallback[];
        return {next: callbacks[0]};
    }
    return new StreamArrayCursor(value as NodeJS.ReadableStream[]);
}
