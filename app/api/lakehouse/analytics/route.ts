import { NextResponse } from 'next/server';
import { getLakehouseConfigSummary, queryLakehouseAnalytics } from '@/lib/bigqueryLakehouse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const summary = getLakehouseConfigSummary();
  if (!summary.configured) {
    return NextResponse.json(
      {
        error:
          'Chưa cấu hình Service Account cho Google BigQuery (BIGQUERY_SERVICE_ACCOUNT, FIREBASE_SERVICE_ACCOUNT hoặc securekey.json).',
        projectId: summary.projectId,
        datasetId: summary.datasetId,
      },
      { status: 503 }
    );
  }

  try {
    const analytics = await queryLakehouseAnalytics();
    return NextResponse.json(analytics, { status: 200 });
  } catch (err: any) {
    const msg = String(err?.message || '');
    const isNotSyncedYet =
      msg.includes('Not found: Dataset') || msg.includes('Not found: Table');
    return NextResponse.json(
      {
        error: isNotSyncedYet
          ? 'Dataset hoặc bảng BigQuery chưa được tạo. Hãy gọi POST /api/lakehouse/sync trước để đồng bộ dữ liệu.'
          : msg || 'Không thể chạy truy vấn phân tích trên Google BigQuery.',
        projectId: summary.projectId,
        datasetId: summary.datasetId,
      },
      { status: isNotSyncedYet ? 400 : 500 }
    );
  }
}
