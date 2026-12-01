"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { execute, newId, transaction } from "@/lib/db";
import { adjustInventoryQuantity as adjustQuantity } from "@/lib/data/inventory-ops";
import { normalizeInventoryMeasurement } from "@/lib/business/units";
import { inventorySchema } from "@/lib/validation";
import { getI18n } from "@/lib/i18n/server";
import { imageExists } from "@/lib/storage";

const EDITABLE = [
  "name", "category", "brand", "barcode", "quantity", "unit", "purchase_date", "expiration_date",
  "expiration_source", "opened_date", "storage_location", "unit_price", "notes",
] as const;

const INSERT_COLUMNS = EDITABLE.join(", ");
const INSERT_PLACEHOLDERS = EDITABLE.map(() => "?").join(", ");
const UPDATE_ASSIGNMENTS = EDITABLE.map((column) => column + " = ?").join(", ");

/** Form values in a fixed column order; empty optional fields become NULL. */
function columnValues(data: Record<string, unknown>) {
  return EDITABLE.map((column) => data[column] ?? null);
}

function value(form: FormData, key: string) {
  const result = String(form.get(key) ?? "").trim();
  return result || null;
}

function inventoryInput(form: FormData) {
  return {
    name: value(form, "name"),
    category: value(form, "category"),
    brand: value(form, "brand"),
    quantity: form.get("quantity"),
    unit: value(form, "unit"),
    purchase_date: value(form, "purchase_date"),
    expiration_date: value(form, "expiration_date"),
    expiration_source: value(form, "expiration_source"),
    opened_date: value(form, "opened_date"),
    storage_location: value(form, "storage_location"),
    unit_price: value(form, "unit_price"),
    notes: value(form, "notes"),
  };
}

export async function createItem(form: FormData) {
  const { t } = await getI18n();
  const parsed = inventorySchema.safeParse(inventoryInput(form));
  if (!parsed.success) throw new Error(t("form.invalidItem"));
  const { user } = await requireUser();
  try {
    await execute(
      `INSERT INTO inventory_items (id, user_id, status, estimated_value, ${INSERT_COLUMNS})
       VALUES (?, ?, 'available', ?, ${INSERT_PLACEHOLDERS})`,
      [newId(), user.id, parsed.data.unit_price ?? null, ...columnValues(parsed.data)],
    );
  } catch {
    throw new Error(t("form.saveFailed"));
  }
  revalidatePath("/inventory");
  redirect("/inventory");
}

export async function updateItem(id: string, form: FormData) {
  const { t } = await getI18n();
  const parsed = inventorySchema.safeParse(inventoryInput(form));
  if (!parsed.success) throw new Error(t("form.invalidItem"));
  const { user } = await requireUser();
  try {
    await execute(
      `UPDATE inventory_items SET ${UPDATE_ASSIGNMENTS}, updated_at = UTC_TIMESTAMP(3)
        WHERE id = ? AND user_id = ?`,
      [...columnValues(parsed.data), id, user.id],
    );
  } catch {
    throw new Error(t("form.updateFailed"));
  }
  revalidatePath(`/inventory/${id}`);
  revalidatePath("/inventory");
}

export async function deleteItem(id: string) {
  const { t } = await getI18n();
  const { user } = await requireUser();
  try {
    await execute("DELETE FROM inventory_items WHERE id = ? AND user_id = ?", [id, user.id]);
  } catch {
    throw new Error(t("form.deleteFailed"));
  }
  redirect("/inventory");
}

export async function markOpened(id: string) {
  const { user } = await requireUser();
  await execute(
    "UPDATE inventory_items SET opened_date = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND user_id = ?",
    [new Date().toISOString().slice(0, 10), id, user.id],
  );
  revalidatePath(`/inventory/${id}`);
}

const quantityAdjustmentSchema = z.object({
  id: z.string().uuid(),
  delta: z.number().finite().min(-100000).max(100000).refine((value) => value !== 0),
});

export type QuantityAdjustmentResult =
  | { ok: true; quantity: number }
  | { ok: false; error: string };

export async function adjustInventoryQuantity(
  id: string,
  requestedDelta: number,
): Promise<QuantityAdjustmentResult> {
  const { t } = await getI18n();
  const delta = Math.round(requestedDelta * 1000) / 1000;
  const parsed = quantityAdjustmentSchema.safeParse({ id, delta });
  if (!parsed.success) return { ok: false, error: t("inventory.quantityUpdateFailed") };

  const { user } = await requireUser();
  let result: { quantity: number };
  try {
    result = await adjustQuantity(user.id, parsed.data.id, parsed.data.delta);
  } catch {
    return { ok: false, error: t("inventory.quantityUpdateFailed") };
  }

  revalidatePath(`/inventory/${id}`);
  revalidatePath("/inventory");
  revalidatePath("/dashboard");
  revalidatePath("/usage");
  return { ok: true, quantity: Number(result.quantity) };
}

const expirationSchema = z.object({
  id: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`))),
});

/** Saves a date read by the expiration-label scanner. */
export async function saveScannedExpiration(id: string, date: string): Promise<{ ok: boolean }> {
  const parsed = expirationSchema.safeParse({ id, date });
  if (!parsed.success) return { ok: false };
  const { user } = await requireUser();
  const changed = await execute(
    `UPDATE inventory_items SET expiration_date = ?, expiration_source = 'package_scan', updated_at = UTC_TIMESTAMP(3)
      WHERE id = ? AND user_id = ?`,
    [parsed.data.date, parsed.data.id, user.id],
  ).catch(() => 0);
  if (!changed) return { ok: false };
  revalidatePath(`/inventory/${id}`);
  revalidatePath("/inventory");
  return { ok: true };
}

const detectedItemsSchema = z.object({
  imagePath: z.string().max(500),
  items: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    category: z.string().trim().max(80).nullable(),
    quantity: z.number().positive().max(100_000),
    unit: z.string().trim().min(1).max(30),
  })).min(1).max(30),
});

/** Saves the food-recognition results the user confirmed. */
export async function saveRecognizedFoods(
  imagePath: string,
  items: { name: string; category: string | null; quantity: number; unit: string }[],
): Promise<{ ok: boolean }> {
  const { locale } = await getI18n();
  const parsed = detectedItemsSchema.safeParse({ imagePath, items });
  if (!parsed.success) return { ok: false };
  const { user } = await requireUser();
  // Only reference an image this user actually uploaded.
  const image = (await imageExists("food-images", parsed.data.imagePath, user.id).catch(() => false)) ? parsed.data.imagePath : null;
  try {
    await transaction(async (db) => {
      for (const item of parsed.data.items) {
        const normalized = normalizeInventoryMeasurement(item, locale);
        await execute(
          `INSERT INTO inventory_items (id, user_id, name, category, quantity, unit, image_path, expiration_source, storage_location, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'unknown', 'other', 'available')`,
          [newId(), user.id, normalized.name, normalized.category, normalized.quantity, normalized.unit, image],
          db,
        );
      }
    });
  } catch {
    return { ok: false };
  }
  revalidatePath("/inventory");
  revalidatePath("/dashboard");
  return { ok: true };
}
