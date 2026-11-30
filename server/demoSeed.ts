import fs from 'fs';
import {
  DEMO_DB_FILE,
  ensureDemoRetailSqlite,
  executeSql,
  newId,
  queryAll,
  safeResolveUploadPath,
} from './db/store.ts';
import { parseCsvText, profileDataset } from './agents/cleaningAgent.ts';
import { introspectSqliteSchema } from './agents/sqlAgent.ts';
import { chunkDocumentText, extractDocumentText } from './agents/ragAgent.ts';

const SAMPLE_MESSY_CSV = `order_id,order_date,region,category,product,units_sold,unit_price,revenue,customer_segment
1001,2026-01-05,North America,Software,Pulse Analytics Pro,2,$899.00,1798.00,Enterprise
1002,2026-01-12, Europe ,Hardware,Atlas Sensor Hub,3,249.00,747.00,Mid-Market
1002,2026-01-12, Europe ,Hardware,Atlas Sensor Hub,3,249.00,747.00,Mid-Market
1003,2026/01/19,Asia Pacific,Software,Vector Telemetry Suite,4,499.00,1996.00,Enterprise
1004,2026-02-04,North America,Accessories,Thermal Probe Kit,,79.00,395.00,SMB
1005,2026-02-11,Latin America,Hardware,Edge Gateway Mini,2,179.00,358.00,
1006,2026-02-22,Europe,Software,Pulse Analytics Pro,5,899.00,4495.00,Enterprise
1007,2026-03-03,North America,Hardware,Atlas Sensor Hub,1,249.00,249.00,SMB
1008,2026-03-14,Asia Pacific,Software,Vector Telemetry Suite,6,499.00,,Enterprise
1009,2026-03-21,EMEA,Accessories,Thermal Probe Kit,4,79.00,316.00,Mid-Market
1010,2026-04-02,North America,Software,Pulse Analytics Pro,45,899.00,40455.00,Enterprise
1011,2026-04-15,Europe,Hardware,Edge Gateway Mini,3,179.00,537.00,Mid-Market
1011,2026-04-15,Europe,Hardware,Edge Gateway Mini,3,179.00,537.00,Mid-Market
1012,2026-04-28,North America,Software,Vector Telemetry Suite,2,499.00,998.00,Enterprise
1013,2026-05-09,Asia Pacific,Hardware,Atlas Sensor Hub,4,249.00,996.00,Mid-Market
1014,2026-05-18,Latin America,Accessories,Thermal Probe Kit,5,79.00,395.00,SMB
1015,2026-06-01,Europe,Software,Pulse Analytics Pro,3,899.00,2697.00,Enterprise
1016,2026-06-14,North America,Hardware,Edge Gateway Mini,,179.00,716.00,Mid-Market
`;

const SAMPLE_MONTHLY_CSV = `month,region,revenue,orders,avg_order_value,churn_rate
2026-01,North America,18400,24,766.67,2.1
2026-01,Europe,12300,19,647.37,2.4
2026-02,North America,21200,28,757.14,1.9
2026-02,Europe,14100,21,671.43,2.2
2026-03,North America,24800,31,800.00,1.8
2026-03,Europe,15900,23,691.30,2.0
2026-04,North America,27100,34,797.06,1.7
2026-04,Europe,17400,25,696.00,1.9
2026-05,North America,29600,37,800.00,1.6
2026-05,Europe,19200,27,711.11,1.8
2026-06,North America,33400,41,814.63,1.5
2026-06,Europe,21500,30,716.67,1.7
`;

function buildMinimalPdfBuffer(pages: string[][]): Buffer {
  const escapePdf = (s: string) =>
    s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  // Object 1: Catalog, Object 2: Pages, Object 3: Helvetica Font, then per page (Page obj + Content obj)
  const pageCount = pages.length;
  const pageObjNumbers: number[] = [];
  const dynamicObjects: string[] = [];
  let nextObjNum = 4;

  for (let p = 0; p < pageCount; p++) {
    const pageObjNum = nextObjNum++;
    const contentObjNum = nextObjNum++;
    pageObjNumbers.push(pageObjNum);

    const textOps = pages[p]
      .map((line, i) => `BT /F1 11 Tf 48 ${750 - i * 18} Td (${escapePdf(line)}) Tj ET`)
      .join('\n');

    dynamicObjects.push(
      `${pageObjNum} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentObjNum} 0 R /Resources << /Font << /F1 3 0 R >> >> >> endobj`
    );
    dynamicObjects.push(
      `${contentObjNum} 0 obj << /Length ${Buffer.byteLength(textOps, 'utf8')} >> stream\n${textOps}\nendstream endobj`
    );
  }

  const objects: string[] = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    `2 0 obj << /Type /Pages /Kids [${pageObjNumbers.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageCount} >> endobj`,
    '3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    ...dynamicObjects,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj + '\n';
  }
  const xrefStart = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

export async function seedDemoWorkspaceForUser(userId: string): Promise<void> {
  const existingDatasets = queryAll<{ id: string }>(
    'SELECT id FROM datasets WHERE user_id = ? LIMIT 1',
    [userId]
  );
  if (existingDatasets.length > 0) return;

  const now = new Date().toISOString();

  // 1. Seed messy CSV
  const messyId = newId('ds');
  const messyPath = safeResolveUploadPath(`${messyId}_sample_sales_messy.csv`);
  fs.writeFileSync(messyPath, SAMPLE_MESSY_CSV, 'utf-8');
  const messyParsed = parseCsvText(SAMPLE_MESSY_CSV);
  const messyProfile = profileDataset(messyParsed.headers, messyParsed.rows);
  executeSql(
    `INSERT INTO datasets (id, user_id, name, original_filename, storage_path, row_count, col_count, columns_json, profile_json, is_demo, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      messyId,
      userId,
      'Sample Sales Orders (Messy Demo)',
      'sample_sales_messy.csv',
      messyPath,
      messyProfile.rowCount,
      messyProfile.colCount,
      JSON.stringify(messyParsed.headers),
      JSON.stringify(messyProfile),
      1,
      now,
      now,
    ]
  );

  // 2. Seed clean monthly metrics CSV
  const cleanId = newId('ds');
  const cleanPath = safeResolveUploadPath(`${cleanId}_sample_monthly_metrics.csv`);
  fs.writeFileSync(cleanPath, SAMPLE_MONTHLY_CSV, 'utf-8');
  const cleanParsed = parseCsvText(SAMPLE_MONTHLY_CSV);
  const cleanProfile = profileDataset(cleanParsed.headers, cleanParsed.rows);
  executeSql(
    `INSERT INTO datasets (id, user_id, name, original_filename, storage_path, row_count, col_count, columns_json, profile_json, is_demo, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      cleanId,
      userId,
      'Sample Monthly Revenue & Churn (Demo)',
      'sample_monthly_metrics.csv',
      cleanPath,
      cleanProfile.rowCount,
      cleanProfile.colCount,
      JSON.stringify(cleanParsed.headers),
      JSON.stringify(cleanProfile),
      1,
      now,
      now,
    ]
  );

  // 3. Seed Northwind Retail SQLite DB connection
  await ensureDemoRetailSqlite();
  const schema = await introspectSqliteSchema(DEMO_DB_FILE);
  executeSql(
    `INSERT INTO db_connections (id, user_id, name, db_type, sqlite_path, read_only, schema_json, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      newId('db'),
      userId,
      'Northwind Retail Analytics (Demo SQLite)',
      'sqlite',
      DEMO_DB_FILE,
      1,
      JSON.stringify(schema),
      1,
      now,
    ]
  );

  // 4. Seed real 3-page PDF sample report
  const docId = newId('doc');
  const pdfPath = safeResolveUploadPath(`${docId}_Q2_Operations_Brief.pdf`);
  const pdfPages: string[][] = [
    [
      'DataMind Sample Document - H1 2026 Operations & Revenue Brief (Demo)',
      'Page 1: Executive Overview & Regional Growth',
      'During H1 2026, North America revenue grew from $18,400 in January to $33,400 in June,',
      'representing an 81.5% expansion driven primarily by Pulse Analytics Pro enterprise seats.',
      'Europe revenue expanded from $12,300 to $21,500 across the same six-month window.',
      'Combined monthly order count across both flagship territories rose from 43 orders in January to 71 in June.',
    ],
    [
      'Page 2: Product Line Performance & Pricing',
      'Pulse Analytics Pro ($899 unit price) generated the highest gross order volume among Enterprise accounts.',
      'Vector Telemetry Suite ($499 unit price) maintained strong adoption in Mid-Market deployments.',
      'Hardware lines including Atlas Sensor Hub ($249) and Edge Gateway Mini ($179) saw steady attachment.',
      'Average order value in North America stabilized around $800 per transaction during Q2 2026.',
    ],
    [
      'Page 3: Customer Retention, Data Quality Risks & H2 Priorities',
      'Monthly churn declined steadily from 2.1% in January to 1.5% in June in North America,',
      'and improved from 2.4% to 1.7% in Europe following automated onboarding alerts.',
      'Key operational audit findings flagged duplicate order entries and missing unit quantities in raw',
      'CSV exports prior to automated DataMind cleaning pipelines.',
      'H2 Priorities: Standardize regional naming conventions, enforce read-only SQL reporting views,',
      'and automate weekly anomaly checks for orders exceeding 1.5x interquartile range thresholds.',
    ],
  ];
  fs.writeFileSync(pdfPath, buildMinimalPdfBuffer(pdfPages));
  const extracted = await extractDocumentText(pdfPath, 'Q2_Operations_Brief.pdf');
  const chunks = chunkDocumentText(
    extracted.text,
    extracted.pageCount,
    850,
    150,
    extracted.pages
  );
  executeSql(
    `INSERT INTO documents (id, user_id, name, original_filename, storage_path, page_count, char_count, full_text, chunks_json, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      docId,
      userId,
      'H1 2026 Operations & Revenue Brief (Demo PDF)',
      'Q2_Operations_Brief.pdf',
      pdfPath,
      extracted.pageCount,
      extracted.text.length,
      extracted.text,
      JSON.stringify(chunks),
      1,
      now,
    ]
  );
}
