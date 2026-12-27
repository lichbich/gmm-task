import { NextResponse } from 'next/server';
import { getLakehouseStatus } from '@/lib/bigqueryLakehouse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const status = await getLakehouseStatus();
    return NextResponse.json(status, { status: 200 });
  } catch (err: any) {
    return NextResponse.json(
      {
        configured: false,
        connected: false,
        error: err?.message || 'Lỗi kiểm tra trạng thái Google BigQuery Lakehouse.',
      },
      { status: 500 }
    );
  }
}
