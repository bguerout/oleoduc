export type AnyStream = NodeJS.ReadableStream | NodeJS.WritableStream | NodeJS.ReadWriteStream;

export type PipeableStreams<
    TFirstStream extends AnyStream,
    TLastStream,
    TOptions extends object,
    TMiddleStream = NodeJS.ReadWriteStream,
> =
    | [first: TFirstStream]
    | [first: TFirstStream, last: TLastStream]
    | [first: TFirstStream, ...streams: TMiddleStream[], last: TLastStream]
    | [first: TFirstStream, ...streams: TMiddleStream[], last: TLastStream, options: TOptions];
