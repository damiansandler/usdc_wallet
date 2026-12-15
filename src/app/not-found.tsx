import Link from 'next/link';
import { NoticeScreen } from '@/components/ui/outcome';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh w-full max-w-[440px] flex-col px-5 pb-8 md:min-h-0 md:pt-24">
      <NoticeScreen
        kind="cancelled"
        title="This page doesn't exist"
        body="The link may be old or mistyped."
        actions={
          <Link href="/" className="inline-flex h-14 items-center justify-center rounded-full bg-hero text-lead font-semibold text-white hover:bg-hero-deep">
            Go to Home
          </Link>
        }
      />
    </main>
  );
}
