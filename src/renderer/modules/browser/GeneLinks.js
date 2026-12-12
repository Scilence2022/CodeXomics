class GeneLinks {
  /**
   * Enhance gene attribute values with clickable links for GO terms, PMIDs, and other database references
   */
  static enhanceGeneAttributeWithLinks(attributeValue) {
    if (!attributeValue || typeof attributeValue !== 'string') {
      return attributeValue;
    }

    // Qualifiers may originate in external research records. Escape the raw
    // value before selectively adding the trusted links below so a citation-
    // rich DGR note cannot inject markup into the gene sidebar.
    let enhancedValue = attributeValue
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

    // Notes routinely italicise species and gene names (<i>E. coli</i>). Restore that
    // small set of attribute-free inline tags after escaping so they render instead of
    // showing as literal markup, while every other tag stays escaped.
    enhancedValue = enhancedValue
      .replace(/&lt;(\/?)(i|em|b|strong|sub|sup|u)&gt;/gi, '<$1$2>')
      .replace(/&lt;br\s*\/?&gt;/gi, '<br>');

    // Pattern for GO terms: GO:XXXXXXX or goid XXXXXXX
    const goTermPattern = /\b(GO:\d{7}|goid\s+(\d{7}))\b/gi;
    enhancedValue = enhancedValue.replace(goTermPattern, (match, fullMatch, goidNumber) => {
      const goId = goidNumber ? `GO:${goidNumber}` : fullMatch;
      return `<a href="https://amigo.geneontology.org/amigo/term/${goId}" target="_blank" class="go-term-link" title="View in Gene Ontology database">${goId}</a>`;
    });

    // PMID references are now handled by the unified citation system in processUnifiedCitations()

    // Pattern for evidence codes in brackets: [evidence XXX]
    const evidencePattern = /\[evidence\s+([A-Z]{2,4})\]/gi;
    enhancedValue = enhancedValue.replace(evidencePattern, (match, evidenceCode) => {
      return `<span class="evidence-tag" title="Evidence code: ${evidenceCode}">${evidenceCode}</span>`;
    });

    // Pattern for database cross-references - expanded to include many more databases.
    // DOI is deliberately absent: its identifiers contain "/", which this id
    // character class cannot hold, so a DOI matched here would be truncated at
    // the registrant prefix. DOIs are citations and are numbered by
    // processUnifiedCitations() instead.
    const dbXrefPattern =
      /\b(UniProt|SwissProt|TrEMBL|InterPro|Pfam|KEGG|COG|KO|PROSITE|SMART|SUPERFAMILY|PRINTS|PANTHER|TIGRFAM|HAMAP|PIR|PDB|RefSeq|GenBank|EMBL|DDBJ|CDD|OrthoDB|EggNOG|STRING|Reactome|BioCyc|MetaCyc|EcoCyc|ENZYME|BRENDA|ExPASy|NCBI|ENSEMBL|FlyBase|WormBase|SGD|MGI|RGD|ZFIN|TAIR|MaizeGDB|Gramene|PlantGDB|Phytozome|JGI|PubChem|ChEBI|ChEMBL|DrugBank)[:=]\s*([A-Za-z0-9_\-.:]+)\b/gi;
    enhancedValue = enhancedValue.replace(dbXrefPattern, (match, database, id) => {
      let url = '';
      let title = '';

      switch (database.toLowerCase()) {
        case 'uniprot':
        case 'swissprot':
        case 'trembl':
          url = `https://www.uniprot.org/uniprot/${id}`;
          title = 'View in UniProt';
          break;
        case 'interpro':
          url = `https://www.ebi.ac.uk/interpro/entry/${id}`;
          title = 'View in InterPro';
          break;
        case 'pfam':
          url = `https://pfam.xfam.org/family/${id}`;
          title = 'View in Pfam';
          break;
        case 'kegg':
          // Handle KEGG IDs like 'eco:b4024'
          if (id.includes(':')) {
            const [org, keggId] = id.split(':');
            url = `https://www.genome.jp/dbget-bin/www_bget?${org}:${keggId}`;
          } else {
            url = `https://www.genome.jp/dbget-bin/www_bget?${id}`;
          }
          title = 'View in KEGG';
          break;
        case 'ecocyc':
          url = `https://ecocyc.org/gene?orgid=ECOLI&id=${id}`;
          title = 'View in EcoCyc';
          break;
        case 'cog':
          url = `https://www.ncbi.nlm.nih.gov/Structure/cdd/cddsrv.cgi?uid=${id}`;
          title = 'View in COG database';
          break;
        case 'ko':
          url = `https://www.genome.jp/kegg-bin/show_pathway?ko${id}`;
          title = 'View in KEGG Orthology';
          break;
        case 'prosite':
          url = `https://prosite.expasy.org/PS${id}`;
          title = 'View in PROSITE';
          break;
        case 'smart':
          url = `http://smart.embl-heidelberg.de/smart/do_annotation.pl?DOMAIN=${id}`;
          title = 'View in SMART';
          break;
        case 'superfamily':
          url = `https://supfam.org/SUPERFAMILY/cgi-bin/scop.cgi?ipid=${id}`;
          title = 'View in SUPERFAMILY';
          break;
        case 'prints':
          url = `http://www.bioinf.manchester.ac.uk/cgi-bin/dbbrowser/sprint/searchprintss.cgi?prints_accn=${id}`;
          title = 'View in PRINTS';
          break;
        case 'panther':
          url = `http://www.pantherdb.org/panther/family.do?clsAccession=${id}`;
          title = 'View in PANTHER';
          break;
        case 'tigrfam':
          url = `https://www.jcvi.org/cgi-bin/tigrfams/HmmReportPage.cgi?acc=${id}`;
          title = 'View in TIGRFAMs';
          break;
        case 'hamap':
          url = `https://hamap.expasy.org/signature/${id}`;
          title = 'View in HAMAP';
          break;
        case 'pir':
          url = `https://pir.georgetown.edu/cgi-bin/ipcEntry?id=${id}`;
          title = 'View in PIR';
          break;
        case 'pdb':
          url = `https://www.rcsb.org/structure/${id}`;
          title = 'View in Protein Data Bank';
          break;
        case 'refseq':
          url = `https://www.ncbi.nlm.nih.gov/protein/${id}`;
          title = 'View in RefSeq';
          break;
        case 'genbank':
        case 'embl':
        case 'ddbj':
          url = `https://www.ncbi.nlm.nih.gov/nuccore/${id}`;
          title = 'View in GenBank/EMBL/DDBJ';
          break;
        case 'cdd':
          url = `https://www.ncbi.nlm.nih.gov/Structure/cdd/cddsrv.cgi?uid=${id}`;
          title = 'View in Conserved Domain Database';
          break;
        case 'orthodb':
          url = `https://www.orthodb.org/?query=${id}`;
          title = 'View in OrthoDB';
          break;
        case 'eggnog':
          url = `http://eggnog5.embl.de/#/app/results?target_nogs=${id}`;
          title = 'View in eggNOG';
          break;
        case 'string':
          url = `https://string-db.org/network/${id}`;
          title = 'View in STRING';
          break;
        case 'reactome':
          url = `https://reactome.org/content/detail/${id}`;
          title = 'View in Reactome';
          break;
        case 'biocyc':
        case 'metacyc':
          url = `https://biocyc.org/gene?orgid=META&id=${id}`;
          title = 'View in BioCyc/MetaCyc';
          break;
        case 'enzyme':
          url = `https://enzyme.expasy.org/EC/${id}`;
          title = 'View in ENZYME';
          break;
        case 'brenda':
          url = `https://www.brenda-enzymes.org/enzyme.php?ecno=${id}`;
          title = 'View in BRENDA';
          break;
        case 'expasy':
          url = `https://enzyme.expasy.org/EC/${id}`;
          title = 'View in ExPASy';
          break;
        case 'ncbi':
          url = `https://www.ncbi.nlm.nih.gov/gene/${id}`;
          title = 'View in NCBI Gene';
          break;
        case 'ensembl':
          url = `https://www.ensembl.org/id/${id}`;
          title = 'View in Ensembl';
          break;
        case 'flybase':
          url = `https://flybase.org/reports/${id}`;
          title = 'View in FlyBase';
          break;
        case 'wormbase':
          url = `https://wormbase.org/species/c_elegans/gene/${id}`;
          title = 'View in WormBase';
          break;
        case 'sgd':
          url = `https://www.yeastgenome.org/locus/${id}`;
          title = 'View in SGD (Yeast)';
          break;
        case 'mgi':
          url = `http://www.informatics.jax.org/marker/${id}`;
          title = 'View in MGI (Mouse)';
          break;
        case 'rgd':
          url = `https://rgd.mcw.edu/rgdweb/report/gene/main.html?id=${id}`;
          title = 'View in RGD (Rat)';
          break;
        case 'zfin':
          url = `https://zfin.org/${id}`;
          title = 'View in ZFIN (Zebrafish)';
          break;
        case 'tair':
          url = `https://www.arabidopsis.org/servlets/TairObject?type=locus&name=${id}`;
          title = 'View in TAIR (Arabidopsis)';
          break;
        case 'maizegdb':
          url = `https://www.maizegdb.org/gene_center/gene/${id}`;
          title = 'View in MaizeGDB';
          break;
        case 'gramene':
          url = `http://www.gramene.org/genes/${id}`;
          title = 'View in Gramene';
          break;
        case 'plantgdb':
          url = `http://www.plantgdb.org/cgi-bin/searchdb.cgi?input=${id}`;
          title = 'View in PlantGDB';
          break;
        case 'phytozome':
          url = `https://phytozome.jgi.doe.gov/pz/portal.html#!gene?search=0&detail=0&method=5450&searchText=${id}`;
          title = 'View in Phytozome';
          break;
        case 'jgi':
          url = `https://genome.jgi.doe.gov/portal/pages/dynamicOrganismDownload.jsf?organism=${id}`;
          title = 'View in JGI';
          break;
        case 'pubchem':
          url = `https://pubchem.ncbi.nlm.nih.gov/compound/${id}`;
          title = 'View in PubChem';
          break;
        case 'chebi':
          url = `https://www.ebi.ac.uk/chebi/searchId.do?chebiId=${id}`;
          title = 'View in ChEBI';
          break;
        case 'chembl':
          url = `https://www.ebi.ac.uk/chembl/compound_report_card/${id}`;
          title = 'View in ChEMBL';
          break;
        case 'drugbank':
          url = `https://go.drugbank.com/drugs/${id}`;
          title = 'View in DrugBank';
          break;
      }

      if (url) {
        return `<a href="${url}" target="_blank" class="db-xref-link" title="${title}">${database}:${id}</a>`;
      }
      return match;
    });

    // Pattern for EC numbers: EC:X.X.X.X or EC X.X.X.X
    const ecPattern = /\b(EC:?\s*([\d.-]+))\b/gi;
    enhancedValue = enhancedValue.replace(ecPattern, (match, fullMatch, ecNumber) => {
      return `<a href="https://enzyme.expasy.org/EC/${ecNumber}" target="_blank" class="db-xref-link" title="View in ENZYME database">EC:${ecNumber}</a>`;
    });

    // Pattern for standalone EC numbers: X.X.X.X (without EC: prefix)
    const standaloneEcPattern = /\b(\d{1,2}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/gi;
    enhancedValue = enhancedValue.replace(standaloneEcPattern, match => {
      // Don't replace if it's already part of an EC: link or other context
      if (enhancedValue.includes(`EC:${match}`) || enhancedValue.includes(`>${match}<`)) {
        return match;
      }
      return `<a href="https://enzyme.expasy.org/EC/${match}" target="_blank" class="db-xref-link" title="View in ENZYME database">${match}</a>`;
    });

    // CITS format is now handled by the unified citation system in processUnifiedCitations()

    // Pattern for GenBank/RefSeq accessions: Various formats
    const accessionPattern =
      /\b([A-Z]{1,2}_?[0-9]{6,9}(\.[0-9]+)?|[A-Z]{2}[0-9]{6}(\.[0-9]+)?|[A-Z]{4}[0-9]{8}(\.[0-9]+)?|NC_[0-9]{6}(\.[0-9]+)?|NP_[0-9]{6}(\.[0-9]+)?|XP_[0-9]{6}(\.[0-9]+)?|YP_[0-9]{6}(\.[0-9]+)?|WP_[0-9]{6}(\.[0-9]+)?)\b/gi;
    enhancedValue = enhancedValue.replace(accessionPattern, match => {
      let url = '';
      let title = '';

      if (match.match(/^(NC_|NP_|XP_|YP_|WP_|[A-Z]{1,2}_)/)) {
        // RefSeq accessions
        if (match.startsWith('NP_') || match.startsWith('XP_') || match.startsWith('YP_') || match.startsWith('WP_')) {
          url = `https://www.ncbi.nlm.nih.gov/protein/${match}`;
          title = 'View protein in NCBI';
        } else {
          url = `https://www.ncbi.nlm.nih.gov/nuccore/${match}`;
          title = 'View nucleotide in NCBI';
        }
      } else {
        // GenBank accessions
        url = `https://www.ncbi.nlm.nih.gov/nuccore/${match}`;
        title = 'View in GenBank';
      }

      return `<a href="${url}" target="_blank" class="db-xref-link" title="${title}">${match}</a>`;
    });

    // Pattern for Taxonomy IDs: taxon:12345 or NCBI:txid12345
    const taxonPattern = /\b(taxon:(\d+)|NCBI:txid(\d+))\b/gi;
    enhancedValue = enhancedValue.replace(taxonPattern, (match, fullMatch, taxonId1, taxonId2) => {
      const taxId = taxonId1 || taxonId2;
      return `<a href="https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${taxId}" target="_blank" class="db-xref-link" title="View in NCBI Taxonomy">${match}</a>`;
    });

    // Pattern for Gene IDs: GeneID:12345
    const geneIdPattern = /\bGeneID:(\d+)\b/gi;
    enhancedValue = enhancedValue.replace(geneIdPattern, (match, geneId) => {
      return `<a href="https://www.ncbi.nlm.nih.gov/gene/${geneId}" target="_blank" class="db-xref-link" title="View in NCBI Gene">GeneID:${geneId}</a>`;
    });

    // Pattern for OMIM IDs: OMIM:123456
    const omimPattern = /\bOMIM:(\d+)\b/gi;
    enhancedValue = enhancedValue.replace(omimPattern, (match, omimId) => {
      return `<a href="https://omim.org/entry/${omimId}" target="_blank" class="db-xref-link" title="View in OMIM">${match}</a>`;
    });

    // Pattern for dbSNP IDs: rs123456789
    const dbsnpPattern = /\brs(\d+)\b/gi;
    enhancedValue = enhancedValue.replace(dbsnpPattern, (match, snpId) => {
      return `<a href="https://www.ncbi.nlm.nih.gov/snp/rs${snpId}" target="_blank" class="db-xref-link" title="View in dbSNP">${match}</a>`;
    });

    // Pattern for Protein IDs: protein_id="XXX"
    const proteinIdPattern = /protein_id="([A-Z]{2,3}[0-9]{5,9}(\.[0-9]+)?)"/gi;
    enhancedValue = enhancedValue.replace(proteinIdPattern, (match, proteinId) => {
      return `protein_id="<a href="https://www.ncbi.nlm.nih.gov/protein/${proteinId}" target="_blank" class="db-xref-link" title="View protein in NCBI">${proteinId}</a>"`;
    });

    // Pattern for locus_tag: locus_tag="XXX"
    const locusTagPattern = /locus_tag="([^"]+)"/gi;
    enhancedValue = enhancedValue.replace(locusTagPattern, (match, locusTag) => {
      return `locus_tag="<a href="https://www.ncbi.nlm.nih.gov/gene/?term=${encodeURIComponent(locusTag)}" target="_blank" class="db-xref-link" title="Search locus tag in NCBI">${locusTag}</a>"`;
    });

    // Pattern for Gene Symbols: gene="XXX"
    const geneSymbolPattern = /gene="([^"]+)"/gi;
    enhancedValue = enhancedValue.replace(geneSymbolPattern, (match, geneSymbol) => {
      return `gene="<a href="https://www.ncbi.nlm.nih.gov/gene/?term=${encodeURIComponent(geneSymbol)}" target="_blank" class="db-xref-link" title="Search gene symbol in NCBI">${geneSymbol}</a>"`;
    });

    // Pattern for ORCID IDs: 0000-0000-0000-0000
    const orcidPattern = /\b(\d{4}-\d{4}-\d{4}-\d{3}[0-9X])\b/gi;
    enhancedValue = enhancedValue.replace(orcidPattern, match => {
      return `<a href="https://orcid.org/${match}" target="_blank" class="db-xref-link" title="View ORCID profile">${match}</a>`;
    });

    // Pattern for ArXiv IDs: arXiv:1234.5678
    const arxivPattern = /\barXiv:(\d{4}\.\d{4,5}(v\d+)?)\b/gi;
    enhancedValue = enhancedValue.replace(arxivPattern, (match, arxivId) => {
      return `<a href="https://arxiv.org/abs/${arxivId}" target="_blank" class="pmid-link" title="View on ArXiv">${match}</a>`;
    });

    // Pattern for bioRxiv DOIs: bioRxiv preprint
    const biorxivPattern = /\bbioRxiv[:\s]+(\d{4}\.\d{2}\.\d{2}\.\d+)\b/gi;
    enhancedValue = enhancedValue.replace(biorxivPattern, (match, biorxivId) => {
      return `<a href="https://www.biorxiv.org/content/10.1101/${biorxivId}" target="_blank" class="pmid-link" title="View bioRxiv preprint">bioRxiv:${biorxivId}</a>`;
    });

    // Pattern for ISBN: ISBN-13 or ISBN-10
    const isbnPattern = /\bISBN[:\s-]*(97[89][\d\s-]{10,17}|\d[\d\s-]{8,13}[0-9X])\b/gi;
    enhancedValue = enhancedValue.replace(isbnPattern, match => {
      const cleanIsbn = match.replace(/[^\d]/g, '');
      return `<a href="https://www.worldcat.org/isbn/${cleanIsbn}" target="_blank" class="pmid-link" title="Search book in WorldCat">${match}</a>`;
    });

    // Generic PMID references are now handled by the unified citation system in processUnifiedCitations()

    // DOI references are now handled by the unified citation system in processUnifiedCitations()

    // Pattern for enzyme class numbers: EC N.N.N.-
    const ecClassPattern = /\bEC\s+(\d{1,2}\.\d{1,3}\.\d{1,3}\.-)(?!\d)/gi;
    enhancedValue = enhancedValue.replace(ecClassPattern, (match, ecClass) => {
      return `<a href="https://enzyme.expasy.org/EC/${ecClass}" target="_blank" class="db-xref-link" title="View EC class in ENZYME database">EC ${ecClass}</a>`;
    });

    // Pattern for literature references with "et al." format: Author et al. (YYYY)
    const authorYearPattern = /\b([A-Z][a-z]+(?: [A-Z][a-z]+)?)\s+et\s+al\.\s*\((\d{4})\)/gi;
    enhancedValue = enhancedValue.replace(authorYearPattern, (match, author, year) => {
      const searchQuery = encodeURIComponent(`${author} ${year}`);
      return `<a href="https://pubmed.ncbi.nlm.nih.gov/?term=${searchQuery}" target="_blank" class="pmid-link" title="Search in PubMed">${match}</a>`;
    });

    return enhancedValue;
  }
  static getGenePathwayInputs(browser, gene, chromosome) {
    const goIds = new Set();
    const negated = new Set();
    const ecNumbers = new Set();
    const koIds = new Set();
    const parseValues = (value, pattern, target) => {
      for (const item of [value].flat()) {
        for (const match of String(item ?? '').matchAll(pattern)) target.add(match[0].toUpperCase());
      }
    };
    const qualifiers = gene.qualifiers || {};
    for (const [key, value] of Object.entries(qualifiers)) {
      const field = key.toLowerCase().replace(/[\s-]+/g, '_');
      if (/^(?:go(?:_|$)|ontology_term$)/.test(field)) {
        for (const item of [value].flat()) {
          parseValues(item, /\bGO:\d{7}\b/gi, /\bNOT\b/.test(String(item)) ? negated : goIds);
        }
      } else if (/^(?:ec|ec_numbers?|enzyme_commission(?:_number)?)$/.test(field)) {
        parseValues(value, /(?<![\w.])[1-7]\.\d{1,4}\.\d{1,4}\.\d{1,4}(?![\w.])/g, ecNumbers);
      } else if (field === 'ko' || field === 'kegg' || field === 'db_xref') {
        parseValues(value, /\bK\d{5}\b/gi, koIds);
        if (field === 'db_xref') {
          for (const item of [value].flat()) {
            if (/^\s*GO:\d{7}\s*$/i.test(String(item))) parseValues(item, /GO:\d{7}/gi, goIds);
          }
        }
      }
    }
    for (const go of negated) goIds.delete(go);

    const source = browser.currentAnnotations?.[chromosome]?.find(feature => feature.type?.toLowerCase() === 'source');
    const taxonIds = new Set();
    parseValues(source?.qualifiers?.db_xref, /\bTAXON:\d{1,10}\b/gi, taxonIds);
    parseValues(qualifiers.db_xref, /\bTAXON:\d{1,10}\b/gi, taxonIds);
    const [taxon] = taxonIds.size === 1 ? [...taxonIds] : [];
    const locus = browser.getQualifierValue(qualifiers, 'locus_tag');
    const limit = 24;
    return {
      goIds: [...goIds].sort().slice(0, limit),
      ecNumbers: [...ecNumbers].sort().slice(0, limit),
      koIds: [...koIds].sort().slice(0, limit),
      taxon: taxon?.split(':')[1],
      locus,
      truncated: [goIds, ecNumbers, koIds].some(terms => terms.size > limit),
    };
  }
  static setupGenePathwayLookup(browser, container, gene, chromosome) {
    const { truncated, ...input } = browser.getGenePathwayInputs(gene, chromosome);
    if (!input.goIds.length && !input.ecNumbers.length && !input.koIds.length) {
      container.innerHTML = '<p class="gene-tab-empty">No GO IDs, complete EC numbers, or KO IDs are annotated.</p>';
      return;
    }

    container.innerHTML = `
      <div class="gene-pathway-controls">
        <button type="button" class="btn btn-sm btn-primary gene-pathway-search">
          <i class="fas fa-search" aria-hidden="true"></i> Find pathways
        </button>
        <label><input type="checkbox" class="gene-pathway-kegg"> Include KEGG (academic use)</label>
      </div>
      <div class="gene-pathway-status" role="status"></div>
      <div class="gene-pathway-results"></div>
    `;
    const button = container.querySelector('.gene-pathway-search');
    const includeKegg = container.querySelector('.gene-pathway-kegg');
    const status = container.querySelector('.gene-pathway-status');
    const results = container.querySelector('.gene-pathway-results');
    includeKegg.checked = Boolean(browser.includeKeggPathways);

    let latestRequestId = 0;
    const canLookup = () => includeKegg.checked || input.goIds.length > 0;
    const updateControls = () => {
      button.disabled = !canLookup();
      status.textContent = button.disabled ? 'Enable KEGG to look up EC or KO annotations.' : '';
    };
    const runLookup = async () => {
      if (!canLookup()) {
        results.replaceChildren();
        updateControls();
        return;
      }
      const requestId = ++latestRequestId;
      button.disabled = true;
      includeKegg.disabled = true;
      status.textContent = 'Looking up pathway associations…';
      results.replaceChildren();
      try {
        const { pathways, unavailable } = await ipcRenderer.invoke('gene-pathways:lookup', {
          ...input,
          useKegg: includeKegg.checked,
        });
        if (!container.isConnected || requestId !== latestRequestId) return;
        const messages = [];
        if (pathways.length) {
          browser.renderGenePathwayResults(results, pathways);
        } else if (!unavailable.length) {
          messages.push('No pathways matched the selected sources.');
        }
        if (unavailable.length) messages.push(`Unavailable sources: ${unavailable.join(', ')}.`);
        if (truncated) messages.push('The lookup used up to 24 identifiers of each type.');
        status.textContent = messages.join(' ');
      } catch {
        if (!container.isConnected || requestId !== latestRequestId) return;
        status.textContent = 'Pathway lookup failed. Try again.';
      } finally {
        if (container.isConnected && requestId === latestRequestId) {
          includeKegg.disabled = false;
          button.disabled = !canLookup();
        }
      }
    };

    includeKegg.addEventListener('change', () => {
      browser.includeKeggPathways = includeKegg.checked;
      void runLookup();
    });
    button.addEventListener('click', () => {
      void runLookup();
    });

    results.addEventListener('click', async event => {
      const link = event.target.closest('a');
      if (!link) return;
      event.preventDefault();
      try {
        await ipcRenderer.invoke('gene-pathways:open-entry', link.href);
      } catch (error) {
        console.error('Failed to open pathway entry:', error);
        browser.showNotification('Could not open the pathway in your browser.', 'error');
      }
    });

    if (canLookup()) {
      void runLookup();
    } else {
      updateControls();
    }
  }
  static renderGenePathwayResults(browser, container, pathways) {
    const renderRows = items =>
      `<ul class="gene-pathway-list">${items
        .map(pathway => {
          const id = encodeURIComponent(pathway.id);
          const url =
            pathway.source === 'KEGG'
              ? `https://www.kegg.jp/entry/${id}`
              : `https://metacyc.org/pathway?orgid=META&amp;id=${id}`;
          const scope = pathway.geneLinked ? 'Gene linked in KEGG' : 'Reference candidate';
          return `<li>
          <a href="${url}" target="_blank" rel="noopener noreferrer">${browser.escapeHtml(pathway.title)}</a>
          <div class="gene-pathway-scope">${pathway.source} · ${scope}</div>
          <div class="gene-pathway-evidence" data-selectable-text>${browser.escapeHtml(pathway.evidence.join(' · '))}</div>
        </li>`;
        })
        .join('')}</ul>`;
    const primary = pathways.filter(pathway => !pathway.overview);
    const overview = pathways.filter(pathway => pathway.overview);
    container.innerHTML = [
      primary.length ? renderRows(primary) : '',
      overview.length
        ? `<details class="gene-pathway-overview"><summary>Overview maps (${overview.length})</summary>${renderRows(overview)}</details>`
        : '',
    ].join('');
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = GeneLinks;
} else {
  window.GeneLinks = GeneLinks;
}
