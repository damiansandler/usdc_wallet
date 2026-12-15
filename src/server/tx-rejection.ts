/**
 * Errores de validación con los que un nodo rechaza una transacción sin dejarla entrar a su mempool
 * (cualquier otro nodo la rechazaría igual). Son los únicos que permiten decir "no salió": con otro
 * error pudo haber salido, y eso lo decide la red, nunca un reenvío (ADR 0009).
 */
const VALIDATION_ERROR = /insufficient funds|intrinsic gas|exceeds block gas limit|execution reverted|invalid signature|invalid sender/i;

/** `error` es el texto del nodo, como viene en `SendResult`. */
export const isCertainRejection = (error: string) => VALIDATION_ERROR.test(error);
