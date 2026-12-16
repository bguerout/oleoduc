import {ServerResponse} from "http";
import {Writable, finished} from "stream";

// A response of the http module of Node, or of a framework built on it
function isResponse(stream: unknown): stream is ServerResponse {
    const candidate = stream as Partial<ServerResponse>;
    return typeof candidate.writeHead === "function" && typeof candidate.headersSent === "boolean";
}

function forwardTo(target: NodeJS.WritableStream): Writable["_write"] {
    return (chunk, _encoding, callback) => {
        try {
            target.write(chunk, callback);
        } catch (e) {
            // A chunk the target refuses (a number...)
            callback(e as Error);
        }
    };
}

// pipeline ends and destroys the last stream of a chain: process.stdout and process.stderr would not be usable anymore
function shieldStdio(stdio: NodeJS.WriteStream): Writable {
    return new Writable({objectMode: true, write: forwardTo(stdio)});
}

// pipeline destroys every stream of a failing chain: a response destroyed that way leaves the caller unable to answer
// a 500. It is destroyed only once it has started to answer, the only way to tell the client that its body is incomplete.
function shieldResponse(response: ServerResponse): Writable {
    const shield = new Writable({
        // Stryker disable next-line BooleanLiteral: the chunks given to the response would be converted to buffers, which it accepts as well as strings
        objectMode: true,
        write: forwardTo(response),
        final: (callback) => response.end(callback),
        destroy(err, callback) {
            if (err && response.headersSent && !response.destroyed) {
                response.destroy();
            }
            callback(err);
        },
    });
    // The client has left: the response closes before its end
    finished(response, (err) => err && shield.destroy(err));
    return shield;
}

// The chain is given a writable that stands for the last stream when pipeline would not treat it right
export function shieldLast<T>(last: T): T | Writable {
    if (last === (process.stdout as unknown)) {
        return shieldStdio(process.stdout);
    }
    if (last === (process.stderr as unknown)) {
        return shieldStdio(process.stderr);
    }
    return isResponse(last) ? shieldResponse(last) : last;
}
