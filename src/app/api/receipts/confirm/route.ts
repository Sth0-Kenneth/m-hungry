import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { confirmReceipt } from "@/lib/data/inventory-ops";
import { receiptAiSchema } from "@/lib/validation";
import { getI18n } from "@/lib/i18n/server";
import { normalizeInventoryMeasurement } from "@/lib/business/units";

const schema = receiptAiSchema.extend({
  imagePath: z.string().min(5).max(500),
  rawOcrText: z.string().trim().min(8).max(30_000),
});

export async function POST(request: Request) {
  const { t, locale } = await getI18n();
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: t("receipt.authRequired") }, { status: 401 });
    const parsed = schema.safeParse(await request.json());
    if (!parsed.success || !parsed.data.imagePath.startsWith(`${user.id}/`)) {
      return NextResponse.json({ error: t("receipt.invalidFields") }, { status: 400 });
    }
    const receipt = parsed.data;
    const items = receipt.items.map((item) => {
      const normalized = normalizeInventoryMeasurement({
        name: `${item.normalizedName} ${item.rawName}`,
        category: item.category,
        quantity: item.quantity,
        unit: item.unit,
      }, locale);
      return { ...item, quantity: normalized.quantity, unit: normalized.unit };
    });
    let purchaseId: string;
    try {
      purchaseId = await confirmReceipt(user.id, {
        imagePath: receipt.imagePath,
        storeName: receipt.storeName,
        purchaseDate: receipt.purchaseDate,
        currency: receipt.currency,
        subtotal: receipt.subtotal,
        tax: receipt.tax,
        total: receipt.total,
        rawOcrText: receipt.rawOcrText,
        items,
      });
    } catch (error) {
      console.error("Receipt confirmation failed", (error as { code?: string }).code ?? (error instanceof Error ? error.message : "unknown"));
      return NextResponse.json({ error: t("receipt.saveFailed") }, { status: 500 });
    }
    return NextResponse.json({ purchaseId });
  } catch {
    return NextResponse.json({ error: t("receipt.saveFailed") }, { status: 500 });
  }
}
