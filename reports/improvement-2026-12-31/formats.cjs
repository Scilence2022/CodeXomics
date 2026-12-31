'use strict';

global.window = {};
// No disk or IPC writes. Compare production readers and the text prepared for each output path.
const FileManager = require('../../src/renderer/modules/FileManager');
const ExportManager = require('../../src/renderer/modules/ExportManager');
const Session = require('../../src/renderer/modules/editing/DirectSequenceEditSession');
const { parseFastaText, parseGenBankText } = require('../../src/main/headless-genome-parser');
global.localStorage = { getItem: () => null };
require('../../src/renderer/modules/chat/services/FileOperationService');

async function readGenBank(data) {
  const browser = {
    populateChromosomeSelect() {},
    selectChromosome(id) {
      this.currentChromosome = id;
    },
    updateStatus() {},
  };
  const loader = new FileManager(browser);
  loader.currentFile = { path: 'fixture.gbk', data };
  loader.updateLoadedFilesList = () => {};
  await loader.parseGenBank();
  browser.exportManager = new ExportManager(browser);
  return browser;
}

const { record, summarize } = require('./fixture.cjs');

async function genbank(middle) {
  const text = record('EDITED', 'misc_feature') + record('UNTOUCHED', middle);
  const browser = await readGenBank(text);
  const session = new Session(browser);
  session.resetAll();
  session.setEditMode(true, { interactive: false });
  session.applyOperation({ type: 'insert', position: 21, sequence: 'C' }, { immediateRender: true });
  const { content, format } = session.buildSerializedContent();
  const reopened = parseGenBankText(content);
  return {
    middle,
    editedRecord: browser.currentChromosome,
    format,
    lengths: reopened.chromosomes.map(id => reopened.sequences[id].length),
    secondRecord: {
      headlessInput: summarize(parseGenBankText(text).annotations.UNTOUCHED),
      renderer: summarize(browser.currentAnnotations.UNTOUCHED),
      headlessReopen: summarize(reopened.annotations.UNTOUCHED),
      definitionPreserved: content.includes('Original UNTOUCHED.'),
      commentPreserved: content.includes('Source note UNTOUCHED'),
    },
  };
}

async function fasta() {
  const input = '>b label 乙\nAAAA\n>10 ten\nCCCC\n>2 two\nTTTT\n';
  const { sequences, fastaRecords } = parseFastaText(input);
  const browser = { currentSequence: sequences, fastaRecords, loadedGenomePath: 'fixture.fas' };
  const manager = (browser.exportManager = new ExportManager(browser));
  const service = new window.FileOperationService(browser, {});
  const titles = text => text.split('\n').filter(line => line.startsWith('>'));
  const output = { input: titles(input), editor: titles(new Session(browser).buildSerializedContent().content) };
  manager.downloadFile = text => {
    output.menu = titles(text);
  };
  manager.exportAsFasta();
  service.saveExportContent = async text => {
    output.tool = titles(text);
  };
  const receipt = await service.exportFastaSequence();
  output.reportedIds = receipt.chromosomes;
  return output;
}

async function main() {
  const samples = [];
  for (const key of ['misc_feature', "5'UTR", "3'UTR", 'D-loop']) samples.push(await genbank(key));
  return { samples, fasta: await fasta() };
}
console.log = () => {}; // Suppress verbose renderer diagnostics on stdout.
main()
  .then(data => process.stdout.write(JSON.stringify(data, null, 2) + '\n'))
  .catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
