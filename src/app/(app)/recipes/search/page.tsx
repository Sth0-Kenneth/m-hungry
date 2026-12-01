import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { RecipeWebSearch } from "@/components/recipe-web-search";
import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { getI18n } from "@/lib/i18n/server";

export default async function Page() {
  const [{ user }, { t }] = await Promise.all([requireUser(), getI18n()]);
  const data = await query<{ name: string }>(
    "SELECT name FROM inventory_items WHERE user_id = ? AND status = 'available' ORDER BY expiration_date IS NULL, expiration_date ASC LIMIT 8",
    [user.id],
  );
  const suggestedIngredients = [...new Set(data.map((item) => item.name).filter(Boolean))];

  return (
    <main className="page max-w-4xl">
      <PageHeader
        eyebrow={t("recipeSearch.eyebrow")}
        title={t("recipeSearch.title")}
        description={t("recipeSearch.description")}
        action={<Link className="btn-secondary" href="/recipes"><ArrowLeft size={18} />{t("recipeSearch.back")}</Link>}
      />
      <RecipeWebSearch suggestedIngredients={suggestedIngredients} />
    </main>
  );
}
