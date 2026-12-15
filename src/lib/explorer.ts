/** Block explorer of the network the app runs on (Polygon Amoy). */
const EXPLORER = 'https://amoy.polygonscan.com';

export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER}/address/${address}`;
