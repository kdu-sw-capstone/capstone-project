import { ApiError, request, webAuthGeneration } from "./api";

type Installation = {executor_id:string};
type InstallationRead = {
  owner?:string;
  authGeneration:number;
  pending?:InstallationFlight;
  snapshot?:{ installations:Installation[]; readAt:number };
  retryAt:number;
  backoff:number;
};
type InstallationFlight = {
  controller:AbortController;
  task:Promise<Installation[]>;
  readers:number;
};
let scope:InstallationRead|undefined;

function abortedRead() {
  return new DOMException("Aborted", "AbortError");
}

function observe(read:InstallationRead, flight:InstallationFlight, signal?:AbortSignal) {
  flight.readers++;
  if (!signal) return flight.task;
  return new Promise<Installation[]>((resolve, reject) => {
    const release = () => {
      signal.removeEventListener("abort", abort);
      flight.readers--;
    };
    const abort = () => {
      release();
      if (!flight.readers && read.pending === flight) {
        read.pending = undefined;
        flight.controller.abort();
      }
      reject(abortedRead());
    };
    signal.addEventListener("abort", abort, {once:true});
    const receive = <T>(settle:(value:T)=>void,value:T) => {
      if (signal.aborted) return;
      release();
      settle(value);
    };
    void flight.task.then(value => receive(resolve,value), error => receive(reject,error));
    if (signal.aborted) abort();
  });
}

export function readExtensionInstallations(owner?:string, maxAgeMs=0, signal?:AbortSignal):Promise<Installation[]> {
  if (signal?.aborted) return Promise.reject(abortedRead());
  const authGeneration = webAuthGeneration();
  if (!scope || scope.owner !== owner || scope.authGeneration !== authGeneration) {
    scope = {owner, authGeneration, retryAt:0, backoff:0};
  }
  const read = scope;
  const now = Date.now();
  if (read.retryAt > now) {
    return Promise.reject(new ApiError("RATE_LIMITED", 429, true, Math.ceil((read.retryAt - now) / 1000)));
  }
  if (read.pending) return observe(read,read.pending,signal);
  if (maxAgeMs > 0 && read.snapshot && now - read.snapshot.readAt < maxAgeMs) {
    return Promise.resolve(read.snapshot.installations);
  }
  const controller = new AbortController();
  const task = request<Installation[]>("/extension-installations", "GET", undefined, {
    signal:controller.signal,
    deferRateLimit:true,
  }).then(installations => {
    if (controller.signal.aborted || read.authGeneration !== webAuthGeneration()) throw abortedRead();
    read.snapshot = {installations, readAt:Date.now()};
    read.retryAt = 0;
    read.backoff = 0;
    return installations;
  }, error => {
    if (controller.signal.aborted) throw abortedRead();
    read.snapshot = undefined;
    if (error instanceof ApiError && error.status === 429) {
      read.backoff = read.backoff ? Math.min(read.backoff * 2, 120) : 30;
      const retryAfter = Math.max(read.backoff, error.retryAfter);
      read.retryAt = Date.now() + retryAfter * 1000;
      throw new ApiError("RATE_LIMITED", 429, true, retryAfter);
    }
    throw error;
  }).finally(() => {
    if (read.pending === flight) read.pending = undefined;
  });
  const flight:InstallationFlight = {controller,task,readers:0};
  read.pending = flight;
  return observe(read,flight,signal);
}
