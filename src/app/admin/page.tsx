import AdminApp from '@/components/admin-app';

// Depends on the Privy session in the client; real access is enforced by /api/admin.
export const instant = false;

export const metadata = { title: 'Admin · Treasury' };

export default function Page() {
  return <AdminApp />;
}
