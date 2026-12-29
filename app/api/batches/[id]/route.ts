import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/api";
import { updateStockBatchServer } from "@/lib/services/server/batchMutationService";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireSession({ permission: "labels" });
  if (auth.error) return auth.error;

  try {
    const { id } = await context.params;
    const body = await request.json();
    const result = await updateStockBatchServer(id, body, {
      isDeveloper: auth.session.is_developer,
    });
    return NextResponse.json(result, { status: result.success ? 200 : 400 });
  } catch (err) {
    console.error("Update batch error:", err);
    return NextResponse.json(
      {
        success: false,
        message: err instanceof Error ? err.message : "Failed to update batch.",
      },
      { status: 500 }
    );
  }
}
