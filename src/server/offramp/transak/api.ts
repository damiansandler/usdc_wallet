import 'server-only';
import { config } from '@/server/config';
import { fromScaled } from '@/server/offramp/amounts';
import { MxProviderError, type MxProvider } from '@/server/mx-withdrawals/types';
import { TransakHttpError, transakRequest } from './http';
import { orderFromTransak, quoteFromTransak, widgetParams } from './mapping';

/** Proveedor real del retiro a México (Transak). Endpoints verificados en staging el 2026-11-14. */
export function transakProvider(): MxProvider {
  return {
    async quote(amountUnits) {
      const { apiKey } = config.transak();
      const data = await call(() =>
        transakRequest<{ response?: unknown }>({
          name: 'quote',
          host: 'api',
          method: 'GET',
          path: '/api/v1/pricing/public/quotes',
          query: {
            partnerApiKey: apiKey,
            fiatCurrency: 'MXN',
            cryptoCurrency: 'USDC',
            isBuyOrSell: 'SELL',
            network: 'polygon',
            paymentMethod: 'credit_debit_card',
            cryptoAmount: fromScaled(amountUnits, 6),
          },
          retry: true,
        }),
      );
      try {
        return quoteFromTransak(data.response, amountUnits);
      } catch {
        throw new MxProviderError('unavailable', 'Unexpected quote from Transak');
      }
    },

    async createWidgetUrl(req) {
      const { apiKey, referrerDomain } = config.transak();
      const data = await call(() =>
        transakRequest<{ data?: { widgetUrl?: string } }>({
          name: 'widget-session',
          host: 'gateway',
          method: 'POST',
          path: '/api/v2/auth/session',
          headers: { 'x-user-ip': req.userIp },
          body: { widgetParams: widgetParams({ apiKey, referrerDomain, ...req }) },
          auth: true,
        }),
      );
      const url = data?.data?.widgetUrl;
      if (!isTransakUrl(url)) throw new MxProviderError('unavailable', 'Transak did not return a widget URL');
      return url;
    },

    async getOrder(orderId) {
      const data = await call(
        () =>
          transakRequest<{ data?: unknown }>({
            name: 'order',
            host: 'api',
            method: 'GET',
            path: `/partners/api/v2/order/${encodeURIComponent(orderId)}`,
            auth: true,
            retry: true,
          }),
        true,
      );
      return orderFromTransak(data?.data);
    },
  };
}

/** Errores HTTP de Transak → errores de la app (sin el detalle de Transak, que puede traer datos del usuario). */
async function call<T>(fn: () => Promise<T>, notFoundOn4xx = false): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof TransakHttpError && notFoundOn4xx && (e.status === 400 || e.status === 404)) {
      throw new MxProviderError('not_found', 'Transak order not found');
    }
    if (e instanceof TransakHttpError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) {
      // Mensaje fijo: el detalle de Transak puede repetir datos del usuario (userData).
      throw new MxProviderError('rejected', `Transak rejected the request (${e.status})`);
    }
    throw new MxProviderError('unavailable', 'Transak is unavailable');
  }
}

/** El iframe solo se abre en un dominio de Transak (https). */
export function isTransakUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'transak.com' || u.hostname.endsWith('.transak.com'));
  } catch {
    return false;
  }
}
