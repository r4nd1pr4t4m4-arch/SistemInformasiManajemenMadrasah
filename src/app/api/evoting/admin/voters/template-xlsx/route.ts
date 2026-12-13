import { NextResponse } from 'next/server';
import { requireEvotingApiAccess } from '@/lib/evoting/access';
import { buildVoterImportTemplateXlsxBuffer } from '@/lib/evoting/xlsx-export';

export async function GET() {
  const { errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const buffer = buildVoterImportTemplateXlsxBuffer();
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="template-import-pemilih-evoting.xlsx"',
      'Cache-Control': 'no-store',
    },
  });
}
