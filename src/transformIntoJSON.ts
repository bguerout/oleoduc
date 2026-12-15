import {Transform, TransformOptions} from "stream";

export type TransformIntoJSONOptions = TransformOptions & {
    arrayPropertyName?: string;
    arrayWrapper?: Record<string, unknown>;
};
const DEFAULT_ARRAY_PROPERTY_NAME = "items";

export function transformIntoJSON<TInput>(options: TransformIntoJSONOptions = {}): Transform {
    const shouldWrap = options.arrayWrapper || options.arrayPropertyName;
    let chunksSent = 0;

    function openArray() {
        if (!shouldWrap) {
            return "[";
        }
        // The wrapper as JSON.stringify gives it, without its closing brace, never modified
        const wrapper = JSON.stringify(options.arrayWrapper || {});
        const value = wrapper.substring(0, wrapper.length - 1);
        const comma = value === "{" ? "" : ",";
        return `${value}${comma}"${options.arrayPropertyName || DEFAULT_ARRAY_PROPERTY_NAME}":[`;
    }

    return new Transform({
        readableObjectMode: false,
        writableObjectMode: true,
        transform: function (chunk: TInput, encoding, callback) {
            if (chunksSent === 0) {
                this.push(openArray());
            }

            if (chunksSent++ > 0) {
                this.push(",");
            }

            this.push(JSON.stringify(chunk));
            callback();
        },
        flush: function (callback) {
            if (chunksSent === 0) {
                //nothing sent
                this.push(openArray());
            }

            //Close json properly
            this.push("]");
            if (shouldWrap) {
                this.push("}");
            }
            return callback();
        },
    });
}
