// The listeners oleoduc registers on the streams it is given, told apart from the listeners of the caller
const internal = new WeakSet<object>();

type RawListener = ((...args: unknown[]) => unknown) & {listener?: RawListener};

export function internally<TListener extends object>(listener: TListener): TListener {
    internal.add(listener);
    return listener;
}

function externalListeners(stream: NodeJS.EventEmitter, event: string) {
    // A listener registered with once is wrapped: the wrapper holds the listener given
    return (stream.rawListeners(event) as RawListener[]).filter((raw) => !internal.has(raw.listener || raw));
}

// The listener named onerror is the one pipe registers on its destination to unpipe it: nobody handles the error there
export function hasCallerListener(stream: NodeJS.EventEmitter, event: string) {
    return externalListeners(stream, event).some((raw) => (raw.listener || raw).name !== "onerror");
}

// Calls the listeners of the caller only: the listeners of oleoduc would take the event for one of the stream itself
export function callExternalListeners(stream: NodeJS.EventEmitter, event: string, ...args: unknown[]) {
    for (const raw of externalListeners(stream, event)) {
        raw.apply(stream, args);
    }
}
