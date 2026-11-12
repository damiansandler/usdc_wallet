// Genera una wallet de tesorería (SOLO TESTNET) y la agrega a .env.local si no existe.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const envPath = new URL('../.env.local', import.meta.url);
const env = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';

if (/^TREASURY_PRIVATE_KEY=0x[0-9a-fA-F]{64}\s*$/m.test(env)) {
  const key = env.match(/^TREASURY_PRIVATE_KEY=(0x[0-9a-fA-F]{64})/m)[1];
  console.log('Ya existe una tesorería en .env.local:', privateKeyToAccount(key).address);
  process.exit(0);
}

const key = generatePrivateKey();
const { address } = privateKeyToAccount(key);
const cleaned = env.replace(/^TREASURY_PRIVATE_KEY=.*\n?/m, '');
writeFileSync(envPath, `${cleaned.trimEnd()}\n\n# Wallet tesorería (SOLO TESTNET, no reutilizar en mainnet)\nTREASURY_PRIVATE_KEY=${key}\n`);
console.log('Tesorería creada:', address);
