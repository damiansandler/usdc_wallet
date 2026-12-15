import { describe, expect, it } from 'vitest';
import { activityStatus, activityTitle, filterActivity, groupByDay, moneyNote, receiptFor, shortReference, type ActivityItem } from '@/lib/ui/activity';
import { balanceParts, clock, groupAddress, secondsLeft, sentence } from '@/lib/ui/format';

// Spec 006 (Activity): filters, grouped by day, statuses without jargon and a receipt when there is one.
const at = (iso: string) => Date.parse(iso);
const item = (over: Partial<ActivityItem>): ActivityItem => ({
  id: 'buy_1', type: 'deposit', amountUsdc: '10', status: 'confirmed', description: '', txHash: null, createdAt: at('2026-11-23T15:00:00Z'), ...over,
});

describe('activity view helpers', () => {
  it('shows "Sent" for a payout the simulated provider marks as sent', () => {
    expect(activityStatus('sent_sandbox').label).toBe('Sent');
    expect(activityStatus('failed').tone).toBe('danger');
    expect(activityStatus('processing').tone).toBe('pending');
  });

  it('names each movement like the canvas does', () => {
    expect(activityTitle(item({ id: 'buy_1', type: 'deposit' }))).toBe('Added with card');
    expect(activityTitle(item({ id: 'wd_1', type: 'transfer' }))).toBe('Sent to bank · Colombia');
    expect(activityTitle(item({ id: 'mx_1', type: 'transfer' }))).toBe('Withdrawal to Mexico');
    expect(activityTitle(item({ id: 'tr_1', type: 'transfer' }))).toBe('Sent USDC');
    expect(activityTitle(item({ id: 'tr_1', type: 'deposit' }))).toBe('Received USDC');
    expect(activityTitle(item({ id: 'drip_1', type: 'deposit' }))).toBe('Faucet');
    expect(activityTitle(item({ id: 'card_1', type: 'transfer', title: 'Card purchase' }))).toBe('Card purchase');
  });

  it('filters money in and money out', () => {
    const items = [item({ id: 'a', type: 'deposit' }), item({ id: 'b', type: 'transfer' })];
    expect(filterActivity(items, 'all').map((i) => i.id)).toEqual(['a', 'b']);
    expect(filterActivity(items, 'in').map((i) => i.id)).toEqual(['a']);
    expect(filterActivity(items, 'out').map((i) => i.id)).toEqual(['b']);
  });

  it('groups by local day with Today / Yesterday labels, keeping the order', () => {
    const now = new Date(2026, 10, 23, 18, 0);
    const items = [
      item({ id: 't1', createdAt: new Date(2026, 10, 23, 9, 0).getTime() }),
      item({ id: 't2', createdAt: new Date(2026, 10, 23, 1, 0).getTime() }),
      item({ id: 'y', createdAt: new Date(2026, 10, 22, 23, 0).getTime() }),
      item({ id: 'o', createdAt: new Date(2026, 10, 17, 12, 0).getTime() }),
    ];
    const groups = groupByDay(items, now);
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', 'Tue, Nov 17']);
    expect(groups[0].items.map((i) => i.id)).toEqual(['t1', 't2']);
  });

  it('offers the PDF receipt only for finished purchases, USDC sends, cash-outs and withdrawals', () => {
    expect(receiptFor(item({ id: 'buy_abc', status: 'confirmed' }))?.url).toBe('/api/purchases/abc/receipt');
    expect(receiptFor(item({ id: 'wd_abc', type: 'transfer', status: 'sent_sandbox' }))?.url).toBe('/api/withdrawals/abc/receipt');
    expect(receiptFor(item({ id: 'mx_abc', type: 'transfer', status: 'delivered' }))?.url).toBe('/api/mx-withdrawals/abc/receipt');
    expect(receiptFor(item({ id: 'tr_abc', type: 'transfer', status: 'confirmed' }))?.url).toBe('/api/transfers/abc/receipt');
    // A received send (tr_ of type deposit) is not the user's: the route only serves whoever sent it.
    expect(receiptFor(item({ id: 'tr_abc', type: 'deposit', status: 'confirmed' }))).toBeNull();
    expect(receiptFor(item({ id: 'buy_abc', status: 'processing' }))).toBeNull();
    expect(receiptFor(item({ id: 'drip_1', status: 'confirmed' }))).toBeNull();
    // The admin sees the cash-out deposits to the treasury with id wd_: they are not their cash-out, so no receipt.
    expect(receiptFor(item({ id: 'wd_abc', type: 'deposit', status: 'confirmed' }))).toBeNull();
  });

  it('says whether money moved when something failed (criterion 7)', () => {
    // A USDC send is only failed if the contract confirms the authorization was not used, or if it reverted.
    expect(moneyNote(item({ id: 'tr_1', type: 'transfer', status: 'failed', txHash: '0xabc' }))).toEqual({ moved: false, text: 'No money left your wallet.' });
    expect(moneyNote(item({ id: 'card_1', type: 'transfer', status: 'failed', txHash: null }))).toEqual({ moved: false, text: 'No money left your wallet.' });
    // With a hash but no certainty (the deposit may have reverted): nothing is claimed.
    expect(moneyNote(item({ id: 'wd_1', type: 'transfer', status: 'failed', txHash: '0xabc' }))).toBeNull();
    expect(moneyNote(item({ id: 'mx_1', type: 'transfer', status: 'failed', txHash: '0xabc' }))).toBeNull();
    expect(moneyNote(item({ id: 'card_1', type: 'transfer', status: 'failed', txHash: '0xabc' }))).toBeNull();
    expect(moneyNote(item({ id: 'buy_1', type: 'deposit', status: 'failed', txHash: null }))).toEqual({ moved: false, text: 'No USDC was added to your wallet.' });
    expect(moneyNote(item({ id: 'buy_1', status: 'confirmed' }))).toBeNull();
    // Refund or chargeback: the forward may have gone out, so nothing is claimed.
    expect(moneyNote(item({ id: 'buy_2', type: 'deposit', status: 'failed', txHash: null, description: 'Bought with card · refunded' }))).toBeNull();
    expect(moneyNote(item({ id: 'buy_3', type: 'deposit', status: 'failed', txHash: null, description: 'Bought with card · charged back' }))).toBeNull();
  });

  it('shows a delayed or in-review operation as taking longer, not just processing', () => {
    expect(activityStatus('processing', 'Bought with card · delayed').label).toBe('Taking longer than usual');
    expect(activityStatus('processing', 'Withdrawal · Mexico · in review').label).toBe('In review');
    expect(activityStatus('processing', 'Bought with card').label).toBe('Processing');
  });

  it('shortens the reference to the operation id, whatever its prefix', () => {
    expect(shortReference('card_refund_9f1c2d3e-aaaa')).toBe('9F1C2D3E');
    expect(shortReference('buy_3f2b9c1e-7a4d')).toBe('3F2B9C1E');
  });
});

describe('format helpers', () => {
  it('splits the balance so the cents can be dimmed', () => {
    expect(balanceParts('1250.5')).toEqual({ whole: '1,250', cents: '.50' });
    expect(balanceParts('0')).toEqual({ whole: '0', cents: '.00' });
  });

  it('groups a wallet address in blocks of 4 without the 0x', () => {
    expect(groupAddress('0x3bEf550Ffec2b425')).toBe('3bEf 550F fec2 b425');
  });

  it('ends a server message with a period before adding another sentence', () => {
    expect(sentence('Not enough USDC: available to spend 5.00')).toBe('Not enough USDC: available to spend 5.00.');
    expect(sentence('Card is frozen.')).toBe('Card is frozen.');
    expect(sentence(' Done! ')).toBe('Done!');
  });

  it('counts down the wait before a new sign-in code can be requested', () => {
    expect(secondsLeft(31_000, 1_000)).toBe(30);
    expect(secondsLeft(1_500, 1_000)).toBe(1);
    expect(secondsLeft(1_000, 5_000)).toBe(0);
    expect(clock(7)).toBe('0:07');
    expect(clock(75)).toBe('1:15');
  });
});

describe('activity row subtitle (polish)', () => {
  // The row does not repeat what the title already says: only what is new remains, and the time.
  const base = { type: 'transfer' as const, amountUsdc: '1', status: 'delivered' as const, txHash: null, createdAt: 0 };
  it('drops the parts the title already says', async () => {
    const { activitySubtitle } = await import('@/lib/ui/activity');
    expect(activitySubtitle({ ...base, id: 'mx_1', description: 'Withdrawal · Mexico · card •••• 5119' }, '2m ago')).toBe('Card •••• 5119 · 2m ago');
    expect(activitySubtitle({ ...base, id: 'mx_1', description: 'Withdrawal · Mexico · card •••• 5119 · in review' }, '2m ago')).toBe('Card •••• 5119 · in review · 2m ago');
    expect(activitySubtitle({ ...base, id: 'wd_1', description: 'Cash out to Simulated Holder · Bre-B' }, '3h ago')).toBe('To Simulated Holder · Bre-B · 3h ago');
    expect(activitySubtitle({ ...base, id: 'drip_1', type: 'deposit', description: 'Faucet' }, '17m ago')).toBe('17m ago');
    expect(activitySubtitle({ ...base, id: 'buy_1', type: 'deposit', description: 'Bought with card' }, '1d ago')).toBe('1d ago');
    expect(activitySubtitle({ ...base, id: 'buy_1', type: 'deposit', description: 'Bought with card · in review' }, '1d ago')).toBe('In review · 1d ago');
  });
  it('keeps descriptions that add something', async () => {
    const { activitySubtitle } = await import('@/lib/ui/activity');
    expect(activitySubtitle({ ...base, id: 'tr_1', description: 'Sent to ana@example.com' }, 'Just now')).toBe('To ana@example.com · Just now');
    expect(activitySubtitle({ ...base, id: 'cp_1', title: 'Card purchase', description: 'Test Store' }, '3m ago')).toBe('Test Store · 3m ago');
  });
});

describe('activity detail shows what the recipient got (critique 2026-11-24)', () => {
  it('formats the pesos and the rate, with ≈ while it is an estimate', async () => {
    const { receivedView } = await import('@/lib/ui/activity');
    expect(receivedView({ amount: '39105.25', unit: 'COP', approx: true, rate: '3950' })).toEqual({ amount: '≈ 39,105.25', unit: 'COP', rate: '$1 ≈ 3,950.00 COP' });
    expect(receivedView({ amount: '268.68', unit: 'MXN', approx: false, rate: '19.18' })).toEqual({ amount: '268.68', unit: 'MXN', rate: '$1 = 19.18 MXN' });
    expect(receivedView({ amount: '268.68', unit: 'MXN', approx: false, rate: null }).rate).toBeNull();
  });
  it('names finished steps like the flow did', async () => {
    const { finishedSteps } = await import('@/lib/ui/activity');
    expect(finishedSteps('wd_1')).toEqual(['Dollars sent', 'Converted to pesos', 'Delivered via Bre-B']);
    expect(finishedSteps('mx_1')).toEqual(['Dollars sent to Transak', 'Transak processed it', 'Pesos sent to your card']);
    expect(finishedSteps('tr_1')).toBeNull();
    // Without confirmed delivery, "Delivered" is not claimed.
    expect(finishedSteps('wd_1', 'sent_sandbox')).toEqual(['Dollars sent', 'Converted to pesos', 'Sent via Bre-B']);
  });
});

describe('one finished word (critique 2026-11-24)', () => {
  it('says Completed for every confirmed final state, and Sent only when delivery is not confirmed', () => {
    expect(activityStatus('confirmed').label).toBe('Completed');
    expect(activityStatus('delivered').label).toBe('Completed');
    expect(activityStatus('sent_sandbox').label).toBe('Sent');
  });
});
