import { headers } from "next/headers";
import { adminConfigured, hasAdminSession } from "@/src/lib/admin-auth";
import { scheduleKeepAlive } from "@/src/lib/keepalive";
import { listProperties } from "@/src/lib/properties";
import { listReconciliation } from "@/src/lib/reconcile";
import { AdminConsole } from "./ui/admin-console";
import { UnlockForm } from "./ui/unlock-form";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  scheduleKeepAlive();
  if (!hasAdminSession((await headers()).get("cookie"))) return <UnlockForm configured={adminConfigured()} />;
  const [properties, rows] = await Promise.all([listProperties(), listReconciliation(100)]);
  return <AdminConsole properties={properties} rows={rows} />;
}
