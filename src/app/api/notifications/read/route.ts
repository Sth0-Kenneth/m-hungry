import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticated } from "@/lib/api";
import { execute } from "@/lib/db";
const input=z.object({id:z.string().uuid().optional(),all:z.boolean().optional()}).refine((v)=>v.id||v.all);
export async function POST(request:Request){const auth=await authenticated("notification-read",30);if("response" in auth)return auth.response;const parsed=input.safeParse(await request.json());if(!parsed.success)return NextResponse.json({error:"Invalid notification"},{status:400});const error=await execute(parsed.data.id?"UPDATE notifications SET read_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND id = ?":"UPDATE notifications SET read_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND read_at IS NULL",parsed.data.id?[auth.user.id,parsed.data.id]:[auth.user.id]).then(()=>null,(e:unknown)=>e);if(error)return NextResponse.json({error:"Could not update notification"},{status:500});return NextResponse.json({ok:true});}
