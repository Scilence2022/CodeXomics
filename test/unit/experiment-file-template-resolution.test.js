import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const CloningService = require(path.join(process.cwd(), 'src/renderer/modules/chat/services/CloningService.js'));

function buildDeterministicSequence(length, seed = 17) {
  const bases = ['A', 'C', 'G', 'T'];
  let x = seed;
  let seq = '';
  for (let i = 0; i < length; i++) {
    x = (x * 1103515245 + 12345) & 0x7fffffff;
    seq += bases[(x >>> 16) % 4];
  }
  return seq;
}

describe('CloningService flat filePath support on unloaded genome tabs', () => {
  it('supports flat filePath in design_cloning_primers, domesticate_sequence, and design_verification_primers', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cx-cloning-filepath-'));
    try {
      // Build a 360 bp ORF with an internal BsaI site (GGTCTC -> codons GGT CTC) at offset 120
      const codingBody = 'ATG' + 'GCTGAACTGAAAGTTCCGCGT'.repeat(15) + 'GGTCTC' + 'GCTGAACTGAAAGTTCCGCGT'.repeat(5) + 'TAA';
      const flank = buildDeterministicSequence(200, 31);
      const genomeSeq = `${flank}${codingBody}${flank}`;
      const cdsStart = flank.length + 1;
      const cdsEnd = flank.length + codingBody.length;

      const genomePath = path.join(tmpDir, 'TEST_GENOME.gbk');
      fs.writeFileSync(
        genomePath,
        [
          `LOCUS       TEST_CHR                 ${genomeSeq.length} bp    DNA     linear BCT 01-JAN-2026`,
          'FEATURES             Location/Qualifiers',
          `     CDS             ${cdsStart}..${cdsEnd}`,
          '                     /gene="testGene"',
          'ORIGIN',
          `        1 ${genomeSeq.toLowerCase()}`,
          '//',
          '',
        ].join('\n'),
        'utf8'
      );

      // Build a circular recombinant plasmid and empty vector for design_verification_primers
      const vecLeft = buildDeterministicSequence(600, 41);
      const vecRight = buildDeterministicSequence(600, 53);
      const emptyVecSeq = `${vecLeft}${vecRight}`;
      const constructSeq = `${vecLeft}${codingBody}${vecRight}`;

      const emptyVecPath = path.join(tmpDir, 'empty_vec.gb');
      const constructPath = path.join(tmpDir, 'construct.gb');
      for (const [filePath, name, seq] of [
        [emptyVecPath, 'pEMPTY', emptyVecSeq],
        [constructPath, 'pRECOMB', constructSeq],
      ]) {
        fs.writeFileSync(
          filePath,
          [
            `LOCUS       ${name.padEnd(24)} ${seq.length} bp    DNA     circular SYN 01-JAN-2026`,
            'FEATURES             Location/Qualifiers',
            'ORIGIN',
            `        1 ${seq.toLowerCase()}`,
            '//',
            '',
          ].join('\n'),
          'utf8'
        );
      }

      const emptyApp = { currentChromosome: null, currentSequence: {}, currentAnnotations: {} };
      const service = new CloningService(emptyApp, {});

      // 1. design_cloning_primers with flat filePath + geneName
      const cloningPrimers = await service.designCloningPrimers({
        filePath: genomePath,
        geneName: 'testGene',
        method: 'restriction',
        leftEnzyme: 'EcoRI',
        rightEnzyme: 'XhoI',
      });
      expect(cloningPrimers.success).toBe(true);
      expect(cloningPrimers.insertLength).toBe(codingBody.length);
      expect(cloningPrimers.best?.forward?.sequence).toBeTruthy();
      expect(cloningPrimers.best?.reverse?.sequence).toBeTruthy();

      // 2. domesticate_sequence with flat filePath + geneName
      const domesticated = await service.domesticateSequence({
        filePath: genomePath,
        geneName: 'testGene',
        enzymes: ['BsaI'],
      });
      expect(domesticated.success).toBe(true);
      expect(domesticated.mutations.length).toBeGreaterThanOrEqual(1);
      expect(domesticated.domesticatedSequence).not.toContain('GGTCTC');

      // 3. design_verification_primers with flat filePath + emptyVectorFilePath
      const verif = await service.designVerificationPrimers({
        filePath: constructPath,
        emptyVectorFilePath: emptyVecPath,
        insertStart: vecLeft.length + 1,
        insertEnd: vecLeft.length + codingBody.length,
      });
      expect(verif.success).toBe(true);
      expect(verif.colonyPcrPairs.length).toBeGreaterThan(0);
      expect(verif.sangerPrimers.length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
