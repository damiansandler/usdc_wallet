import AdminApp from '@/components/admin-app';

// Depende de la sesión de Privy en el cliente; el acceso real lo valida /api/admin.
export const instant = false;

export const metadata = { title: 'Admin · Treasury' };

export default function Page() {
  return <AdminApp />;
}
