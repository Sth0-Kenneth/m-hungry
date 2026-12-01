import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { queryOne } from "@/lib/db";
import type { InventoryItem } from "@/lib/types";
import { PageHeader } from "@/components/page-header";
import { InventoryForm } from "@/components/inventory-form";
import { InventoryQuantityControl } from "@/components/inventory-quantity-control";
import { deleteItem, markOpened, updateItem } from "../actions";
import { ExpirationBadge } from "@/components/expiration-badge";
import { getI18n } from "@/lib/i18n/server";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [{ user }, { t }] = await Promise.all([requireUser(), getI18n()]);
  const item = await queryOne<InventoryItem>("SELECT * FROM inventory_items WHERE id = ? AND user_id = ?", [id, user.id]);
  if (!item) notFound();
  return (
    <main className="page max-w-3xl">
      <PageHeader eyebrow={t("inventory.itemEyebrow")} title={item.name} action={<ExpirationBadge date={item.expiration_date} />} />
      {item.status === "available" && <InventoryQuantityControl key={`${item.id}-${item.quantity}`} item={item} />}
      <InventoryForm item={item} action={updateItem.bind(null, id)} />
      <div className="mt-4 flex flex-wrap gap-2">
        {!item.opened_date && <form action={markOpened.bind(null, id)}><button className="btn-secondary">{t("inventory.opened")}</button></form>}
        <form action={deleteItem.bind(null, id)}><button className="rounded-xl border border-red-300 bg-white px-4 py-3 font-bold text-red-700">{t("inventory.delete")}</button></form>
      </div>
    </main>
  );
}
