import {accumulateData, AccumulateDataOptions} from "./accumulateData.ts";

export type GroupDataOptions<TInput> = {size?: number} & AccumulateDataOptions<Array<TInput>>;

export function groupData<TInput>(options: GroupDataOptions<TInput> = {}): NodeJS.ReadWriteStream {
    return accumulateData<TInput, Array<TInput>, Array<TInput>>(
        (acc, data, flush) => {
            // The group is mutated in place: copying it for each item costs size² / 2 copies
            acc.push(data);
            if (acc.length === (options.size || 1)) {
                flush(acc);
                return [];
            }
            return acc;
        },
        {
            ...options,
            accumulator: [],
            // Push the last incomplete group, never an empty one
            finalize: (acc) => (acc.length > 0 ? acc : undefined),
        },
    );
}
