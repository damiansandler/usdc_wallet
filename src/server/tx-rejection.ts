/**
 * Validation errors a node uses to reject a transaction without letting it into its mempool
 * (any other node would reject it the same way). They are the only ones that allow saying "it did not go out": with any other
 * error it may have gone out, and the chain decides that, never a resend (ADR 0009).
 */
const VALIDATION_ERROR = /insufficient funds|intrinsic gas|exceeds block gas limit|execution reverted|invalid signature|invalid sender/i;

/** `error` is the node's text, as it comes in `SendResult`. */
export const isCertainRejection = (error: string) => VALIDATION_ERROR.test(error);
