import {Readable, addAbortSignal} from "stream";
import {finished, pipeline} from "stream/promises";
import {parseArgs} from "./utils/parseArgs.ts";
import {AnyStream, PipeableStreams} from "./types.ts";
import {shieldLast} from "./utils/shieldLast.ts";

export type OleoducOptions = {signal?: AbortSignal};

// A function given a stage receives the data of the previous one and returns the data for the next one
export type OleoducStage = {
    bivarianceHack(source: AsyncIterable<unknown>): AsyncIterable<unknown> | Promise<unknown>;
}["bivarianceHack"];

type OleoducStreams = PipeableStreams<
    NodeJS.ReadableStream,
    NodeJS.WritableStream | OleoducStage,
    OleoducOptions,
    NodeJS.ReadWriteStream | OleoducStage
>;

export function oleoduc(
    ...args: OleoducStreams | [first: NodeJS.ReadableStream, options: OleoducOptions]
): Promise<void> {
    const {params: stages, options} = parseArgs<AnyStream | OleoducStage, OleoducOptions>(args);
    // pipeline would read the other options of parseArgs (end...): only the signal is given
    const {signal} = options;

    // Stryker disable next-line ConditionalExpression,BlockStatement: pipeline throws its own error
    if (stages.length === 0) {
        throw new Error("You must provide at least one stream");
    }

    if (stages.length === 1) {
        const stream = stages[0] as NodeJS.ReadableStream;
        return finished(signal ? addAbortSignal(signal, stream as Readable) : stream);
    }

    stages[stages.length - 1] = shieldLast(stages[stages.length - 1]);

    // The typings of pipeline know nothing of the functions it accepts as stages
    return pipeline(stages as unknown as AnyStream[], {signal});
}
