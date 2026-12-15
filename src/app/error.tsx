'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { NoticeScreen } from '@/components/ui/outcome';

/**
 * A screen broke while rendering. The server may have received a send just before, so this doesn't say whether
 * money moved (ADR 0009): it points to Activity, which reads the real state.
 */
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-dvh w-full max-w-[440px] flex-col px-5 pb-8 md:min-h-0 md:pt-24">
      <NoticeScreen
        kind="failed"
        title="This screen didn't load"
        body="Try again. If you were sending money, check Activity before sending again."
        actions={
          <>
            <Button onClick={retry}>Try again</Button>
            <Link href="/transactions" className="inline-flex h-14 items-center justify-center rounded-full bg-surface text-lead font-semibold text-ink hover:bg-line">
              Open Activity
            </Link>
          </>
        }
      />
    </main>
  );
}
