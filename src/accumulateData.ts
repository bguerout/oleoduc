import {Transform, TransformCallback, TransformOptions} from "stream";

export type AccumulateDataOptions<TAcc> = TransformOptions & {accumulator?: TAcc};
export type AccumulateDataCallback<TInput, TOutput, TAcc> = (
    acc: TAcc,
    data: TInput,
    flush: (data: TOutput) => Promise<void>,
) => Promise<TAcc> | TAcc;

class AccumulateData<TInput, TOutput, TAcc> extends Transform {
    private accumulate: AccumulateDataCallback<TInput, TOutput, TAcc>;
    private acc: TAcc;
    private lastFlushed: unknown;
    private pendingFlushes: Array<() => void>;

    constructor(accumulate: AccumulateDataCallback<TInput, TOutput, TAcc>, acc: TAcc, options: TransformOptions) {
        super(options);
        this.accumulate = accumulate;
        this.acc = acc;
        this.lastFlushed = undefined;
        this.pendingFlushes = [];
    }

    async _transform(chunk: TInput, encoding: BufferEncoding, callback: TransformCallback) {
        try {
            this.lastFlushed = undefined; // Only data flushed by the last chunk can make the remainder redundant
            this.acc = await this.accumulate(this.acc, chunk, (data: TOutput) => this.flushData(data));
            callback();
        } catch (e) {
            callback(e as Error);
        }
    }

    _read(size: number) {
        // Downstream is ready for more data: resume the flushes waiting for it
        this.resumePendingFlushes();
        super._read(size);
    }

    _destroy(error: Error | null, callback: (error?: Error | null) => void) {
        // Nobody will read anymore: do not leave the accumulate callback waiting forever
        this.resumePendingFlushes();
        super._destroy(error, callback);
    }

    _flush(callback: TransformCallback) {
        // Push what remains, unless it is empty or has just been flushed as is by the last chunk
        if (!isEmpty(this.acc) && this.acc !== this.lastFlushed) {
            this.push(this.acc);
        }
        callback();
    }

    private flushData(data: TOutput): Promise<void> {
        this.lastFlushed = data;
        const backpressure = !this.push(data);
        if (!backpressure || this.destroyed) {
            return Promise.resolve();
        }

        return new Promise((resolve) => this.pendingFlushes.push(resolve));
    }

    private resumePendingFlushes() {
        const pending = this.pendingFlushes;
        this.pendingFlushes = [];
        pending.forEach((resolve) => resolve());
    }
}

export function accumulateData<TInput, TOutput, TAcc = TInput>(
    accumulate: AccumulateDataCallback<TInput, TOutput, TAcc>,
    options: AccumulateDataOptions<TAcc> = {},
): NodeJS.ReadWriteStream {
    const {accumulator, ...rest} = options;
    const acc = (accumulator === undefined ? null : accumulator) as TAcc;

    return new AccumulateData(accumulate, acc, {objectMode: true, ...withoutStreamMethods(rest)});
}

const STREAM_METHODS = ["transform", "flush", "read", "write", "writev", "final", "destroy", "construct"];

// Stream methods given as options would replace the ones of AccumulateData
function withoutStreamMethods(options: TransformOptions): TransformOptions {
    const safeOptions: Record<string, unknown> = {};
    for (const key of Object.keys(options)) {
        if (STREAM_METHODS.indexOf(key) === -1) {
            safeOptions[key] = (options as Record<string, unknown>)[key];
        }
    }
    return safeOptions;
}

function isEmpty(value: unknown): boolean {
    return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
}
