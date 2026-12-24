import { sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  // The game itself needs no database, so only connect when one is configured.
  if (!process.env.DATABASE_URL) return Response.json({ ok: true, db: "not configured" });
  try {
    const { db } = await import("@/db");
    await db.execute(sql`select 1`);
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 500 });
  }
}
