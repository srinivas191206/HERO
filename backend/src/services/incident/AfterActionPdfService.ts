import db from '../../config/db';

export interface AfterActionIncidentRow {
  id: string;
  referenceNumber: string | null;
  title: string;
  category: string | null;
  incidentType: string | null;
  priority: string;
  status: string;
  lifecycleState: string | null;
  policeStationName: string | null;
  cityName: string | null;
  timestamp: number;
  resolvedAt: number | null;
  closedAt: number | null;
  firstAssignedAt: number | null;
  firstOnSceneAt: number | null;
  firstAcknowledgedAt: number | null;
}

export interface AfterActionReportOptions {
  scopeTitle: string;
  districtId: string;
  cityId?: string | null;
  policeStationId?: string | null;
  fromTs?: number;
  toTs?: number;
  generatedByName: string;
  generatedByRole: string;
}

function pdfEscape(input: string): string {
  // Replace non-printable/non-ASCII chars so built-in Helvetica never breaks
  const ascii = input
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function truncate(str: string, maxLen: number): string {
  if (str.length <= maxLen) return str;
  return str.slice(0, Math.max(1, maxLen - 3)) + '...';
}

function formatDurationMin(startMs: number, endMs: number | null): string {
  if (!endMs || !Number.isFinite(endMs) || endMs < startMs) return 'N/A';
  const mins = (endMs - startMs) / 60000;
  if (mins < 1) return `${Math.max(1, Math.round((endMs - startMs) / 1000))}s`;
  if (mins < 60) return `${mins.toFixed(1)}m`;
  return `${(mins / 60).toFixed(1)}h`;
}

function formatDateUtc(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

/**
 * Pure TypeScript zero-dependency PDF-1.4 document builder.
 * Uses built-in Type1 Helvetica / Helvetica-Bold fonts and exact xref byte offsets.
 */
function buildPdfFromPageStreams(pageStreams: string[]): Buffer {
  // Object map:
  // 1 = Catalog
  // 2 = Pages
  // 3 = Font Helvetica
  // 4 = Font Helvetica-Bold
  // For each page i: Page obj = 5 + i*2, Content obj = 6 + i*2
  const objects: string[] = [];
  const pageObjIds: number[] = [];

  for (let i = 0; i < pageStreams.length; i++) {
    pageObjIds.push(5 + i * 2);
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`
  );
  objects.push(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);
  objects.push(`4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);

  for (let i = 0; i < pageStreams.length; i++) {
    const pageId = 5 + i * 2;
    const contentId = 6 + i * 2;
    const stream = pageStreams[i];
    const byteLen = Buffer.byteLength(stream, 'utf8');
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${byteLen} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  }

  let body = '%PDF-1.4\n';
  const offsets: number[] = [0]; // object 0 unused

  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }

  const xrefOffset = Buffer.byteLength(body, 'utf8');
  let xref = `xref\n0 ${objects.length + 1}\n`;
  xref += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }

  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body + xref + trailer, 'utf8');
}

export class AfterActionPdfService {
  static queryIncidents(opts: AfterActionReportOptions): AfterActionIncidentRow[] {
    const conds: string[] = ['i.district_id = ?'];
    const params: any[] = [opts.districtId];

    if (opts.cityId) {
      conds.push('(i.city_id = ? OR ps.city_id = ?)');
      params.push(opts.cityId, opts.cityId);
    }
    if (opts.policeStationId) {
      conds.push('i.police_station_id = ?');
      params.push(opts.policeStationId);
    }
    if (opts.fromTs && Number.isFinite(opts.fromTs)) {
      conds.push('i.timestamp >= ?');
      params.push(opts.fromTs);
    }
    if (opts.toTs && Number.isFinite(opts.toTs)) {
      conds.push('i.timestamp <= ?');
      params.push(opts.toTs);
    }

    return db
      .prepare(
        `
        SELECT
          i.id,
          i.reference_number as referenceNumber,
          i.title,
          i.category,
          i.incident_type as incidentType,
          i.priority,
          i.status,
          i.lifecycle_state as lifecycleState,
          ps.name as policeStationName,
          c.name as cityName,
          i.timestamp,
          i.resolved_at as resolvedAt,
          i.closed_at as closedAt,
          (SELECT MIN(da.assigned_at) FROM dispatch_assignments da WHERE da.incident_id = i.id AND da.status != 'cancelled') as firstAssignedAt,
          (SELECT MIN(da.on_scene_at) FROM dispatch_assignments da WHERE da.incident_id = i.id AND da.status != 'cancelled') as firstOnSceneAt,
          (SELECT MIN(da.acknowledged_at) FROM dispatch_assignments da WHERE da.incident_id = i.id AND da.status != 'cancelled') as firstAcknowledgedAt
        FROM incidents i
        LEFT JOIN police_stations ps ON i.police_station_id = ps.id
        LEFT JOIN cities c ON COALESCE(i.city_id, ps.city_id) = c.id
        WHERE ${conds.join(' AND ')}
        ORDER BY i.timestamp DESC
        LIMIT 250
      `
      )
      .all(...params) as AfterActionIncidentRow[];
  }

  static generateAfterActionPdf(opts: AfterActionReportOptions): { buffer: Buffer; incidentCount: number } {
    const rows = this.queryIncidents(opts);
    const total = rows.length;
    const resolvedRows = rows.filter((r) => {
      const state = (r.lifecycleState || r.status || '').toLowerCase();
      return state === 'resolved' || state === 'closed' || Boolean(r.resolvedAt || r.closedAt);
    });
    const activeCount = total - resolvedRows.length;

    const responseMs: number[] = [];
    const resolutionMs: number[] = [];
    for (const r of rows) {
      const respEnd = r.firstOnSceneAt || r.firstAcknowledgedAt || r.firstAssignedAt;
      if (respEnd && respEnd >= r.timestamp) responseMs.push(respEnd - r.timestamp);
      const resEnd = r.resolvedAt || r.closedAt;
      if (resEnd && resEnd >= r.timestamp) resolutionMs.push(resEnd - r.timestamp);
    }

    const avgRespStr =
      responseMs.length > 0
        ? formatDurationMin(0, responseMs.reduce((a, b) => a + b, 0) / responseMs.length)
        : 'N/A';
    const avgResStr =
      resolutionMs.length > 0
        ? formatDurationMin(0, resolutionMs.reduce((a, b) => a + b, 0) / resolutionMs.length)
        : 'N/A';

    const generatedAt = formatDateUtc(Date.now());
    const ROWS_FIRST_PAGE = 26;
    const ROWS_NEXT_PAGE = 34;

    const chunks: AfterActionIncidentRow[][] = [];
    if (rows.length === 0) {
      chunks.push([]);
    } else {
      chunks.push(rows.slice(0, ROWS_FIRST_PAGE));
      let idx = ROWS_FIRST_PAGE;
      while (idx < rows.length) {
        chunks.push(rows.slice(idx, idx + ROWS_NEXT_PAGE));
        idx += ROWS_NEXT_PAGE;
      }
    }

    const pageStreams: string[] = chunks.map((pageRows, pageIdx) => {
      const lines: string[] = [];
      const drawText = (x: number, y: number, text: string, size = 9, bold = false, rgb = '0.06 0.09 0.16') => {
        lines.push(`${rgb} rg BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${pdfEscape(text)}) Tj ET`);
      };
      const drawRect = (x: number, y: number, w: number, h: number, rgb: string) => {
        lines.push(`${rgb} rg ${x} ${y} ${w} ${h} re f`);
      };

      // Top Header Banner
      drawRect(0, 722, 612, 70, '0.04 0.11 0.25');
      drawText(36, 758, 'HERO — AFTER-ACTION INCIDENT REPORT', 15, true, '1 1 1');
      drawText(36, 738, `${opts.scopeTitle} | Generated: ${generatedAt}`, 8.5, false, '0.78 0.86 0.96');
      drawText(495, 738, `Page ${pageIdx + 1} of ${chunks.length}`, 8.5, true, '0.56 0.82 0.98');

      let y = 696;
      if (pageIdx === 0) {
        // KPI Summary Cards
        const kpis = [
          { label: 'TOTAL INCIDENTS', value: String(total) },
          { label: 'RESOLVED / CLOSED', value: String(resolvedRows.length) },
          { label: 'ACTIVE / OPEN', value: String(activeCount) },
          { label: 'AVG RESPONSE', value: avgRespStr },
          { label: 'AVG RESOLUTION', value: avgResStr }
        ];
        const cardW = 104;
        kpis.forEach((k, i) => {
          const cx = 36 + i * (cardW + 5);
          drawRect(cx, y - 34, cardW, 40, '0.94 0.96 0.99');
          lines.push(`0.80 0.85 0.92 RG 0.6 w ${cx} ${y - 34} ${cardW} 40 re S`);
          drawText(cx + 8, y - 6, k.label, 6.5, true, '0.35 0.42 0.52');
          drawText(cx + 8, y - 24, k.value, 13, true, '0.04 0.14 0.32');
        });
        y -= 50;
        drawText(
          36,
          y,
          `Prepared by: ${opts.generatedByName} (${opts.generatedByRole}) | Scope: ${opts.scopeTitle}`,
          8,
          false,
          '0.32 0.39 0.49'
        );
        y -= 18;
      }

      // Table Header
      drawRect(36, y - 4, 540, 18, '0.09 0.25 0.48');
      drawText(42, y + 2, 'REF / ID', 7.5, true, '1 1 1');
      drawText(118, y + 2, 'PRIO', 7.5, true, '1 1 1');
      drawText(152, y + 2, 'INCIDENT / TYPE', 7.5, true, '1 1 1');
      drawText(334, y + 2, 'STATION', 7.5, true, '1 1 1');
      drawText(438, y + 2, 'RESPONSE', 7.5, true, '1 1 1');
      drawText(494, y + 2, 'OUTCOME', 7.5, true, '1 1 1');
      y -= 18;

      if (pageRows.length === 0) {
        drawText(42, y - 10, 'No incidents recorded for the selected scope and date range.', 9, false, '0.4 0.45 0.55');
      } else {
        pageRows.forEach((row, rIdx) => {
          if (rIdx % 2 === 1) {
            drawRect(36, y - 4, 540, 17, '0.96 0.98 1.0');
          }
          const refLabel = truncate(row.referenceNumber || row.id, 13);
          const titleLabel = truncate(row.title || row.incidentType || row.category || 'Incident', 34);
          const stationLabel = truncate(row.policeStationName || row.cityName || 'Unassigned', 19);
          const respEnd = row.firstOnSceneAt || row.firstAcknowledgedAt || row.firstAssignedAt;
          const respLabel = formatDurationMin(row.timestamp, respEnd);
          const outcomeRaw = (row.lifecycleState || row.status || 'Open').replace(/_/g, ' ');
          const outcomeLabel = truncate(outcomeRaw.charAt(0).toUpperCase() + outcomeRaw.slice(1), 15);

          drawText(42, y + 2, refLabel, 7.2, true, '0.09 0.25 0.48');
          drawText(118, y + 2, truncate(row.priority || 'P3', 4), 7.2, true, row.priority === 'P1' ? '0.75 0.1 0.1' : '0.2 0.25 0.33');
          drawText(152, y + 2, titleLabel, 7.2, false);
          drawText(334, y + 2, stationLabel, 7.2, false, '0.25 0.32 0.42');
          drawText(438, y + 2, respLabel, 7.2, true, '0.05 0.42 0.32');
          drawText(494, y + 2, outcomeLabel, 7.2, false, '0.1 0.2 0.35');
          y -= 17;
        });
      }

      // Footer
      drawRect(36, 36, 540, 0.8, '0.80 0.85 0.92');
      drawText(
        36,
        24,
        'HERO — Hybrid Emergency Response & Operations | Official Automated After-Action Export (UTC timestamps)',
        7,
        false,
        '0.45 0.52 0.62'
      );

      return lines.join('\n');
    });

    return {
      buffer: buildPdfFromPageStreams(pageStreams),
      incidentCount: total
    };
  }
}
