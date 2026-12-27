import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import { loadScript } from '../helpers/load-script';

describe('genomic download page', () => {
  let downloader;
  let api;

  beforeEach(() => {
    const html = fs.readFileSync('src/genomic-data-download.html', 'utf8');
    expect(html).toContain('src="renderer/modules/GenomicDataDownloader.js"');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    api = {
      onSetDownloadType: vi.fn(),
      onSetActiveProject: vi.fn(),
      onEditAction: vi.fn(),
      selectDirectory: vi.fn().mockResolvedValue({ success: true, canceled: false, filePath: '/downloads' }),
      downloadFile: vi.fn().mockResolvedValue({ success: true }),
    };
    const { sandbox } = loadScript('src/renderer/modules/GenomicDataDownloader.js', {
      module: { exports: undefined },
      document,
      URL,
      window: { genomicDownload: api },
    });
    document.dispatchEvent(new Event('DOMContentLoaded'));
    downloader = sandbox.window.genomicDownloader;
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('searches through the form, shows provider metadata as text and keeps preview and selection working', async () => {
    api.onSetDownloadType.mock.calls[0][0]('ncbi-unified');
    const result = {
      title: 'Study <i>Alpha</i> & Omega',
      accession: 'NC_000913.3',
      organism: 'Example species & strain <A>',
      description: 'Ordinary note <em>reference</em>',
      length: 2_000_000,
      database: 'assembly',
      assemblyLevel: '<draft>',
      assemblyStatus: 'Current',
      submitter: 'Group <b>West</b>',
      downloadUrl: 'https://ftp.ncbi.nlm.nih.gov/example/example.fna',
    };
    vi.spyOn(downloader, 'searchNCBIUnified').mockResolvedValue([result]);

    document.getElementById('searchTerm').value = 'Escherichia coli';
    document.getElementById('searchForm').dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(document.querySelector('.result-title')?.textContent).toBe(result.title));
    expect(downloader.searchNCBIUnified).toHaveBeenCalledWith('Escherichia coli', 'nucleotide');

    const card = document.querySelector('.result-item');
    expect(card.textContent).toContain(result.organism);
    expect(card.textContent).toContain(result.description);
    expect(card.textContent).toContain(result.submitter);
    expect(card.textContent).toContain(result.assemblyLevel);
    expect(card.querySelector('i, b, em')).toBeNull();

    card.querySelector('label').click();
    expect(downloader.selectedResults.has(0)).toBe(true);
    const format = document.getElementById('fileFormat');
    format.value = 'fasta';
    format.dispatchEvent(new Event('change'));
    expect(document.querySelector('.result-checkbox').checked).toBe(true);
    expect(document.getElementById('downloadSelectedBtn').disabled).toBe(false);

    document.querySelector('.result-preview-button').click();
    const preview = document.querySelector('.modal');
    expect(preview.querySelector('h3').textContent).toBe(`📄 Preview: ${result.title}`);
    expect(preview.textContent).toContain(result.description);
    expect(preview.querySelector('i, em')).toBeNull();
    expect(preview.querySelector('a').href).toBe(result.downloadUrl);
    expect(preview.querySelector('a').rel).toBe('noopener noreferrer');
    preview.querySelector('.modal-close').click();
    expect(document.querySelector('.modal')).toBeNull();
  });

  it('keeps project and progress values as text and invokes the download bridge from the preview', async () => {
    vi.useFakeTimers();
    const project = { name: 'Project <small>Alpha</small>', dataFolderPath: '/data/folder <one>' };
    api.onSetActiveProject.mock.calls[0][0](project);
    api.onSetDownloadType.mock.calls[0][0]('ncbi-unified');
    expect(document.querySelector('[data-project-name]').textContent).toBe(project.name);
    expect(document.querySelector('[data-project-data-path]').textContent).toBe(project.dataFolderPath);
    expect(document.querySelector('[data-project-name] small')).toBeNull();

    document.getElementById('selectDirBtn').click();
    await vi.waitFor(() => expect(document.getElementById('outputDir').value).toBe('/downloads'));

    const result = {
      title: 'Sequencing record',
      accession: 'RUN<example>',
      organism: 'Example species',
      description: 'Demo study',
      length: 100,
      database: 'sra',
      platform: 'Platform <i>Demo</i>',
      runs: '2 & counting',
      downloadUrl: 'https://www.ebi.ac.uk/example/example.fq',
    };
    downloader.searchResults = [result];
    downloader.displayResults([result]);
    expect(document.querySelector('.result-item').textContent).toContain(result.platform);
    expect(document.querySelector('.result-item').textContent).toContain(result.runs);

    document.querySelector('.result-preview-button').click();
    document.querySelector('.modal-footer .btn-success').click();
    expect(document.getElementById('progressText').textContent).toContain(result.accession);
    expect(document.getElementById('progressText').childElementCount).toBe(0);
    expect(document.querySelector('.modal')).toBeNull();
    await vi.waitFor(() =>
      expect(document.querySelector('.download-completion-summary')?.textContent).toContain(project.name)
    );
    expect(document.querySelector('.download-completion-summary small')).toBeNull();
    expect(api.downloadFile).toHaveBeenCalledWith(
      result.downloadUrl,
      '/downloads/RUN<example>.gb',
      expect.objectContaining({
        dataFolderPath: project.dataFolderPath,
        downloadContext: expect.objectContaining({ database: 'sra', fileFormat: 'genbank' }),
      })
    );
  });
});
