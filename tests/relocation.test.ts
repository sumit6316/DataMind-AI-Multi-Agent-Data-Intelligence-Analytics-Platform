import {expect,it,vi} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

it('relocates owned files, re-extracts real PDF pages and rejects cross-record filenames', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'datamind-relocation-'));
  vi.stubEnv('DATAMIND_DATA_DIR',root);
  vi.stubEnv('MONGODB_URI','');
  try {
    const {initStore,queryOne,executeSql,connectionFile,documentFile,DEMO_DB_FILE,UPLOAD_DIR}=await import('../server/db/store');
    const {seedDemoWorkspaceForUser}=await import('../server/demoSeed');
    await initStore();
    await seedDemoWorkspaceForUser('fixture-owner');
    const doc=queryOne<import('../server/db/store').DocumentRecord>('SELECT * FROM documents LIMIT 1')!;
    const demo=queryOne<import('../server/db/store').DbConnectionRecord>('SELECT * FROM db_connections LIMIT 1')!;
    executeSql('UPDATE documents SET storage_path=?, pages_json=NULL, chunks_json=?, full_text=? WHERE id=?',
      ['C:\\old\\uploads\\'+path.basename(doc.storage_path),'[]','Old extracted content',doc.id]);
    executeSql('UPDATE db_connections SET sqlite_path=? WHERE id=?',['/old/workspace/data/demo_retail.sqlite',demo.id]);
    const connectionId='db_testprivate';
    const base=connectionId+'.sqlite';
    fs.copyFileSync(DEMO_DB_FILE,path.join(root,base));
    executeSql('INSERT INTO db_connections (id,user_id,name,db_type,sqlite_path,read_only,schema_json,is_demo,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [connectionId,'fixture-owner','Fixture','sqlite','/relocated/data/'+base,1,'[]',0,new Date().toISOString()]);
    await initStore();
    const repaired=queryOne<typeof doc>('SELECT * FROM documents WHERE id=?',[doc.id])!;
    expect(repaired.storage_path).toBe(doc.storage_path);
    const pages=JSON.parse(repaired.pages_json!) as string[];
    expect(pages.length).toBe(3);
    expect(pages[2]).toMatch(/retention/i);
    const chunks=JSON.parse(repaired.chunks_json);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.every((c:{pageEstimate:number;text:string})=>pages[c.pageEstimate-1].includes(c.text))).toBe(true);
    expect(queryOne<typeof demo>('SELECT * FROM db_connections WHERE id=?',[demo.id])?.sqlite_path).toBe(DEMO_DB_FILE);
    expect(queryOne<typeof demo>('SELECT * FROM db_connections WHERE id=?',[connectionId])?.sqlite_path).toBe(path.join(root,base));
    expect(connectionFile({...demo,is_demo:0,sqlite_path:DEMO_DB_FILE})).toBeNull();
    expect(connectionFile({...demo,is_demo:0,sqlite_path:'/elsewhere/'+base})).toBeNull();
    expect(documentFile({...doc,id:'doc_different'})).toBeNull();
    const symlink=path.join(UPLOAD_DIR,'doc_link_note.txt');
    fs.symlinkSync(doc.storage_path,symlink);
    expect(documentFile({id:'doc_link',original_filename:'note.txt',storage_path:symlink})).toBeNull();
  } finally {
    vi.unstubAllEnvs();
    fs.rmSync(root,{recursive:true,force:true});
  }
});
