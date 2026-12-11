/**
 * The longest that a session's start waits for the chart tool where an app is
 * expected to join. It is longer than OFFER_WAIT_MS, because on a busy machine
 * half a second can be too short and the first request would lack the tool.
 */
export const EXPECTED_APP_WAIT_MS = 2_000
