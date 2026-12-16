import {AnyStream} from "../types.ts";
import {adaptLegacy, isLegacy} from "./adaptLegacy.ts";
import {shieldLast} from "./shieldLast.ts";

// What stream.pipeline is given instead of the streams of a chain it would not treat right
export function prepareStages<TStage>(stages: TStage[]): TStage[] {
    const lastIndex = stages.length - 1;

    return stages.map((stage, i) => {
        // An async generator
        if (typeof stage === "function") {
            return stage;
        }

        const prepared = i === lastIndex ? shieldLast(stage) : stage;
        return isLegacy(prepared as AnyStream)
            ? (adaptLegacy(prepared as AnyStream, {readable: i < lastIndex, writable: i > 0}) as unknown as TStage)
            : (prepared as TStage);
    });
}
