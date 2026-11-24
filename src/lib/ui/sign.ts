/**
 * Textos de la ventana de firma de Privy (probados en tests/ui.card-polish.test.ts).
 * Es el momento en que la plata se compromete: dice en palabras cuánto, a quién y por qué medio, y el botón
 * nombra el monto. Los datos técnicos que Privy muestra debajo no se pueden ocultar sin sacar su ventana.
 */
import { formatMoney } from '@/components/card/types';

export type SignPrompt = { title: string; description: string; buttonText: string };

export function cardPaymentPrompt(amountUsdc: string, merchant: string, last4: string): SignPrompt {
  const amount = `$${formatMoney(amountUsdc)}`;
  return { title: 'Confirm card payment', description: `Pay ${amount} at ${merchant} with your card ••••\u00a0${last4}. No network fee.`, buttonText: `Pay ${amount}` };
}

export function cashPrompt(amountUsdc: string, recipient: string): SignPrompt {
  const amount = `$${formatMoney(amountUsdc)}`;
  return { title: 'Confirm transfer', description: `Send ${amount} to ${recipient} in Colombia. They get pesos in their bank (Bre-B).`, buttonText: `Send ${amount}` };
}

export function usdcPrompt(amountUsdc: string, email: string): SignPrompt {
  const amount = `${formatMoney(amountUsdc)} USDC`;
  return { title: 'Confirm transfer', description: `Send ${amount} to ${email}.`, buttonText: `Send ${amount}` };
}

export function mxPrompt(amountUsdc: string): SignPrompt {
  const amount = `$${formatMoney(amountUsdc)}`;
  return { title: 'Confirm withdrawal', description: `Withdraw ${amount} to your card in Mexico.`, buttonText: `Withdraw ${amount}` };
}
