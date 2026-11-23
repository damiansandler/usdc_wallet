import { describe, expect, it } from 'vitest';
import { activityStatus, filterActivity, groupByDay, receiptFor, type ActivityItem } from '@/lib/ui/activity';

// Spec 006 (Activity): filtros, agrupado por día, estados sin jerga y comprobante cuando existe.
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

  it('offers the PDF receipt only for finished purchases, cash-outs and withdrawals', () => {
    expect(receiptFor(item({ id: 'buy_abc', status: 'confirmed' }))?.url).toBe('/api/purchases/abc/receipt');
    expect(receiptFor(item({ id: 'wd_abc', type: 'transfer', status: 'sent_sandbox' }))?.url).toBe('/api/withdrawals/abc/receipt');
    expect(receiptFor(item({ id: 'mx_abc', type: 'transfer', status: 'delivered' }))?.url).toBe('/api/mx-withdrawals/abc/receipt');
    expect(receiptFor(item({ id: 'buy_abc', status: 'processing' }))).toBeNull();
    expect(receiptFor(item({ id: 'drip_1', status: 'confirmed' }))).toBeNull();
    // El admin ve los depósitos de cash-out a la tesorería con id wd_: no son su retiro, no hay comprobante.
    expect(receiptFor(item({ id: 'wd_abc', type: 'deposit', status: 'confirmed' }))).toBeNull();
  });
});
