import * as Sentry from "@sentry/nextjs";

/**
 * `MaxListenersExceededWarning: 11 close listeners added to [ServerResponse]`.
 *
 * This raises a limit; it does not fix a leak. Every listener counted here lives
 * on one `ServerResponse`, which is collected when the request ends, so nothing
 * accumulates across requests. What crosses the threshold is the number of
 * collaborators that each attach their own: Next.js registers one through
 * `base-http/node.js` `onClose`, and the Sentry HTTP integrations register
 * several more per response (`server-subscription.js`, `record-request-session.js`,
 * `httpServerSpansIntegration.js`), where `once` listeners count towards the
 * limit just like `on` ones.
 *
 * **The site that tips it to eleven is not established.** Enumerating every
 * registration in the framework and the SDK sums to six or seven per response, and
 * the warning could not be reproduced against a production build -- page renders,
 * route handlers, protected pages, RSC aborts and 80 destroyed mid-stream sockets
 * all produced zero warnings. One path was left untested on purpose: the
 * `/monitoring` tunnel, which proxies to Sentry and would have needed a real
 * envelope posted to ingest.
 *
 * So set `TOPOS_TRACE_LISTENERS=1` to capture the stack of the next occurrence.
 * That is the measurement that would turn this from a silenced threshold into a
 * diagnosed cause, and it costs one environment variable rather than a code edit.
 */
const SERVER_RESPONSE_MAX_LISTENERS = 25;

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { ServerResponse } = await import("node:http");
    ServerResponse.prototype.setMaxListeners(SERVER_RESPONSE_MAX_LISTENERS);

    if (process.env.TOPOS_TRACE_LISTENERS === "1") {
      process.on("warning", (warning) => {
        if (warning?.name === "MaxListenersExceededWarning") {
          console.warn(
            `[listener-trace] ${warning.message}\n${warning.stack ?? "(no stack)"}`,
          );
        }
      });
    }

    await import("./sentry.server.config");
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;
