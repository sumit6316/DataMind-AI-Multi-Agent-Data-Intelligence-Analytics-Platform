import fs from 'fs';
import { CapabilityUnavailable, currentProviderSignal, observeProviders } from '../providers/providerGateway.ts';
import { isPythonClassifierConfigured } from '../providers/classifierEndpoint.ts';
import { getAiHealth } from '../providers/healthCheck.ts';
import { createHash } from 'node:crypto';
import {generateVideo, imageCodec} from '../providers/videoProvider.ts';
import {getMediaReadiness} from '../providers/mediaReadiness.ts';
import express from 'express';
import multer from 'multer';
import {
  AuthenticatedRequest,
  handleDemoLogin,
  handleLogin,
  handleLogout,
  handleMe,
  handleRegister,
  handleUpdateProfile,
  requireAuth,
} from '../auth.ts';
import {
  ChatMessageRecord,
  ChatSessionRecord,
  DatasetRecord,
  DbConnectionRecord,
  DocumentRecord,
  executeSql,
  getStorageBackend,
  documentFile, connectionFile, datasetFile, cleanedDatasetFilename,
  newId,
  queryAll,
  queryOne,
  safeResolveUploadPath,
  TaskRecord,
} from '../db/store.ts';
import {
  withProviderSignal,
  isGeminiConfigured,
} from '../lib/gemini.ts';
import {
  CleaningOptions,
  recommendCleaningPlan,
} from '../agents/cleaningAgent.ts';
import {
  ChartConfig,
  generateChartFromPrompt,
} from '../agents/visualizationAgent.ts';
import {
  executeReadOnlySqlite,
  generateSqlFromNaturalLanguage,
  TableSchema,
  validateReadOnlySql,
} from '../agents/sqlAgent.ts';
import {
  answerDocumentQuestion,
  chunkDocumentText,
  DocumentChunk,
  embedDocumentChunks,
  embeddingCoverage,
  explainSelectedText,
  extractDocumentText,
  generateDocumentQuestions,
  documentSource,
  summarizeDocument,
  translateDocumentExcerpt,
} from '../agents/ragAgent.ts';
import { runOrchestrator } from '../agents/orchestrator.ts';
import { reviewSql } from '../agents/sqlReview.ts';
import { seedDemoWorkspaceForUser } from '../demoSeed.ts';
import { runDatasetJob } from '../lib/datasetJobs.ts';
import { datasetsWithProfiles, datasetWithProfile, usesLegacyProfile } from '../lib/datasetProfiles.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});

async function runDocumentTask<T>(doc: DocumentRecord, action: string, work: () => Promise<T>, input: Record<string,unknown> = {}) {
  const taskId = newId('task');
  executeSql('INSERT INTO tasks (id,user_id,agent_type,title,status,input_json,created_at) VALUES (?,?,?,?,?,?,?)',
    [taskId,doc.user_id,'rag',action+' · '+doc.name,'running',JSON.stringify({documentId:doc.id,...input}),new Date().toISOString()]);
  try {
    const result = await work();
    currentProviderSignal()?.throwIfAborted();
    const available = queryOne('SELECT id FROM documents WHERE id=? AND user_id=?',[doc.id,doc.user_id]);
    if (!available) throw new Error('The document was removed during processing.');
    const output = typeof result === 'string' ? {characters:result.length} : Array.isArray(result) ? {items:result.length} :
      result && typeof result === 'object' && 'citations' in result && Array.isArray(result.citations) ? {citations:result.citations.length} : {};
    executeSql('UPDATE tasks SET status=?,output_json=?,completed_at=? WHERE id=?',['completed',JSON.stringify(output),new Date().toISOString(),taskId]);
    return result;
  } catch (error) {
    const cancelled = currentProviderSignal()?.aborted;
    const reason = cancelled ? 'Request cancelled.' : error instanceof Error ? error.message : 'Document operation failed.';
    executeSql('UPDATE tasks SET status=?,error_message=?,completed_at=? WHERE id=?',
      [cancelled ? 'cancelled' : 'failed',reason,new Date().toISOString(),taskId]);
    throw error;
  }
}

function selectedChartFile(dataset: DatasetRecord, useCleaned?: boolean) {
  if (useCleaned === true) return datasetFile(dataset, 'cleaned');
  if (useCleaned === false) return datasetFile(dataset);
  return datasetFile(dataset, 'cleaned') ?? datasetFile(dataset);
}

function cleanedVersion(dataset: DatasetRecord, available = Boolean(datasetFile(dataset,'cleaned'))) {
  return {
    hasCleaned: available,
    cleanedUnavailable: Boolean(dataset.cleaned_storage_path) && !available,
    qualityReport: available && dataset.quality_report_json ? JSON.parse(dataset.quality_report_json) : null,
  };
}

export function createApiRouter() {
  const router = express.Router();

  router.use((_req,res,next) => {
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    withProviderSignal(controller.signal, () => observeProviders((id, capability) => {
      if (!res.headersSent && !res.destroyed) {
        res.set('X-DataMind-Provider', id);
        res.set('X-DataMind-Capability', capability);
      }
    },next));
  });

  // Health & capabilities
  router.get('/health', async (_req, res, next) => {
    try {
    res.json({
      status: 'ok',
      ai: await getAiHealth(),
      geminiConfigured: isGeminiConfigured(),
      storageBackend: getStorageBackend(),
      pythonServiceConfigured: isPythonClassifierConfigured(),
    });
    } catch (error) { next(error); }
  });

  // Public contact endpoint
  router.post('/contact', (req, res) => {
    const { name, email, subject, message } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      typeof email !== 'string' ||
      typeof message !== 'string' ||
      !name.trim() ||
      !email.includes('@') ||
      message.trim().length < 5
    ) {
      res.status(400).json({ error: 'Please complete name, valid email, and message (5+ chars).' });
      return;
    }
    const id = newId('msg');
    executeSql(
      'INSERT INTO contact_messages (id, name, email, subject, message, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [
        id,
        name.trim(),
        email.trim(),
        typeof subject === 'string' && subject.trim() ? subject.trim() : 'General Inquiry',
        message.trim(),
        new Date().toISOString(),
      ]
    );
    res.status(201).json({ ok: true, id });
  });

  // Auth endpoints
  router.post('/auth/register', handleRegister);
  router.post('/auth/login', handleLogin);
  router.post('/auth/demo', handleDemoLogin);
  router.post('/auth/logout', requireAuth, handleLogout);
  router.get('/auth/me', requireAuth, handleMe);
  router.patch('/auth/profile', requireAuth, handleUpdateProfile);

  // Protect all workspace endpoints below
  router.use(requireAuth);

  // Seed sample demo data into current user's workspace if requested
  router.post('/demo/seed', async (req: AuthenticatedRequest, res) => {
    if (!req.user?.isDemo) {
      res.status(403).json({ error: 'Open the demo workspace from the welcome screen to use sample assets.' });
      return;
    }
    try {
      await seedDemoWorkspaceForUser(req.user!.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sample data' });
    }
  });

  // Dashboard Overview
  router.get('/overview', async (req: AuthenticatedRequest, res, next) => {
    try {
      const uid = req.user!.id;
      const datasets = await datasetsWithProfiles(uid, 'created_at');
      const documents = queryAll<DocumentRecord>(
        'SELECT id, name, page_count, char_count, summary, is_demo, created_at FROM documents WHERE user_id = ? ORDER BY created_at DESC',
        [uid]
      );
      const connections = queryAll<DbConnectionRecord>(
        'SELECT id, name, db_type, read_only, is_demo, created_at FROM db_connections WHERE user_id = ? ORDER BY created_at DESC',
        [uid]
      );
      const tasks = queryAll<TaskRecord>(
        'SELECT id, agent_type, title, status, error_message, created_at, completed_at FROM tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT 12',
        [uid]
      );

      let totalCellsAll = 0;
      let totalRowsAll = 0;
      let totalMissingAll = 0;
      let totalDuplicatesAll = 0;
      let totalOutlierFlags = 0;

      const parsedDatasets = datasets.map((d) => {
        const profile = JSON.parse(d.profile_json);
        const cleaned = cleanedVersion(d);
        const activeProfile = cleaned.qualityReport?.afterProfile ?? profile;
        const rowCount = Number(activeProfile?.rowCount ?? d.row_count ?? 0);
        const colCount = Number(activeProfile?.colCount ?? d.col_count ?? 0);
        const totalCells = Math.max(1, rowCount * colCount);
        const missingCells = Number(activeProfile?.totalMissingCells ?? 0);
        const duplicateRows = Number(activeProfile?.duplicateRowCount ?? 0);
        const outlierFlags = (activeProfile?.columns ?? []).reduce(
          (sum: number, column: { outlierCount?: number }) => sum + (column.outlierCount ?? 0), 0
        );
        const missingPct = Number(((missingCells / totalCells) * 100).toFixed(1));
        const duplicatePct = Number(
          ((duplicateRows / Math.max(1, rowCount)) * 100).toFixed(1)
        );

        totalCellsAll += rowCount * colCount;
        totalRowsAll += rowCount;
        totalMissingAll += missingCells;
        totalDuplicatesAll += duplicateRows;
        totalOutlierFlags += outlierFlags;

        return {
          id: d.id,
          name: d.name,
          originalFilename: d.original_filename,
          rowCount,
          colCount,
          qualityScore: Math.max(0, Math.min(100, Math.round((100 - missingPct) - (rowCount ? 25 * duplicateRows / rowCount : 0)))),
          completenessPct: activeProfile.completenessPct,
          missingCells,
          outlierFlags,
          duplicateRows,
          missingPct,
          duplicatePct,
          isCleaned: Boolean(cleaned.qualityReport?.afterProfile),
          cleanedUnavailable: cleaned.cleanedUnavailable,
          isDemo: Boolean(d.is_demo),
          createdAt: d.created_at,
          updatedAt: d.updated_at,
        };
      });

      const avgQuality =
        parsedDatasets.length > 0
          ? Math.round(
              parsedDatasets.reduce((sum, d) => sum + d.qualityScore, 0) / parsedDatasets.length
            )
          : 0;

      const overallMissingPct =
        totalCellsAll > 0
          ? Number(((totalMissingAll / totalCellsAll) * 100).toFixed(1))
          : 0;
      const overallDuplicatePct =
        totalRowsAll > 0
          ? Number(((totalDuplicatesAll / totalRowsAll) * 100).toFixed(1))
          : 0;
      const overallCleanPct =
        totalCellsAll > 0
          ? Number((100 * (1 - totalMissingAll / totalCellsAll)).toFixed(1))
          : 0;

      res.json({
        summary: {
          cachedProfiles: datasets.filter(usesLegacyProfile).length,
          totalDatasets: parsedDatasets.length,
          totalDocuments: documents.length,
          totalConnections: connections.length,
          totalTasks: queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM tasks WHERE user_id = ?', [uid])?.count ?? 0,
          avgQualityScore: avgQuality,
          totalCells: totalCellsAll,
          totalRows: totalRowsAll,
          totalMissingCells: totalMissingAll,
          totalDuplicateRows: totalDuplicatesAll,
          totalOutlierFlags,
          missingPct: overallMissingPct,
          duplicatePct: overallDuplicatePct,
          cleanPct: overallCleanPct,
          geminiConfigured: isGeminiConfigured(),
        },
        datasets: parsedDatasets,
        documents: documents.map((doc) => ({
          id: doc.id,
          name: doc.name,
          pageCount: doc.page_count,
          charCount: doc.char_count,
          hasSummary: Boolean(doc.summary),
          isDemo: Boolean(doc.is_demo),
          createdAt: doc.created_at,
        })),
        connections: connections.map((c) => ({
          id: c.id,
          name: c.name,
          dbType: c.db_type,
          readOnly: Boolean(c.read_only),
          isDemo: Boolean(c.is_demo),
          createdAt: c.created_at,
        })),
        recentTasks: tasks,
      });
    } catch (error) { next(error); }
  });

  // ==========================================
  // DATA CLEANING AGENT & DATASETS
  // ==========================================
  router.get('/datasets', async (req: AuthenticatedRequest, res, next) => {
    try {
      const rows = await datasetsWithProfiles(req.user!.id, 'updated_at');
      res.json({
        datasets: rows.map((d) => ({
          id: d.id,
          name: d.name,
          originalFilename: d.original_filename,
          rowCount: d.row_count,
          colCount: d.col_count,
          columns: JSON.parse(d.columns_json),
          profile: JSON.parse(d.profile_json),
          profileIsCached: usesLegacyProfile(d),
          ...cleanedVersion(d),
          isDemo: Boolean(d.is_demo),
          createdAt: d.created_at,
          updatedAt: d.updated_at,
        })),
      });
    } catch (error) { next(error); }
  });

  router.post(
    '/datasets/upload',
    upload.single('file'),
    async (req: AuthenticatedRequest, res) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: 'Please upload a CSV file.' });
          return;
        }
        const originalName = req.file.originalname || 'dataset.csv';
        if (!originalName.toLowerCase().endsWith('.csv')) {
          res.status(400).json({ error: 'Only .csv files are supported for dataset upload.' });
          return;
        }
        const csvText = req.file.buffer.toString('utf-8');
        const { headers, profile, preview } = await runDatasetJob({ op:'profile', csv:csvText });

        const dsId = newId('ds');
        const storagePath = safeResolveUploadPath(`${dsId}_${originalName}`);
        fs.writeFileSync(storagePath, csvText, {encoding:'utf-8',flag:'wx'});

        const now = new Date().toISOString();
        const displayName =
          typeof req.body?.name === 'string' && req.body.name.trim()
            ? req.body.name.trim()
            : originalName.replace(/\.csv$/i, '');

        executeSql(
          `INSERT INTO datasets (id, user_id, name, original_filename, storage_path, row_count, col_count, columns_json, profile_json, is_demo, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            dsId,
            req.user!.id,
            displayName,
            originalName,
            storagePath,
            profile.rowCount,
            profile.colCount,
            JSON.stringify(headers),
            JSON.stringify(profile),
            0,
            now,
            now,
          ]
        );

        res.status(201).json({
          dataset: {
            id: dsId,
            name: displayName,
            originalFilename: originalName,
            rowCount: profile.rowCount,
            colCount: profile.colCount,
            columns: headers,
            profile,
            preview,
            hasCleaned: false,
            isDemo: false,
            createdAt: now,
          },
        });
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
      }
    }
  );

  router.get('/datasets/:id', async (req: AuthenticatedRequest, res, next) => {
    try {
      const ds = await datasetWithProfile(req.user!.id, req.params.id);
      if (!ds) {
        res.status(404).json({ error: 'Dataset not found.' });
        return;
      }

      const originalPath = datasetFile(ds);
      const cleanedPath = datasetFile(ds,'cleaned');
      if (!originalPath) return void res.status(409).json({error:'The original CSV is unavailable. Re-import its source file to continue.'});
      let originalPreview, cleanedPreview;
      try {
        [originalPreview,cleanedPreview] = await Promise.all([
          runDatasetJob({op:'preview',path:originalPath}),
          cleanedPath ? runDatasetJob({op:'preview',path:cleanedPath}).catch(error => {
            if (!datasetFile(ds,'cleaned')) return null;
            throw error;
          }) : null,
        ]);
      } catch {
        return void res.status(409).json({error:'A stored CSV could not be read. Re-import its original file to continue.'});
      }

      res.json({
        dataset: {
          id: ds.id,
          name: ds.name,
          originalFilename: ds.original_filename,
          rowCount: ds.row_count,
          colCount: ds.col_count,
          columns: JSON.parse(ds.columns_json),
          profile: JSON.parse(ds.profile_json),
          profileIsCached: usesLegacyProfile(ds),
          ...cleanedVersion(ds, Boolean(cleanedPreview)),
          isDemo: Boolean(ds.is_demo),
          originalPreview: originalPreview.rows,
          cleanedPreview: cleanedPreview?.rows ?? null,
        },
      });
    } catch (error) { next(error); }
  });

  router.post('/datasets/:id/recommend', async (req: AuthenticatedRequest, res) => {
    const ds = queryOne<DatasetRecord>(
      'SELECT * FROM datasets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    try {
      const profile = JSON.parse(ds.profile_json);
      const recommendation = await recommendCleaningPlan(profile);
      res.json(recommendation);
    } catch (err) {
      res.status(err instanceof CapabilityUnavailable ? err.status : 500).json({
        error: err instanceof Error ? err.message : 'Unable to generate AI recommendations',
      });
    }
  });

  router.post('/datasets/:id/clean-preview', async (req: AuthenticatedRequest, res) => {
    const ds = queryOne<DatasetRecord>('SELECT * FROM datasets WHERE id = ? AND user_id = ?', [req.params.id, req.user!.id]);
    const source = ds && datasetFile(ds);
    if (!ds || !source) return void res.status(404).json({error: 'Dataset file unavailable.'});
    try {
      const { cleanedCsv, ...preview } = await runDatasetJob({op:'clean',path:source,options:req.body});
      res.json(preview);
    } catch (error) {
      res.status(400).json({error: error instanceof Error ? error.message : 'Check the cleaning rules.'});
    }
  });

  const pendingCleans = new Set<string>();
  router.post('/datasets/:id/clean', async (req: AuthenticatedRequest, res) => {
    const ds = queryOne<DatasetRecord>(
      'SELECT * FROM datasets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    const source = ds && datasetFile(ds);
    if (!ds || !source) {
      res.status(404).json({ error: 'Dataset file not found.' });
      return;
    }

    if (pendingCleans.has(ds.id)) return void res.status(409).json({error:'This dataset is being cleaned. Wait for the current run to finish.'});
    const options: CleaningOptions = {
      missingStrategy: req.body?.missingStrategy ?? 'fill_median',
      columnStrategies: req.body?.columnStrategies ?? undefined,
      customConstant: req.body?.customConstant ?? undefined,
      removeDuplicates: req.body?.removeDuplicates !== false,
      trimWhitespace: req.body?.trimWhitespace !== false,
      standardizeTypes: req.body?.standardizeTypes !== false,
      outlierStrategy: req.body?.outlierStrategy ?? 'none',
    };

    const taskId = newId('task');
    const startedAt = new Date().toISOString();
    executeSql(
      'INSERT INTO tasks (id, user_id, agent_type, title, status, input_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        taskId,
        req.user!.id,
        'data_cleaning',
        `Clean ${ds.name}`,
        'running',
        JSON.stringify({datasetId: ds.id, version: 'original', options}),
        startedAt,
      ]
    );

    try {
      pendingCleans.add(ds.id);
      const result = await runDatasetJob({op:'clean',path:source,options});
      if (!queryOne('SELECT id FROM datasets WHERE id = ? AND user_id = ?', [ds.id, req.user!.id])) throw new Error('The source dataset was removed during processing.');
      const cleanedPath = safeResolveUploadPath(cleanedDatasetFilename(ds));
      const staging = safeResolveUploadPath(newId('staging') + '.csv');
      fs.writeFileSync(staging, result.cleanedCsv, {encoding:'utf-8',flag:'wx'});
      try {
        fs.renameSync(staging,cleanedPath);
      } finally {
        fs.rmSync(staging,{force:true});
      }

      const report = {
        changes: result.changes,
        changedCellCount: result.changedCellCount,
        removedRowCount: result.removedRowCount,
        beforeProfile: result.beforeProfile,
        afterProfile: result.afterProfile,
        operationsApplied: result.operationsApplied,
      };
      const now = new Date().toISOString();
      executeSql(
        'UPDATE datasets SET cleaned_storage_path = ?, quality_report_json = ?, updated_at = ? WHERE id = ? AND user_id = ?',
        [cleanedPath, JSON.stringify(report), now, ds.id, req.user!.id]
      );

      executeSql(
        'UPDATE tasks SET status = ?, output_json = ?, completed_at = ? WHERE id = ?',
        [
          'completed',
          JSON.stringify({
            beforeQuality: result.beforeProfile.qualityScore,
            afterQuality: result.afterProfile.qualityScore,
            operationsApplied: result.operationsApplied,
          }),
          now,
          taskId,
        ]
      );

      res.json({
        taskId,
        beforeProfile: result.beforeProfile,
        afterProfile: result.afterProfile,
        operationsApplied: result.operationsApplied,
        previewOriginal: result.previewOriginal,
        previewCleaned: result.previewCleaned,
      });
    } catch (err) {
      executeSql(
        'UPDATE tasks SET status = ?, error_message = ?, completed_at = ? WHERE id = ?',
        ['failed', err instanceof Error ? err.message : 'Cleaning failed', new Date().toISOString(), taskId]
      );
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cleaning failed' });
    } finally { pendingCleans.delete(ds.id); }
  });

  router.get('/datasets/:id/download', (req: AuthenticatedRequest, res) => {
    const ds = queryOne<DatasetRecord>(
      'SELECT * FROM datasets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    const requestedVersion = String(req.query.version || '').toLowerCase();
    const cleaned = requestedVersion === 'original' ? null : datasetFile(ds,'cleaned');
    if (requestedVersion === 'cleaned' && !cleaned) {
      res.status(400).json({ error: 'The cleaned CSV is unavailable. Run data cleaning to create it.' });
      return;
    }

    const useCleaned = Boolean(cleaned);
    const targetPath = cleaned ?? datasetFile(ds);
    if (!targetPath) {
      res.status(404).json({ error: 'CSV file missing on disk.' });
      return;
    }

    const safeBase = ds.original_filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const ensureCsvExt = safeBase.toLowerCase().endsWith('.csv') ? safeBase : `${safeBase}.csv`;
    const downloadName = useCleaned ? `cleaned_${ensureCsvExt}` : ensureCsvExt;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(fs.readFileSync(targetPath, 'utf-8'));
  });

  router.patch('/datasets/:id', (req: AuthenticatedRequest, res) => {
    const rawName = req.body?.name;
    if (typeof rawName !== 'string' || !rawName.trim()) {
      res.status(400).json({ error: 'Please enter a valid dataset name.' });
      return;
    }
    const cleanName = rawName.trim().slice(0, 120);
    const ds = queryOne<DatasetRecord>(
      'SELECT * FROM datasets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    const now = new Date().toISOString();
    executeSql(
      'UPDATE datasets SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      [cleanName, now, ds.id, req.user!.id]
    );
    res.json({
      dataset: {
        id: ds.id,
        name: cleanName,
        updatedAt: now,
      },
    });
  });

  router.delete('/datasets/:id', (req: AuthenticatedRequest, res) => {
    const ds = queryOne<DatasetRecord>(
      'SELECT * FROM datasets WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    for (const file of [datasetFile(ds),datasetFile(ds,'cleaned')]) if (file) fs.unlinkSync(file);
    executeSql('DELETE FROM datasets WHERE id = ? AND user_id = ?', [ds.id, req.user!.id]);
    res.json({ ok: true });
  });

  // ==========================================
  // DATA VISUALIZATION AGENT
  // ==========================================
  router.post('/visualizations/build', async (req: AuthenticatedRequest, res) => {
    const { datasetId, config, useCleaned } = req.body ?? {};
    const ds = queryOne<DatasetRecord>(
      'SELECT * FROM datasets WHERE id = ? AND user_id = ?',
      [datasetId, req.user!.id]
    );
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    const sourcePath = selectedChartFile(ds, useCleaned);
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      res.status(404).json({error:'The selected CSV version is unavailable. Choose another version or upload the source again.'});
      return;
    }

    try {
      const output = await runDatasetJob({op:'chart',path:sourcePath,config:config as ChartConfig});
      res.json({ output });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Chart build failed' });
    }
  });

  router.post('/visualizations/prompt', async (req: AuthenticatedRequest, res) => {
    const { datasetId, instruction, useCleaned } = req.body ?? {};
    if (typeof instruction !== 'string' || !instruction.trim()) {
      res.status(400).json({ error: 'Please describe the chart you want to generate.' });
      return;
    }
    const ds = queryOne<DatasetRecord>(
      'SELECT * FROM datasets WHERE id = ? AND user_id = ?',
      [datasetId, req.user!.id]
    );
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }
    const sourcePath = selectedChartFile(ds, useCleaned);
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      res.status(404).json({error:'The selected CSV version is unavailable. Choose another version or upload the source again.'});
      return;
    }

    const taskId = newId('task');
    executeSql(
      'INSERT INTO tasks (id, user_id, agent_type, title, status, input_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        taskId,
        req.user!.id,
        'visualization',
        `Chart: ${instruction.slice(0, 60)}`,
        'running',
        JSON.stringify({ datasetId, instruction }),
        new Date().toISOString(),
      ]
    );

    try {
      const { config, rationale } = await generateChartFromPrompt(sourcePath, instruction);
      const output = await runDatasetJob({op:'chart',path:sourcePath,config});
      executeSql(
        'UPDATE tasks SET status = ?, output_json = ?, completed_at = ? WHERE id = ?',
        ['completed', JSON.stringify({ config, rationale }), new Date().toISOString(), taskId]
      );
      res.json({ config, rationale, output, taskId });
    } catch (err) {
      executeSql(
        'UPDATE tasks SET status = ?, error_message = ?, completed_at = ? WHERE id = ?',
        ['failed', err instanceof Error ? err.message : 'Chart prompt failed', new Date().toISOString(), taskId]
      );
      res.status(err instanceof CapabilityUnavailable ? err.status : 500).json({ error: err instanceof Error ? err.message : 'Chart prompt failed' });
    }
  });

  // ==========================================
  // AI TEXT-TO-SQL AGENT
  // ==========================================
  router.get('/sql/connections', (req: AuthenticatedRequest, res) => {
    const rows = queryAll<DbConnectionRecord>(
      'SELECT * FROM db_connections WHERE user_id = ? ORDER BY created_at DESC',
      [req.user!.id]
    );
    res.json({
      connections: rows.map((c) => ({
        id: c.id,
        name: c.name,
        dbType: c.db_type,
        host: c.host,
        port: c.port,
        databaseName: c.database_name,
        username: c.username,
        readOnly: Boolean(c.read_only),
        executableInSandbox: Boolean(connectionFile(c)),
        schema: JSON.parse(c.schema_json) as TableSchema[],
        isDemo: Boolean(c.is_demo),
        createdAt: c.created_at,
      })),
    });
  });

  router.post('/sql/connections/from-dataset', async (req: AuthenticatedRequest, res) => {
    const { datasetId, tableName, version } = req.body ?? {};
    const ds = queryOne<DatasetRecord>(
      'SELECT * FROM datasets WHERE id = ? AND user_id = ?',
      [datasetId, req.user!.id]
    );
    if (!ds) {
      res.status(404).json({ error: 'Dataset not found.' });
      return;
    }

    try {
      const cleaned = version === 'original' ? null : datasetFile(ds,'cleaned');
      if (version === 'cleaned' && !cleaned) return void res.status(400).json({error:'Cleaned CSV unavailable.'});
      const sourcePath = cleaned ?? datasetFile(ds);
      if (!sourcePath) return void res.status(404).json({error:'Original CSV unavailable.'});
      const connId = newId('db');
      const { sqlitePath, schema } = await runDatasetJob({op:'register',path:sourcePath,connection:connId,table:typeof tableName === 'string' && tableName.trim() ? tableName.trim() : ds.name});
      const now = new Date().toISOString();
      const connName = `${ds.name} · ${cleaned ? 'Cleaned' : 'Original'} · ${ds.id.slice(-6)}`;
      executeSql(
        `INSERT INTO db_connections (id, user_id, name, db_type, sqlite_path, read_only, schema_json, is_demo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [connId, req.user!.id, connName, 'sqlite', sqlitePath, 1, JSON.stringify(schema), 0, now]
      );
      res.status(201).json({
        connection: {
          id: connId,
          name: connName,
          dbType: 'sqlite',
          readOnly: true,
          executableInSandbox: true,
          schema,
          isDemo: false,
          createdAt: now,
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create SQL table' });
    }
  });

  router.post('/sql/connections/external', (req: AuthenticatedRequest, res) => {
    const { name, dbType, host, port, databaseName, username, schemaText } = req.body ?? {};
    if (
      typeof name !== 'string' ||
      typeof dbType !== 'string' ||
      !name.trim() ||
      !['postgresql', 'mysql'].includes(dbType)
    ) {
      res.status(400).json({ error: 'Provide a connection name and valid dialect (postgresql or mysql).' });
      return;
    }

    // Parse user-supplied DDL / schema JSON for AI SQL generation without storing passwords
    const tables: TableSchema[] = [];
    if (typeof schemaText === 'string' && schemaText.trim()) {
      const blocks = schemaText.split(';').map((b) => b.trim()).filter(Boolean);
      for (const blk of blocks) {
        const match = blk.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?(\w+)["`]?\s*\(([\s\S]+)\)/i);
        if (match) {
          const tableName = match[1];
          const cols = match[2]
            .split(',')
            .map((line) => line.trim())
            .filter((line) => line && !/^(PRIMARY|FOREIGN|UNIQUE|CONSTRAINT|INDEX)/i.test(line))
            .map((line) => {
              const parts = line.split(/\s+/);
              return {
                name: parts[0].replace(/["`]/g, ''),
                type: parts[1] || 'TEXT',
                pk: /PRIMARY\s+KEY/i.test(line),
              };
            });
          tables.push({ tableName, rowCount: 0, columns: cols });
        }
      }
    }

    if (!tables.length || tables.some(t => !t.columns.length)) return void res.status(400).json({error: 'Enter a CREATE TABLE definition with column names and types.'});
    const connId = newId('db');
    const now = new Date().toISOString();
    executeSql(
      `INSERT INTO db_connections (id, user_id, name, db_type, host, port, database_name, username, read_only, schema_json, is_demo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        connId,
        req.user!.id,
        name.trim(),
        dbType,
        typeof host === 'string' ? host.trim() : null,
        typeof port === 'number' ? port : dbType === 'postgresql' ? 5432 : 3306,
        typeof databaseName === 'string' ? databaseName.trim() : null,
        typeof username === 'string' ? username.trim() : null,
        1,
        JSON.stringify(tables),
        0,
        now,
      ]
    );

    res.status(201).json({
      connection: {
        id: connId,
        name: name.trim(),
        dbType,
        host: host?.trim() || null,
        port: typeof port === 'number' ? port : dbType === 'postgresql' ? 5432 : 3306,
        databaseName: databaseName?.trim() || null,
        username: username?.trim() || null,
        readOnly: true,
        executableInSandbox: false,
        schema: tables,
        isDemo: false,
        createdAt: now,
      },
    });
  });

  router.delete('/sql/connections/:id', (req: AuthenticatedRequest, res) => {
    const conn = queryOne<DbConnectionRecord>(
      'SELECT * FROM db_connections WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!conn) {
      res.status(404).json({ error: 'Connection not found.' });
      return;
    }
    executeSql('DELETE FROM db_connections WHERE id = ? AND user_id = ?', [conn.id, req.user!.id]);
    res.json({ ok: true });
  });

  router.post('/sql/generate', async (req: AuthenticatedRequest, res) => {
    const { connectionId, question } = req.body ?? {};
    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'Please enter a natural-language question.' });
      return;
    }
    const conn = queryOne<DbConnectionRecord>(
      'SELECT * FROM db_connections WHERE id = ? AND user_id = ?',
      [connectionId, req.user!.id]
    );
    if (!conn) {
      res.status(404).json({ error: 'Database connection not found.' });
      return;
    }

    try {
      const schema = JSON.parse(conn.schema_json) as TableSchema[];
      const result = await generateSqlFromNaturalLanguage(question, schema, conn.db_type);
      res.json(result);
    } catch (err) {
      res.status(err instanceof CapabilityUnavailable ? err.status : 500).json({ error: err instanceof Error ? err.message : 'SQL generation failed' });
    }
  });

  router.post('/sql/review', async (req: AuthenticatedRequest, res) => {
    const {connectionId,sql,targetDialect}=req.body ?? {};
    const conn=queryOne<DbConnectionRecord>('SELECT * FROM db_connections WHERE id=? AND user_id=?',[connectionId,req.user!.id]);
    if (!conn) return void res.status(404).json({error:'Database connection not found.'});
    try {
      const result=await reviewSql(sql,JSON.parse(conn.schema_json),conn.db_type,targetDialect ?? conn.db_type);
      res.json(result);
    } catch(error) {
      res.status(error instanceof CapabilityUnavailable ? error.status : 400).json({error:error instanceof Error ? error.message : 'Review the selected table and column names.'});
    }
  });

  router.post('/sql/execute', async (req: AuthenticatedRequest, res) => {
    const { connectionId, sql } = req.body ?? {};
    if (typeof sql !== 'string' || !sql.trim()) {
      res.status(400).json({ error: 'SQL query is required.' });
      return;
    }
    const conn = queryOne<DbConnectionRecord>(
      'SELECT * FROM db_connections WHERE id = ? AND user_id = ?',
      [connectionId, req.user!.id]
    );
    if (!conn) {
      res.status(404).json({ error: 'Database connection not found.' });
      return;
    }

    const validation = validateReadOnlySql(sql);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const sqliteFile = connectionFile(conn);
    if (!sqliteFile) {
      res.status(400).json({
        error:
          'Direct execution is available for SQLite and CSV-backed SQL tables in this environment. Copy the validated read-only SQL above to run on your external database server.',
      });
      return;
    }

    const taskId = newId('task');
    executeSql(
      'INSERT INTO tasks (id, user_id, agent_type, title, status, input_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        taskId,
        req.user!.id,
        'sql',
        `SQL Query on ${conn.name}`,
        'running',
        JSON.stringify({ connectionId, sql: validation.cleanedSql }),
        new Date().toISOString(),
      ]
    );

    try {
      const execResult = await executeReadOnlySqlite(sqliteFile, validation.cleanedSql);
      executeSql(
        'UPDATE tasks SET status = ?, output_json = ?, completed_at = ? WHERE id = ?',
        [
          'completed',
          JSON.stringify({ rowCount: execResult.rowCount, executionMs: execResult.executionMs }),
          new Date().toISOString(),
          taskId,
        ]
      );
      res.json({ result: execResult, taskId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SQL execution error';
      executeSql(
        'UPDATE tasks SET status = ?, error_message = ?, completed_at = ? WHERE id = ?',
        ['failed', msg, new Date().toISOString(), taskId]
      );
      res.status(400).json({ error: msg });
    }
  });

  // ==========================================
  // DOCUMENT INTELLIGENCE / RAG AGENT
  // ==========================================
  router.get('/documents', (req: AuthenticatedRequest, res) => {
    const docs = queryAll<DocumentRecord>(
      'SELECT id, user_id, name, original_filename, page_count, char_count, summary, is_demo, created_at FROM documents WHERE user_id = ? ORDER BY created_at DESC',
      [req.user!.id]
    );
    res.json({
      documents: docs.map((d) => ({
        id: d.id,
        name: d.name,
        originalFilename: d.original_filename,
        pageCount: d.page_count,
        charCount: d.char_count,
        summary: d.summary,
        isDemo: Boolean(d.is_demo),
        createdAt: d.created_at,
      })),
    });
  });

  router.post(
    '/documents/upload',
    upload.single('file'),
    async (req: AuthenticatedRequest, res) => {
      let stagedPath: string | undefined;
      try {
        if (!req.file) {
          res.status(400).json({ error: 'Please upload a PDF or text file.' });
          return;
        }
        const originalName = req.file.originalname || 'document.pdf';
        const lower = originalName.toLowerCase();
        if (!lower.endsWith('.pdf') && !lower.endsWith('.txt') && !lower.endsWith('.md')) {
          res.status(400).json({ error: 'Only .pdf, .txt, and .md documents are supported.' });
          return;
        }

        const docId = newId('doc');
        const storagePath = safeResolveUploadPath(`${docId}_${originalName}`);
        fs.writeFileSync(storagePath, req.file.buffer, {flag:'wx'});
        stagedPath = storagePath;

        let extracted: Awaited<ReturnType<typeof extractDocumentText>>;
        try {
          extracted = await extractDocumentText(storagePath, originalName);
        } catch {
          res.status(400).json({error: 'Cannot read this file. Check the format and upload an unlocked PDF or UTF-8 text file.'});
          return;
        }
        if (!extracted.text.trim()) {
          res.status(400).json({
            error: 'No readable text was found. For a scanned PDF, run OCR and upload a searchable PDF or a text file.',
          });
          return;
        }

        const rawChunks = chunkDocumentText(
          extracted.text,
          extracted.pageCount,
          850,
          150,
          extracted.pages
        );
        const embeddedChunks = await embedDocumentChunks(rawChunks);
        currentProviderSignal()?.throwIfAborted();
        const now = new Date().toISOString();
        const displayName =
          typeof req.body?.name === 'string' && req.body.name.trim()
            ? req.body.name.trim()
            : originalName.replace(/\.(pdf|txt|md)$/i, '');

        executeSql(
          `INSERT INTO documents (id, user_id, name, original_filename, storage_path, page_count, char_count, full_text, chunks_json, pages_json, is_demo, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            docId,
            req.user!.id,
            displayName,
            originalName,
            storagePath,
            extracted.pageCount,
            extracted.text.length,
            extracted.text,
            JSON.stringify(embeddedChunks),
            JSON.stringify(extracted.pages),
            0,
            now,
          ]
        );

        stagedPath = undefined;
        res.status(201).json({
          document: {
            id: docId,
            name: displayName,
            originalFilename: originalName,
            pageCount: extracted.pageCount,
            charCount: extracted.text.length,
            chunkCount: embeddedChunks.length,
            ...embeddingCoverage(embeddedChunks),
            pages: extracted.pages.map((text, idx) => ({
              pageNumber: idx + 1,
              text,
            })),
            isDemo: false,
            createdAt: now,
          },
        });
      } catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'PDF upload failed' });
      } finally {
        if (stagedPath) fs.rmSync(stagedPath,{force:true});
      }
    }
  );

  router.get('/documents/:id', async (req: AuthenticatedRequest, res) => {
    const doc = queryOne<DocumentRecord>(
      'SELECT * FROM documents WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const {pages: pageTexts, originalPages, chunks} = await documentSource(doc,false);
    res.json({
      document: {
        id: doc.id,
        name: doc.name,
        originalFilename: doc.original_filename,
        pageCount: pageTexts.length,
        originalPages,
        charCount: doc.char_count,
        fullText: doc.full_text,
        pages: pageTexts.map((text, idx) => ({
          pageNumber: idx + 1,
          text,
        })),
        summary: doc.summary,
        chunkCount: chunks.length,
        ...embeddingCoverage(chunks),
        isDemo: Boolean(doc.is_demo),
        createdAt: doc.created_at,
      },
    });
  });

  router.post('/documents/:id/ask', async (req: AuthenticatedRequest, res) => {
    const { question } = req.body ?? {};
    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'Question is required.' });
      return;
    }
    const doc = queryOne<DocumentRecord>(
      'SELECT * FROM documents WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    try {
      const {chunks} = await documentSource(doc);
      const result = await runDocumentTask(doc,'Answer question',() => answerDocumentQuestion(doc.name, question.trim(), chunks),{question:question.trim()});
      res.json(result);
    } catch (err) {
      res.status(err instanceof CapabilityUnavailable ? 503 : 500).json({ error: err instanceof Error ? err.message : 'Q&A failed' });
    }
  });

  router.post('/documents/:id/summarize', async (req: AuthenticatedRequest, res) => {
    const doc = queryOne<DocumentRecord>(
      'SELECT * FROM documents WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    try {
      const summary = await runDocumentTask(doc,'Summarize document',() => summarizeDocument(doc.name, doc.full_text));
      executeSql('UPDATE documents SET summary = ? WHERE id = ? AND user_id = ?', [
        summary,
        doc.id,
        req.user!.id,
      ]);
      res.json({ summary });
    } catch (err) {
      res.status(err instanceof CapabilityUnavailable ? 503 : 500).json({ error: err instanceof Error ? err.message : 'Summarization failed' });
    }
  });

  router.post('/documents/:id/translate', async (req: AuthenticatedRequest, res) => {
    const { targetLanguage, sourceLanguage, text } = req.body ?? {};
    const doc = queryOne<DocumentRecord>(
      'SELECT * FROM documents WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    try {
      const sourceText =
        typeof text === 'string' && text.trim() ? text.trim() : doc.full_text;
      if (sourceText.length > 12000) {
        res.status(400).json({error:'Select a passage of 12,000 characters or fewer to translate.'});
        return;
      }
      if (typeof text === 'string' && !doc.full_text.includes(sourceText)) {
        res.status(400).json({error: 'Choose a passage from this document.'});
        return;
      }
      const translation = await runDocumentTask(doc,'Translate passage',() => translateDocumentExcerpt(
        sourceText,
        typeof targetLanguage === 'string' && targetLanguage.trim()
          ? targetLanguage.trim()
          : 'Spanish',
        typeof sourceLanguage === 'string' ? sourceLanguage : 'auto'
      ), {language:targetLanguage || 'Spanish', characters:sourceText.length});
      res.json({ translation });
    } catch (err) {
      res.status(err instanceof CapabilityUnavailable ? 503 : 500).json({ error: err instanceof Error ? err.message : 'Translation failed' });
    }
  });

  router.post('/documents/:id/questions', async (req: AuthenticatedRequest, res) => {
    const doc = queryOne<DocumentRecord>(
      'SELECT * FROM documents WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    try {
      const items = await runDocumentTask(doc,'Generate questions',() => generateDocumentQuestions(doc.name, doc.full_text));
      res.json({ items });
    } catch (err) {
      res.status(err instanceof CapabilityUnavailable ? 503 : 500).json({ error: err instanceof Error ? err.message : 'Question generation failed' });
    }
  });

  router.post('/documents/:id/explain', async (req: AuthenticatedRequest, res) => {
    const { selectedText } = req.body ?? {};
    if (typeof selectedText !== 'string' || selectedText.trim().length < 3) {
      res.status(400).json({ error: 'Select or enter a text passage to explain.' });
      return;
    }
    const doc = queryOne<DocumentRecord>(
      'SELECT * FROM documents WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    try {
      const position = doc.full_text.indexOf(selectedText.trim());
      if (position < 0) {
        res.status(400).json({error: 'The selected passage does not appear in this document.'});
        return;
      }
      const explanation = await runDocumentTask(doc,'Explain passage',() => explainSelectedText(
        doc.name,
        selectedText.trim(),
        doc.full_text.slice(Math.max(0, position - 1200), position + selectedText.length + 1200)
      ), {characters:selectedText.length});
      res.json({ explanation });
    } catch (err) {
      res.status(err instanceof CapabilityUnavailable ? 503 : 500).json({ error: err instanceof Error ? err.message : 'Explanation failed' });
    }
  });

  router.delete('/documents/:id', (req: AuthenticatedRequest, res) => {
    const doc = queryOne<DocumentRecord>(
      'SELECT * FROM documents WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!doc) {
      res.status(404).json({ error: 'Document not found.' });
      return;
    }
    const file = documentFile(doc);
    if (file) fs.unlinkSync(file);
    executeSql('DELETE FROM documents WHERE id = ? AND user_id = ?', [doc.id, req.user!.id]);
    res.json({ ok: true });
  });

  // ==========================================
  // AI CHAT & ORCHESTRATOR
  // ==========================================
  router.get('/chat/sessions', (req: AuthenticatedRequest, res) => {
    const sessions = queryAll<ChatSessionRecord>(
      'SELECT * FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC',
      [req.user!.id]
    );
    res.json({ sessions });
  });

  router.get('/chat/sessions/:id/messages', (req: AuthenticatedRequest, res) => {
    const session = queryOne<ChatSessionRecord>(
      'SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?',
      [req.params.id, req.user!.id]
    );
    if (!session) {
      res.status(404).json({ error: 'Chat session not found.' });
      return;
    }
    const messages = queryAll<ChatMessageRecord>(
      'SELECT * FROM chat_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at ASC',
      [session.id, req.user!.id]
    );
    res.json({
      session,
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        agentUsed: m.agent_used,
        content: m.content,
        attachments: m.attachments_json ? JSON.parse(m.attachments_json) : null,
        artifact: m.artifact_json ? JSON.parse(m.artifact_json) : null,
        createdAt: m.created_at,
      })),
    });
  });

  router.delete('/chat/sessions/:id', (req: AuthenticatedRequest, res) => {
    executeSql('DELETE FROM chat_messages WHERE session_id = ? AND user_id = ?', [
      req.params.id,
      req.user!.id,
    ]);
    executeSql('DELETE FROM chat_sessions WHERE id = ? AND user_id = ?', [
      req.params.id,
      req.user!.id,
    ]);
    res.json({ ok: true });
  });

  router.post('/chat/send', async (req: AuthenticatedRequest, res) => {
    const { sessionId, message, datasetId, documentId, connectionId } = req.body ?? {};
    if (typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Message cannot be empty.' });
      return;
    }

    const now = new Date().toISOString();
    let activeSessionId = typeof sessionId === 'string' && sessionId ? sessionId : '';
    if (activeSessionId) {
      const existing = queryOne<ChatSessionRecord>(
        'SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?',
        [activeSessionId, req.user!.id]
      );
      if (!existing) activeSessionId = '';
    }

    const newSession = !activeSessionId;
    if (newSession) activeSessionId = newId('chat');
    const userMsgId = newId('msg');
    const version = req.body.version === 'cleaned' ? 'cleaned' : 'original';
    const attachments = {datasetId, documentId, connectionId, version};
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });

    try {
      const result = await withProviderSignal(controller.signal, () => runOrchestrator({
        userId: req.user!.id,
        message: message.trim(),
        version, sessionId: activeSessionId, signal: controller.signal,
        datasetId,
        documentId,
        connectionId,
      }));

      if (controller.signal.aborted) return;
      if (newSession) {
        executeSql(
          'INSERT INTO chat_sessions (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
          [activeSessionId, req.user!.id, message.trim().slice(0, 60), now, now]
        );
      } else {
        executeSql('UPDATE chat_sessions SET updated_at = ? WHERE id = ?', [now, activeSessionId]);
      }
      executeSql(
        `INSERT INTO chat_messages (id, session_id, user_id, role, content, attachments_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          userMsgId,
          activeSessionId,
          req.user!.id,
          'user',
          message.trim(),
          JSON.stringify(attachments),
          now,
        ]
      );
      const assistantMsgId = newId('msg');
      const replyTime = new Date().toISOString();
      executeSql(
        `INSERT INTO chat_messages (id, session_id, user_id, role, agent_used, content, artifact_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          assistantMsgId,
          activeSessionId,
          req.user!.id,
          'assistant',
          result.agentUsed,
          result.reply,
          result.artifact ? JSON.stringify(result.artifact) : null,
          replyTime,
        ]
      );

      res.json({
        sessionId: activeSessionId,
        userMessage: {
          id: userMsgId,
          role: 'user',
          content: message.trim(),
          attachments,
          createdAt: now,
        },
        assistantMessage: {
          id: assistantMsgId,
          role: 'assistant',
          agentUsed: result.agentUsed,
          reasoning: result.reasoning,
          content: result.reply,
          artifact: result.artifact ?? null,
          taskId: result.taskId,
          createdAt: replyTime,
        },
      });
    } catch (err) {
      res.status(err instanceof CapabilityUnavailable ? err.status : 500).json({
        error: err instanceof Error ? err.message : 'AI Orchestrator error',
        sessionId: activeSessionId,
      });
    }
  });

  // ==========================================
  // SAVE TEXT / TRANSCRIPT AS RAG DOCUMENT
  // ==========================================
  router.post('/documents/from-text', async (req: AuthenticatedRequest, res) => {
    const { name, text } = req.body ?? {};
    if (typeof text !== 'string' || text.trim().length < 10) {
      res.status(400).json({ error: 'Transcript text must be at least 10 characters.' });
      return;
    }
    let stagedPath: string | undefined;
    try {
      const docId = newId('doc');
      const displayName =
        typeof name === 'string' && name.trim()
          ? name.trim()
          : `Live Transcript ${new Date().toISOString().slice(0, 16)}`;
      const filename = `${displayName.replace(/[^a-zA-Z0-9._-]/g, '_')}.txt`;
      const storagePath = safeResolveUploadPath(`${docId}_${filename}`);
      fs.writeFileSync(storagePath, text.trim(), {encoding:'utf8',flag:'wx'});
      stagedPath = storagePath;

      const rawChunks = chunkDocumentText(text.trim(), 1);
      const embeddedChunks = await embedDocumentChunks(rawChunks);
      currentProviderSignal()?.throwIfAborted();
      const now = new Date().toISOString();

      executeSql(
        `INSERT INTO documents (id, user_id, name, original_filename, storage_path, page_count, char_count, full_text, chunks_json, pages_json, is_demo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          docId,
          req.user!.id,
          displayName,
          filename,
          storagePath,
          1,
          text.trim().length,
          text.trim(),
          JSON.stringify(embeddedChunks),
          JSON.stringify([text.trim()]),
          0,
          now,
        ]
      );

      stagedPath = undefined;
      res.status(201).json({
        document: {
          id: docId,
          name: displayName,
          originalFilename: filename,
          pageCount: 1,
          charCount: text.trim().length,
          chunkCount: embeddedChunks.length,
          ...embeddingCoverage(embeddedChunks),
          isDemo: false,
          createdAt: now,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save transcript document',
      });
    } finally {
      if (stagedPath) fs.rmSync(stagedPath,{force:true});
    }
  });

  // ==========================================
  // Media jobs keep the same durable task ID as the gateway changes providers.
  const rendering = new Map<string, Promise<void>>();
  const activeInputs = new Map<string, string>();
  router.get('/media/readiness', async (_req, res) => {
    res.json({ ...(await getMediaReadiness()), gemini: isGeminiConfigured() });
  });
  router.get('/media/jobs', (req: AuthenticatedRequest, res) => {
    const jobs = queryAll<TaskRecord>(
      'SELECT * FROM tasks WHERE user_id=? AND agent_type=? ORDER BY created_at DESC LIMIT 15',
      [req.user!.id, 'media_omni'],
    );
    res.json({
      jobs: jobs.map((job) => {
        const output = job.output_json ? JSON.parse(job.output_json) : {};
        const available = output.stored && fs.existsSync(safeResolveUploadPath(job.id + '.mp4'));
        return {
          id: job.id,
          title: job.title,
          status: job.status,
          createdAt: job.created_at,
          error: job.error_message,
          provider: output.provider || (output.stored ? 'gemini' : null),
          mode: output.mode || (output.stored ? 'generative' : null),
          videoUrl: available ? '/api/media/jobs/' + job.id + '/video' : null,
        };
      }),
    });
  });
  router.get('/media/jobs/:id/video', (req: AuthenticatedRequest, res) => {
    const task = queryOne<TaskRecord>(
      'SELECT * FROM tasks WHERE id=? AND user_id=? AND agent_type=? AND status=?',
      [req.params.id, req.user!.id, 'media_omni', 'completed'],
    );
    if (!task) {
      res.status(404).json({ error: 'Video not found.' });
      return;
    }
    const file = safeResolveUploadPath(task.id + '.mp4');
    if (!fs.existsSync(file)) {
      res.status(404).json({ error: 'The original video is no longer available on this server.' });
      return;
    }
    res.type('video/mp4').sendFile(file);
  });
  router.post('/media/animate', upload.single('image'), async (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Please upload an image.' });
      return;
    }
    try {
      imageCodec(file.buffer, file.mimetype);
    } catch {
      res.status(400).json({ error: 'Choose a valid PNG, JPEG, or WebP image.' });
      return;
    }
    const prompt =
      typeof req.body.prompt === 'string' && req.body.prompt.trim()
        ? req.body.prompt.trim()
        : 'Slow cinematic camera movement.';
    const aspectRatio = req.body.aspectRatio === '9:16' ? '9:16' : '16:9',
      duration = req.body.duration || '5s';
    const key = req.get('Idempotency-Key');
    if (
      prompt.length > 4000 ||
      !['5s', '8s', '10s'].includes(duration) ||
      (key && !/^[A-Za-z0-9_-]{8,128}$/.test(key))
    ) {
      res.status(400).json({ error: 'Invalid prompt, duration, or request identifier.' });
      return;
    }
    const owner = req.user!.id,
      fingerprint = createHash('sha256')
        .update(file.buffer)
        .update(JSON.stringify([owner, prompt, aspectRatio, duration]))
        .digest('hex');
    const taskId = key
      ? 'task_' +
        createHash('sha256')
          .update(owner + '|' + key)
          .digest('hex')
      : activeInputs.get(fingerprint) || newId('task');
    const getTask = () =>
      queryOne<TaskRecord>('SELECT * FROM tasks WHERE id=? AND user_id=? AND agent_type=?', [
        taskId,
        owner,
        'media_omni',
      ]);
    try {
      let task = getTask();
      if (task && JSON.parse(task.input_json || '{}').fingerprint !== fingerprint) {
        res.status(409).json({ error: 'This request identifier belongs to different media.' });
        return;
      }
      if (!task) {
        executeSql(
          'INSERT INTO tasks (id,user_id,agent_type,title,status,input_json,created_at) VALUES (?,?,?,?,?,?,?)',
          [
            taskId,
            owner,
            'media_omni',
            'Animate Image: ' + file.originalname,
            'running',
            JSON.stringify({ prompt, aspectRatio, duration, fingerprint }),
            new Date().toISOString(),
          ],
        );
        if (!key) activeInputs.set(fingerprint, taskId);
        const work = (async () => {
          try {
            const output = await generateVideo({
              image: file.buffer,
              mimeType: file.mimetype,
              prompt,
              aspectRatio,
              duration,
            });
            const dest = safeResolveUploadPath(taskId + '.mp4');
            await fs.promises.writeFile(dest + '.tmp', output.bytes, { mode: 0o600 });
            await fs.promises.rename(dest + '.tmp', dest);
            executeSql('UPDATE tasks SET status=?,output_json=?,completed_at=? WHERE id=?', [
              'completed',
              JSON.stringify({
                interactionId: output.interactionId,
                mimeType: 'video/mp4',
                stored: true,
                provider: output.provider,
                mode: output.mode,
              }),
              new Date().toISOString(),
              taskId,
            ]);
          } catch {
            executeSql('UPDATE tasks SET status=?,error_message=?,completed_at=? WHERE id=?', [
              'failed',
              'Video rendering failed. Check the image and available local or online renderers.',
              new Date().toISOString(),
              taskId,
            ]);
          } finally {
            rendering.delete(taskId);
            if (!key) activeInputs.delete(fingerprint);
            await fs.promises
              .rm(safeResolveUploadPath(taskId + '.mp4') + '.tmp', { force: true })
              .catch(() => {});
          }
        })();
        rendering.set(taskId, work);
      }
      await rendering.get(taskId);
      task = getTask();
      if (task?.status !== 'completed') {
        res.status(503).json({ error: task?.error_message || 'Video job unavailable.', taskId });
        return;
      }
      const output = JSON.parse(task.output_json || '{}');
      const dest = safeResolveUploadPath(taskId + '.mp4');
      if (!fs.existsSync(dest)) {
        res.status(410).json({ error: 'The completed video file is unavailable.', taskId });
        return;
      }
      const data =
        req.body.returnReference === '1'
          ? {}
          : {
              videoDataUrl:
                'data:video/mp4;base64,' + (await fs.promises.readFile(dest)).toString('base64'),
            };
      res.json({
        taskId,
        videoUrl: '/api/media/jobs/' + taskId + '/video',
        mimeType: 'video/mp4',
        interactionId: output.interactionId,
        provider: output.provider,
        mode: output.mode,
        ...data,
      });
    } catch {
      res.status(500).json({ error: 'Could not access the video job.' });
    }
  });

  // ==========================================
  // HISTORY / TASKS
  // ==========================================
  router.get('/tasks', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const agent = typeof req.query.agent === 'string' ? req.query.agent : '';
    const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 100)));
    let offset = Math.max(0, Math.floor(Number(req.query.offset) || 0));
    const where = agent ? 'user_id = ? AND agent_type = ?' : 'user_id = ?';
    const args = agent ? [userId, agent] : [userId];
    const total = queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks WHERE ${where}`, args)?.n ?? 0;
    if (typeof req.query.focusId === 'string') {
      const target = queryOne<{ created_at: string; id: string }>(`SELECT created_at, id FROM tasks WHERE ${where} AND id = ?`, [...args, req.query.focusId]);
      if (target) {
        const ahead = queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM tasks WHERE ${where} AND (created_at > ? OR (created_at = ? AND id > ?))`, [...args, target.created_at, target.created_at, target.id])?.n ?? 0;
        offset = Math.floor(ahead / limit) * limit;
      }
    }
    offset = Math.min(offset, Math.max(0, Math.floor((total - 1) / limit) * limit));
    const tasks = queryAll<TaskRecord>(
      `SELECT * FROM tasks WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      [...args, limit, offset]
    );
    const history = tasks.map(t => {
      const input = JSON.parse(t.input_json);
      const output = t.output_json ? JSON.parse(t.output_json) : null;
      const artifact = output?.artifact?.type === 'rag' ? output.artifact.data : undefined;
      const documentId = artifact?.documentId ?? input?.documentId;
      return {
        id: t.id, agentType: t.agent_type, title: t.title, status: t.status, input, output,
        errorMessage: t.error_message, createdAt: t.created_at, completedAt: t.completed_at,
        sourceId: typeof documentId === 'string' && documentId ? documentId : null,
        savedName: typeof artifact?.documentName === 'string' ? artifact.documentName : null,
      };
    });
    const ids = [...new Set(history.flatMap(task => task.sourceId ? [task.sourceId] : []))];
    const sources = new Map(ids.length ? queryAll<{id:string; name:string}>(
      `SELECT id, name FROM documents WHERE user_id = ? AND id IN (${ids.map(() => '?').join(',')})`,
      [userId, ...ids]
    ).map(doc => [doc.id, doc.name] as const) : []);
    res.json({
      total, offset, limit,
      agents: queryAll<{ agent_type: string }>('SELECT DISTINCT agent_type FROM tasks WHERE user_id = ? ORDER BY agent_type', [userId]).map(row => row.agent_type),
      tasks: history.map(({sourceId, savedName, ...task}) => ({
        ...task,
        sourceDocument: sourceId || task.agentType === 'rag' ? {
          id: sourceId, name: (sourceId ? sources.get(sourceId) : null) ?? savedName, available: Boolean(sourceId && sources.has(sourceId)),
        } : null,
      })),
    });
  });

  return router;
}
