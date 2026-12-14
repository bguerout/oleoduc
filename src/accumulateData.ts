import {Transform, TransformCallback, TransformOptions} from "stream";

export type AccumulateDataFinalize<TAcc, TOutput> = (acc: TAcc) => Promise<TOutput | undefined> | TOutput | undefined;
export type AccumulateDataOptions<TAcc, TOutput = unknown> = TransformOptions & {
    accumulator?: TAcc;
    finalize?: AccumulateDataFinalize<TAcc, TOutput>;
};
export type AccumulateDataCallback<TInput, TOutput, TAcc> = (
    acc: TAcc,
    data: TInput,
    flush: (data: TOutput) => Promise<void>,
) => Promise<TAcc> | TAcc;

class AccumulateData<TInput, TOutput, TAcc> extends Transform {
    private accumulate: AccumulateDataCallback<TInput, TOutput, TAcc>;
    private finalize: AccumulateDataFinalize<TAcc, TOutput> | undefined;
    private acc: TAcc;
    private flushed: boolean;
    private pendingFlushes: Array<() => void>;

    constructor(
        accumulate: AccumulateDataCallback<TInput, TOutput, TAcc>,
        acc: TAcc,
        finalize: AccumulateDataFinalize<TAcc, TOutput> | undefined,
        options: TransformOptions,
    ) {
        super(options);
        this.accumulate = accumulate;
        this.finalize = finalize;
        this.acc = acc;
        this.flushed = false;
        this.pendingFlushes = [];
    }

    async _transform(chunk: TInput, encoding: BufferEncoding, callback: TransformCallback) {
        try {
            this.flushed = false;
            this.acc = await this.accumulate(this.acc, chunk, (data: TOutput) => {
                this.flushed = true;
                return this.flushData(data);
            });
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

    async _flush(callback: TransformCallback) {
        try {
            if (this.finalize) {
                // The caller decides what remains to be pushed
                const remainder = await this.finalize(this.acc);
                if (remainder !== undefined) {
                    this.push(remainder);
                }
            } else if (!this.flushed) {
                this.push(this.acc);
            }
            callback();
        } catch (e) {
            callback(e as Error);
        }
    }

    private flushData(data: TOutput): Promise<void> {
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
    options: AccumulateDataOptions<TAcc, TOutput> = {},
): NodeJS.ReadWriteStream {
    const {accumulator, finalize, ...rest} = options;
    const acc = (accumulator === undefined ? null : accumulator) as TAcc;

    return new AccumulateData(accumulate, acc, finalize, {objectMode: true, ...withoutStreamMethods(rest)});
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
