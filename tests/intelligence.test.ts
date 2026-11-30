import {describe, expect, it} from 'vitest';
import {chooseAsset} from '../server/agents/orchestrator.ts';
import {chunkDocumentText, retrieveRelevantChunks, verifyDocumentAnswer} from '../server/agents/ragAgent.ts';

describe('document evidence', () => {
  const pages = ['Planning notes.', '', 'Citrine shipped 317 crates. Violet shipped 53 crates.'];
  it('keeps actual page numbers through blank pages and lexical retrieval', async () => {
    const chunks = chunkDocumentText(pages.join('\n'), pages.length, 850, 150, pages);
    const retrieved = await retrieveRelevantChunks('Citrine', chunks);
    expect(retrieved).toHaveLength(1);
    expect(retrieved[0].pageEstimate).toBe(3);
    const answer = verifyDocumentAnswer({grounded:true, answer:'317 crates [Chunk #2]', citedPassages:[{chunkNumber:2, quote:'Citrine shipped 317 crates.'}]},retrieved);
    expect(answer.grounded).toBe(true);
    expect(pages[answer.citations[0].pageEstimate-1]).toContain(answer.citations[0].highlightPassage);
    expect(await retrieveRelevantChunks('quartz',chunks)).toEqual([]);
  });
  it('rejects invented quotes, unsupported references and ungrounded model answers', () => {
    const source = [{index:0, pageEstimate:1, text:pages[0], score:1}];
    for (const [grounded, answer, quote] of [[true,'High growth [Chunk #1]','High growth'],[true,'A note [Chunk #9]',pages[0]],[false,'A note',pages[0]]] as const) {
      expect(verifyDocumentAnswer({grounded, answer, citedPassages:[{chunkNumber:1,quote}]},source)).toMatchObject({grounded:false,citations:[]});
    }
  });
});

describe('chat asset selection', () => {
  const assets = [{id:'first',name:'Iris'},{id:'second',name:'Iris'}];
  it('requires an explicit ID for repeated uploads', () => {
    expect(() => chooseAsset(assets,undefined,'Profile Iris','dataset')).toThrow(/Select the intended dataset/);
    expect(chooseAsset(assets,'second','Profile Iris','dataset')).toBe(assets[1]);
  });
  it('never redirects a deleted selection to the remaining upload', () => {
    expect(() => chooseAsset(assets.slice(0,1),'second','Profile Iris','dataset')).toThrow(/no longer available/);
  });
});
