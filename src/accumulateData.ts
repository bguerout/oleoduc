import {Transform, TransformOptions} from "stream";

export type AccumulateDataOptions<TAcc> = TransformOptions & {accumulator?: TAcc};
export type AccumulateDataCallback<TInput, TOutput, TAcc> = (
    acc: TAcc,
    data: TInput,
    flush: (data: TOutput) => void,
) => Promise<TAcc> | TAcc;

export function accumulateData<TInput, TOutput, TAcc = TInput>(
    accumulate: AccumulateDataCallback<TInput, TOutput, TAcc>,
    options: AccumulateDataOptions<TAcc> = {},
): NodeJS.ReadWriteStream {
    const {accumulator, ...rest} = options;
    let acc = (accumulator === undefined ? null : accumulator) as TAcc;
    let lastFlushed: unknown = undefined;

    return new Transform({
        objectMode: true,
        ...rest,
        transform: async function (chunk, encoding, callback) {
            try {
                acc = await accumulate(acc, chunk, (data: TOutput) => {
                    lastFlushed = data;
                    this.push(data);
                });

                callback();
            } catch (e) {
                callback(e as Error);
            }
        },
        flush(callback) {
            // Push what remains, unless it is empty or has already been flushed as is
            if (!isEmpty(acc) && acc !== lastFlushed) {
                this.push(acc);
            }
            callback();
        },
    });
}

function isEmpty(value: unknown): boolean {
    return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
}
