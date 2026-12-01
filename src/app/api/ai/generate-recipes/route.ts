import { NextResponse } from "next/server";
import { authenticated, externalFailure } from "@/lib/api";
import { recipeRequestSchema } from "@/lib/validation";
import { generateRecipes } from "@/lib/ai/features";
import type { InventoryItem } from "@/lib/types";
import { getLocale } from "@/lib/i18n/server";
import { execute, json, newId, query } from "@/lib/db";

export async function POST(request:Request){
 const auth=await authenticated("recipes",5,{ai:true});if("response" in auth)return auth.response;
 const parsed=recipeRequestSchema.safeParse(await request.json());if(!parsed.success)return NextResponse.json({error:"Invalid recipe preferences"},{status:400});
 const data=await query<InventoryItem>("SELECT * FROM inventory_items WHERE user_id = ? AND status = 'available' AND quantity > 0 ORDER BY expiration_date IS NULL, expiration_date ASC LIMIT 60",[auth.user.id]);
 if(!data.length)return NextResponse.json({error:"Add inventory items before generating recipes."},{status:400});
 try{const locale=await getLocale();const result=await generateRecipes(data,parsed.data,locale);const saved=[];for(const recipe of result.recipes){const id=newId();const ok=await execute("INSERT INTO recipes (id, user_id, title, description, source_type, cooking_time_minutes, difficulty, servings, ingredients_json, steps_json, safety_notes_json) VALUES (?, ?, ?, ?, 'ai_generated', ?, ?, ?, ?, ?, ?)",[id,auth.user.id,recipe.title,recipe.description,recipe.cookingTimeMinutes,recipe.difficulty,recipe.servings,json({used:recipe.ingredientsUsed,missing:recipe.missingIngredients,mock:Boolean(result.mock)}),json(recipe.steps),json(recipe.safetyNotes)]).catch(()=>0);if(ok)saved.push({...recipe,id,mock:Boolean(result.mock)});}return NextResponse.json({recipes:saved,mock:Boolean(result.mock)});}catch(error){console.error("Recipe generation failed",error instanceof Error?error.message:"unknown");return externalFailure("Recipe generation failed. Try again.");}
}
