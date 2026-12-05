/**
 * Sentry initialisation, loaded before the application graph.
 *
 * This lives in its own module because ESM evaluates every static import before a
 * module body runs: `import express from 'express'` in `index.js` was therefore
 * always resolved before the `Sentry.init` call in that same file, so the SDK
 * could never patch Express. It reported exactly that on every event as
 * `missing_instrumentation: { package: 'express' }` -- errors were captured, and
 * Express spans never were.
 *
 * The start scripts load this with `--import ./src/instrument.js`, which runs
 * before any application module is evaluated. Error handling stays in `index.js`
 * (`Sentry.setupExpressErrorHandler`).
 *
 * Keep this file free of application imports apart from config. Importing
 * express, Prisma or the route tree here would evaluate them before `Sentry.init`
 * and bring the same problem straight back.
 */

import * as Sentry from '@sentry/node';
import { nodeProfilingIntegration } from '@sentry/profiling-node';
import { config } from './core/config/index.js';

Sentry.init({
  dsn: process.env.SENTRY_DSN || '',
  // Without this the SDK falls back to its own default, which is `production`
  // (`@sentry/core` `constants.js`, applied in `utils/prepareEvent.js`). Events
  // from a development machine were therefore indistinguishable from production
  // ones in Sentry, and every environment-based filter and alert rule read them
  // wrong. `config.env` is the validated `NODE_ENV`, not the raw one.
  environment: config.env,
  integrations: [nodeProfilingIntegration()],
  sendDefaultPii: false,
  tracesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.1,
  profilesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.1,
  enableLogs: true,
  beforeSend(event) {
    if (event.request) {
      delete event.request.cookies;
      if (event.request.headers) {
        delete event.request.headers.authorization;
        delete event.request.headers['x-action-secret'];
        delete event.request.headers['x-csrf-token'];
        // The `Cookie` header carries the same values as `request.cookies`, which
        // is deleted above - and deleting that object does **not** remove the
        // header. It was the path by which cookie values still reached an event,
        // and the SDK only filters cookie *names* that contain a sensitive term.
        //
        // `set-cookie` is deliberately NOT deleted here: it is a *response* header
        // and a request never carries it. It is handled on the response context
        // below, which is a different object.
        delete event.request.headers.cookie;
        // The signed client identity (Turn 333). `x-client-ip` is the caller's
        // address in clear, and `sendDefaultPii: false` above states this process
        // does not send personal data - a header carrying the address contradicts
        // that on every event. The signature and the issue time travel with it and
        // are worthless on their own, so all three go. The address is still in the
        // application's own logs (`httpLogger`) and in the audit trail, which is
        // where it is actually needed; `requestId` is what correlates this event
        // back to them.
        delete event.request.headers['x-client-ip'];
        delete event.request.headers['x-client-ip-signature'];
        delete event.request.headers['x-client-ip-issued-at'];
      }
      if (event.request.data) {
        event.request.data = '[REDACTED]';
      }
    }

    // A response is a *separate* object. `Event` has no `response` field at all -
    // `event.d.ts` exposes only `request` and `contexts` - so response data lives
    // under `contexts.response` (`context.d.ts`), with its own `headers` and its
    // own `cookies`. Deleting anything on `event.request` cannot reach it.
    const response = event.contexts?.response;
    if (response) {
      if (response.cookies) {
        delete response.cookies;
      }
      if (response.headers) {
        delete response.headers['set-cookie'];
        delete response.headers.cookie;
      }
    }

    return event;
  },
});
