import {PassThrough, TransformOptions} from "stream";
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
    // Stryker disable next-line BooleanLiteral: parseArgs always sets objectMode, which replaces this default
    const passThrough = new PassThrough({objectMode: true, ...options});
    // Stryker disable next-line CallExpression: streams are piped one at a time, their listeners never pile up
    passThrough.setMaxListeners(0);

    async function concat() {
        const stream = await cursor.next();
        if (!stream) {
            return passThrough.end();
        }

        stream.on("error", (e: Error) => passThrough.emit("error", e));
        stream.on("end", () => next());
        stream.pipe(passThrough, {end: false});
    }

    function next() {
        // A next function that throws or rejects fails the stream
        concat().catch((e: Error) => passThrough.emit("error", e));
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
