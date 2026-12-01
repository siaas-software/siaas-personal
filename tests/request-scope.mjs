// Attach a rejection observer immediately, while returning the original promise
// so assertions at the call site still see every request failure.
export class RequestScope {
  controller = new AbortController();
  pending = new Set();
  failures = [];
  reason = new Error('Fixture request cancelled during cleanup');
  get signal() { return this.controller.signal; }
  track(operation) {
    const promise = Promise.resolve().then(operation);
    this.pending.add(promise);
    promise.then(
      () => this.pending.delete(promise),
      error => {
        this.pending.delete(promise);
        // Only our explicit cancellation is expected, never generic ECONNRESET.
        if (error !== this.reason && !(error?.name === 'AbortError' && error.cause === this.reason)) this.failures.push(error);
      },
    );
    return promise;
  }
  async close() {
    this.controller.abort(this.reason);
    await Promise.allSettled([...this.pending]);
    return this.failures;
  }
}
