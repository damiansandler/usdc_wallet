import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import { AuthError } from './auth';
import { ConfigError } from './config';

/** Convierte errores conocidos en respuestas JSON con el status correcto. */
export function handleError(e: unknown): Response {
  // Errores internos de Next (ej. "esta ruta es dinámica" durante el build) no se atrapan.
  unstable_rethrow(e);
  if (e instanceof AuthError) return Response.json({ error: e.message }, { status: e.status });
  if (e instanceof ConfigError) return Response.json({ error: e.message }, { status: 500 });
  console.error(e);
  return Response.json({ error: 'Unexpected server error' }, { status: 500 });
}
