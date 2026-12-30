'use strict';
const { AsyncLocalStorage } = require('node:async_hooks');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const context = new AsyncLocalStorage();
const events = new EventEmitter();
const jobs = new Map();
const items = new WeakMap();

// Session IDs and controllers stay here, never in replay history or on the wire.
function start(item) {
  const { session, signal } = context.getStore() || {};
  const controller = new AbortController();
  const job = { id: randomUUID(), session, controller, local: item.engine === 'qwen', started: Date.now() };
  jobs.set(job.id, job);
  items.set(item, job);
  const abort = () => controller.abort(new Error('Speech cancelled.'));
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  return {
    signal: controller.signal,
    report(stage, value, max, frames) {
      job.info = { stage, value, max, frames, started: job.started, id: job.id };
      if (session || job.local) events.emit('change', job.local ? null : session);
    },
    finish() {
      if (!jobs.delete(job.id)) return;
      signal?.removeEventListener('abort', abort);
      if (items.get(item) === job) items.delete(item);
      if (session || job.local) events.emit('change', job.local ? null : session);
    }
  };
}
function status(session) {
  let busy = null;
  for (const job of jobs.values()) {
    if (!job.info) continue;
    if (session && job.session === session) return job.info;
    // Keep the local engine locked for other sessions without sharing the cancellation ID.
    if (job.local) busy = { ...job.info, id: undefined };
  }
  return busy;
}
function cancel(session, id) {
  const job = jobs.get(id);
  if (!session || !job || job.session !== session) return false;
  job.controller.abort(new Error('Speech cancelled.'));
  return true;
}
function stop(item) {
  items.get(item)?.controller.abort(new Error('Speech cancelled.'));
}
module.exports = { context, events, start, status, cancel, stop };
