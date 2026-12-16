import {Readable, addAbortSignal} from "stream";
import {finished, pipeline} from "stream/promises";
import {parseArgs} from "./utils/parseArgs.ts";
import {AnyStream, PipeableStreams} from "./types.ts";
import {prepareStages} from "./utils/prepareStages.ts";
import {isWritableStream} from "./utils/isWriteableStream.ts";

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
        // A stream that is writable is done once it has finished: its output may not be read
        const readable = !isWritableStream(stream);
        return finished(signal ? addAbortSignal(signal, stream as Readable) : stream, {readable});
    }

    // The typings of pipeline know nothing of the functions it accepts as stages
    return pipeline(prepareStages(stages) as unknown as AnyStream[], {signal});
}
