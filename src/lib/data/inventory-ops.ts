import "server-only";

import { execute, newId, queryOne, transaction } from "@/lib/db";

/**
 * Multi-step writes that ran as Postgres functions (RPCs) in the Supabase
 * build. Each runs in one transaction and locks the rows it changes
 * (SELECT ... FOR UPDATE), and every statement is scoped to `userId`.
 */

export class InventoryOpError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InventoryOpError";
  }
}

type LockedItem = { id: string; quantity: number; unit: string; unit_price: number | null; status: string };

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Replaces adjust_inventory_quantity(): +/- quantity with a correction log. */
export async function adjustInventoryQuantity(userId: string, itemId: string, delta: number) {
  if (!Number.isFinite(delta) || delta === 0 || delta !== round3(delta) || Math.abs(delta) > 100_000) {
    throw new InventoryOpError("invalid quantity adjustment");
  }
  return transaction(async (db) => {
    const item = await queryOne<LockedItem>(
      `SELECT id, quantity, unit, unit_price, status FROM inventory_items
        WHERE id = ? AND user_id = ? AND status = 'available' FOR UPDATE`,
      [itemId, userId],
      db,
    );
    if (!item) throw new InventoryOpError("inventory item not found");
    const quantity = round3(Number(item.quantity) + delta);
    if (quantity < 0 || quantity > 100_000) throw new InventoryOpError("quantity is outside the allowed range");
    const status = quantity === 0 ? "finished" : "available";

    await execute(
      "UPDATE inventory_items SET quantity = ?, status = ?, updated_at = UTC_TIMESTAMP(3) WHERE id = ? AND user_id = ?",
      [quantity, status, item.id, userId],
      db,
    );
    await execute(
      `INSERT INTO usage_logs (id, user_id, inventory_item_id, action, quantity, unit, estimated_value, note)
       VALUES (?, ?, ?, 'correction', ?, ?, ?, ?)`,
      [
        newId(), userId, item.id, Math.abs(delta), item.unit,
        Number(item.unit_price ?? 0) * Math.abs(delta),
        delta > 0 ? "Quantity increased" : "Quantity decreased",
      ],
      db,
    );
    return { quantity, status };
  });
}

/** Replaces record_recipe_usage(): deducts cooked ingredients from inventory. */
export async function recordRecipeUsage(userId: string, items: { inventoryItemId: string; quantity: number; unit?: string }[]) {
  if (items.length > 30) throw new InventoryOpError("too many items");
  await transaction(async (db) => {
    for (const entry of items) {
      const item = await queryOne<LockedItem>(
        `SELECT id, quantity, unit, unit_price, status FROM inventory_items
          WHERE id = ? AND user_id = ? AND status = 'available' FOR UPDATE`,
        [entry.inventoryItemId, userId],
        db,
      );
      if (!item) throw new InventoryOpError("inventory item not found");
      const current = Number(item.quantity);
      if (!(entry.quantity > 0) || entry.quantity > current) throw new InventoryOpError("invalid quantity");
      const remaining = round3(current - entry.quantity);

      await execute(
        `INSERT INTO usage_logs (id, user_id, inventory_item_id, action, quantity, unit, estimated_value, note)
         VALUES (?, ?, ?, 'cooked', ?, ?, ?, 'Recipe preparation')`,
        [newId(), userId, item.id, entry.quantity, entry.unit ?? item.unit, Number(item.unit_price ?? 0) * entry.quantity],
        db,
      );
      await execute(
        `UPDATE inventory_items
            SET quantity = ?, status = IF(? = 0, 'finished', status), updated_at = UTC_TIMESTAMP(3)
          WHERE id = ? AND user_id = ?`,
        [remaining, remaining, item.id, userId],
        db,
      );
    }
  });
}

export type ConfirmReceiptInput = {
  imagePath: string;
  storeName: string | null;
  purchaseDate: string | null;
  currency: string;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  rawOcrText: string;
  items: Array<{
    rawName: string;
    normalizedName: string;
    category: string | null;
    quantity: number;
    unit: string;
    unitPrice: number | null;
    totalPrice: number | null;
    addToInventory: boolean;
  }>;
};

/** Replaces confirm_receipt(): receipt + purchase + items (+ inventory) atomically. */
export async function confirmReceipt(userId: string, input: ConfirmReceiptInput) {
  if (!input.imagePath.startsWith(`${userId}/`)) throw new InventoryOpError("invalid path");
  const ocr = input.rawOcrText;
  if (!ocr || ocr.trim().length < 8 || ocr.length > 30_000) throw new InventoryOpError("invalid OCR text");

  return transaction(async (db) => {
    const receiptId = newId();
    const purchaseId = newId();
    await execute(
      `INSERT INTO receipts (id, user_id, image_path, store_name, purchase_date, currency, subtotal, tax, total_amount, raw_ocr_text)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [receiptId, userId, input.imagePath, input.storeName, input.purchaseDate, input.currency, input.subtotal, input.tax, input.total, ocr],
      db,
    );
    await execute(
      `INSERT INTO purchases (id, user_id, receipt_id, store_name, purchase_date, currency, total_amount)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [purchaseId, userId, receiptId, input.storeName, input.purchaseDate, input.currency, input.total],
      db,
    );
    for (const item of input.items) {
      const purchaseItemId = newId();
      await execute(
        `INSERT INTO purchase_items (id, user_id, purchase_id, raw_name, normalized_name, category, quantity, unit, unit_price, total_price, added_to_inventory)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [purchaseItemId, userId, purchaseId, item.rawName, item.normalizedName, item.category, item.quantity, item.unit, item.unitPrice, item.totalPrice, item.addToInventory],
        db,
      );
      if (item.addToInventory) {
        await execute(
          `INSERT INTO inventory_items (id, user_id, purchase_item_id, name, category, quantity, unit, purchase_date, expiration_source, storage_location, unit_price, estimated_value)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unknown', 'refrigerator', ?, ?)`,
          [newId(), userId, purchaseItemId, item.normalizedName, item.category, item.quantity, item.unit, input.purchaseDate, item.unitPrice, item.totalPrice],
          db,
        );
      }
    }
    return purchaseId;
  });
}
